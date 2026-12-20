use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const PREFIX: &str = "reset-notice-";
const WIDTH: f64 = 368.0;
const HEIGHT: f64 = 134.0;
static SEQUENCE: AtomicU64 = AtomicU64::new(0);

#[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
tauri_nspanel::tauri_panel! {
    panel!(ResetNoticePanel {
        config: {
            can_become_key_window: false,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}

#[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
fn present(window: &WebviewWindow) -> Result<(), String> {
    use tauri_nspanel::{objc2_app_kit::NSWindowStyleMask, CollectionBehavior, WebviewWindowExt};
    let panel = window
        .to_panel::<ResetNoticePanel>()
        .map_err(|_| "无法创建提醒面板")?;
    panel.set_released_when_closed(false);
    panel
        .add_style_mask(NSWindowStyleMask::NonactivatingPanel)
        .map_err(|_| "无法设置提醒面板")?;
    panel.set_hides_on_deactivate(false);
    panel.set_level(101);
    panel.set_collection_behavior(
        CollectionBehavior::new()
            .can_join_all_spaces()
            .full_screen_auxiliary()
            .transient()
            .into(),
    );
    panel.set_transparent(true);
    panel.set_corner_radius(12.0);
    panel.order_front_regardless();
    Ok(())
}

#[cfg(all(target_os = "macos", feature = "mas-preflight"))]
fn present(window: &WebviewWindow) -> Result<(), String> {
    // Use only the AppKit bindings. Converting to a panel and then changing
    // the activation style makes the panel plugin send a private selector.
    use tauri_nspanel::objc2_app_kit::{
        NSColor, NSPopUpMenuWindowLevel, NSWindow, NSWindowCollectionBehavior as Behavior,
    };

    let handle = window.ns_window().map_err(|_| "无法定位提醒窗口")?;
    // SAFETY: Tauri owns this NSWindow. We borrow it only while presenting
    // this live WebviewWindow on the main thread.
    let native = unsafe { handle.cast::<NSWindow>().as_ref() }.ok_or("提醒窗口已关闭")?;
    if native.canBecomeKeyWindow() || native.canBecomeMainWindow() {
        return Err("无法以非聚焦方式显示提醒窗口".into());
    }
    native.setHidesOnDeactivate(false);
    native.setLevel(NSPopUpMenuWindowLevel);
    native.setCollectionBehavior(
        Behavior::CanJoinAllSpaces | Behavior::FullScreenAuxiliary | Behavior::Transient,
    );
    native.setOpaque(false);
    native.setBackgroundColor(Some(&NSColor::clearColor()));
    let view = native.contentView().ok_or("无法定位提醒视图")?;
    view.setWantsLayer(true);
    if let Some(layer) = view.layer() {
        // SAFETY: CALayer's public setter takes CGFloat (f64 on 64-bit macOS).
        // The transitive QuartzCore bindings do not enable its typed setter.
        let _: () = unsafe { tauri_nspanel::objc2::msg_send![&*layer, setCornerRadius: 12.0_f64] };
        layer.setMasksToBounds(true);
    }
    native.orderFrontRegardless();
    if !native.isVisible() || native.isKeyWindow() || native.isMainWindow() {
        return Err("无法以非聚焦方式显示提醒窗口".into());
    }
    Ok(())
}

#[cfg(windows)]
fn present(window: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
    };
    let hwnd = window.hwnd().map_err(|_| "无法定位提醒窗口")?;
    // ShowWindow can activate the WebView even when its builder requested no focus.
    unsafe {
        SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_SHOWWINDOW | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        )
        .map_err(|_| "无法显示提醒窗口".into())
    }
}

#[cfg(not(any(target_os = "macos", windows)))]
fn present(window: &WebviewWindow) -> Result<(), String> {
    window.show().map_err(|_| "无法显示提醒窗口".into())
}

// AppKit screen access, panel conversion and restoration must run on the UI thread.
fn position_and_present(window: &WebviewWindow) -> Result<(), String> {
    let screen = window
        .primary_monitor()
        .ok()
        .flatten()
        .ok_or("无法定位屏幕")?;
    let area = screen.work_area();
    let scale = screen.scale_factor();
    let origin = area.position.to_logical::<f64>(scale);
    let right = origin.x + area.size.to_logical::<f64>(scale).width;
    window
        .set_position(tauri::LogicalPosition::new(
            right - WIDTH - 16.0,
            origin.y + 16.0,
        ))
        .map_err(|_| "无法定位提醒窗口")?;
    present(window)
}

fn destroy(window: &WebviewWindow) {
    #[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
    {
        use tauri_nspanel::ManagerExt;
        if let Ok(panel) = window.app_handle().get_webview_panel(window.label()) {
            panel.to_window();
        }
    }
    let _ = window.destroy();
}

pub fn dismiss(app: &AppHandle) {
    SEQUENCE.fetch_add(1, Ordering::SeqCst);
    for (label, window) in app.webview_windows() {
        if label.starts_with(PREFIX) {
            let _ = app.run_on_main_thread(move || destroy(&window));
        }
    }
}

fn notice_url(title: &str, message: &str, event: Option<&str>) -> WebviewUrl {
    let mut url = tauri::Url::parse("tauri://localhost/index.html?resetNotice=1").unwrap();
    url.query_pairs_mut()
        .append_pair("title", title)
        .append_pair("message", message);
    if let Some(key) = event {
        url.query_pairs_mut().append_pair("event", key);
    }
    WebviewUrl::App(format!("index.html?{}", url.query().unwrap()).into())
}

pub fn show(
    app: &AppHandle,
    title: &str,
    message: &str,
    event: Option<&str>,
) -> Result<(), String> {
    // Every timeout owns only its own window, including when tests are sent rapidly.
    let id = SEQUENCE.fetch_add(1, Ordering::SeqCst) + 1;
    let label = format!("{PREFIX}{id}");
    let window = WebviewWindowBuilder::new(app, &label, notice_url(title, message, event))
        .title("方寸 · 额度重置提醒")
        .inner_size(WIDTH, HEIGHT)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .focusable(false)
        .accept_first_mouse(true)
        .visible(false)
        .build()
        .map_err(|_| "无法创建提醒窗口")?;

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(15)).await;
        if let Some(window) = handle.get_webview_window(&label) {
            let _ = handle.run_on_main_thread(move || destroy(&window));
        }
    });

    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let app = window.app_handle();
        if id != SEQUENCE.load(Ordering::SeqCst) || app.get_webview_window("main").is_none() {
            destroy(&window);
            return;
        }
        for (label, old) in app.webview_windows() {
            if label.starts_with(PREFIX) && label != window.label() {
                destroy(&old);
            }
        }
        let result = position_and_present(&window);
        if result.is_err() {
            destroy(&window);
        }
        let _ = tx.send(result);
    })
    .map_err(|_| "无法显示提醒窗口")?;
    rx.recv_timeout(Duration::from_secs(5))
        .map_err(|_| "提醒窗口未能及时显示")?
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum NoticeAction {
    Open,
    Close,
    TestVisible,
}

#[tauri::command]
pub async fn reset_popup_action(window: WebviewWindow, action: NoticeAction) -> Result<(), String> {
    if !window.label().starts_with(PREFIX) {
        return Err("只能从额度提醒窗口执行此操作".into());
    }
    let app = window.app_handle().clone();
    if matches!(action, NoticeAction::TestVisible) {
        if window.is_visible().unwrap_or(false) && !window.is_focused().unwrap_or(true) {
            app.emit_to("main", "reset-alerts-test-visible", ())
                .map_err(|_| "无法确认测试结果")?;
        }
        return Ok(());
    }
    if matches!(action, NoticeAction::Open) {
        let main = app.get_webview_window("main").ok_or("主窗口已关闭")?;
        let key = window.url().ok().and_then(|url| {
            url.query_pairs()
                .find(|(name, _)| name == "event")
                .map(|(_, key)| key.into_owned())
        });
        main.unminimize()
            .and_then(|_| main.show())
            .and_then(|_| main.set_focus())
            .and_then(|_| app.emit_to("main", "reset-alerts-open", key))
            .map_err(|_| "无法打开额度重置提醒")?;
    }
    app.run_on_main_thread(move || destroy(&window))
        .map_err(|_| "无法关闭提醒窗口".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notice_text_cannot_change_the_window_route() {
        let title = "方寸 + Codex & Gemini";
        let message = "A&B?translation=1&selectionBar=1#<>\n说明";
        let WebviewUrl::App(path) = notice_url(title, message, None) else {
            panic!()
        };
        let url = tauri::Url::parse("tauri://localhost/")
            .unwrap()
            .join(path.to_str().unwrap())
            .unwrap();
        assert_eq!(url.path(), "/index.html");
        assert_eq!(url.fragment(), None);
        let fields: std::collections::HashMap<_, _> = url.query_pairs().collect();
        assert_eq!(fields.len(), 3);
        assert_eq!(fields["resetNotice"], "1");
        assert_eq!(fields["title"], title);
        assert_eq!(fields["message"], message);
    }

    #[test]
    fn single_notice_carries_only_its_own_event_key() {
        let WebviewUrl::App(path) = notice_url("通知", "&event=other", Some("codex:abc_42"))
        else {
            panic!()
        };
        let url = tauri::Url::parse("tauri://localhost/")
            .unwrap()
            .join(path.to_str().unwrap())
            .unwrap();
        let keys: Vec<_> = url.query_pairs().filter(|(k, _)| k == "event").collect();
        assert_eq!(keys.len(), 1);
        assert_eq!(keys[0].1, "codex:abc_42");
    }
}
