use std::sync::{atomic::{AtomicBool, Ordering}, Mutex};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const BAR: &str = "selection-bar";
#[cfg(target_os = "macos")]
tauri_nspanel::tauri_panel! {
    panel!(SelectionPanel {
        config: {
            can_become_key_window: true,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}
#[derive(Default)]
pub struct SelectionBarState {
    enabled: AtomicBool,
    started: AtomicBool,
    pinned: AtomicBool,
    text: Mutex<String>,
}

#[tauri::command]
pub fn selection_bar_enabled(app: AppHandle) -> bool {
    app.state::<SelectionBarState>().enabled.load(Ordering::SeqCst)
}

fn dismiss(app: &AppHandle) {
    let state = app.state::<SelectionBarState>();
    state.pinned.store(false, Ordering::SeqCst);
    if let Ok(mut text) = state.text.lock() { text.clear(); }
    crate::ai_service::translation::cancel_window(BAR);
    if let Some(window) = app.get_webview_window(BAR) { let _ = window.emit("selection-bar-reset", false); let _ = window.hide(); }
}

#[tauri::command]
pub fn set_selection_bar_pinned(window: WebviewWindow, app: AppHandle, pinned: bool) -> Result<bool, String> {
    if window.label() != BAR { return Err("只能固定划词浮窗".into()); }
    app.state::<SelectionBarState>().pinned.store(pinned, Ordering::SeqCst);
    Ok(pinned)
}

#[tauri::command]
pub fn set_selection_bar_enabled(window: WebviewWindow, app: AppHandle, enabled: bool) -> Result<bool, String> {
    if window.label() != "main" { return Err("请在主窗口设置划词浮条".into()); }
    #[cfg(not(target_os = "macos"))]
    { let _ = (app, enabled); Err("当前仅支持 macOS".into()) }
    #[cfg(target_os = "macos")]
    {
        if enabled && !crate::translation_window::macos::trusted(false) {
            return Err("请先在系统设置中授予方寸辅助功能权限，再开启浮条".into());
        }
        let state = app.state::<SelectionBarState>();
        state.enabled.store(enabled, Ordering::SeqCst);
        if !enabled { dismiss(&app); }
        if enabled && !state.started.swap(true, Ordering::SeqCst) {
            std::thread::spawn(move || monitor(app));
        }
        // Deliberately session-only: restarting never silently resumes selection monitoring.
        Ok(enabled)
    }
}

#[tauri::command]
pub fn selection_bar_action(window: WebviewWindow, app: AppHandle, action: String) -> Result<String, String> {
    if window.label() != BAR { return Err("只能从划词浮条操作".into()); }
    if action == "dismiss" { dismiss(&app); return Ok(String::new()); }
    if !matches!(action.as_str(), "translate" | "dictionary") { return Err("未知操作".into()); }
    if !selection_bar_enabled(app.clone()) { return Err("划词浮条已关闭".into()); }
    let state = app.state::<SelectionBarState>();
    let pinned = state.pinned.load(Ordering::SeqCst);
    let text = state.text.lock().map_err(|_| "无法读取选区")?.clone();
    if text.is_empty() { return Err("选区已失效，请重新选择".into()); }
    if action == "dictionary" && text.chars().count() > 120 { return Err("查词支持 120 字以内，请缩小选区或使用翻译".into()); }
    // Expand in place without activating the main app or creating another window.
    if !pinned {
        if let Ok(Some(monitor)) = window.current_monitor() {
            let p = monitor.position(); let s = monitor.size(); let scale = monitor.scale_factor();
            if let Ok(current) = window.outer_position() {
                let x = (current.x as f64).min(p.x as f64 + s.width as f64 - 360.0 * scale).max(p.x as f64);
                let y = (current.y as f64).min(p.y as f64 + s.height as f64 - 380.0 * scale).max(p.y as f64);
                window.set_position(tauri::PhysicalPosition::new(x as i32, y as i32)).map_err(|_| "无法定位结果")?;
            }
        }
    }
    Ok(text)
}

#[tauri::command]
pub fn selection_bar_resize(window: WebviewWindow, height: f64) -> Result<(), String> {
    if window.label() != BAR { return Err("只能调整划词浮条尺寸".into()); }
    let height = height.clamp(112.0, 560.0);
    let width = if height <= 112.0 { 112.0 } else { 360.0 };
    window.set_size(tauri::LogicalSize::new(width, height)).map_err(|_| "无法调整浮条尺寸".to_string())?;
    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor();
        let monitor_position = monitor.position();
        let monitor_size = monitor.size();
        if let Ok(position) = window.outer_position() {
            let max_x = monitor_position.x + (monitor_size.width as f64 - width * scale).max(0.0) as i32;
            let max_y = monitor_position.y + (monitor_size.height as f64 - height * scale).max(0.0) as i32;
            let x = position.x.clamp(monitor_position.x, max_x);
            let y = position.y.clamp(monitor_position.y, max_y);
            window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|_| "无法定位浮条".to_string())?;
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn monitor(app: AppHandle) {
    use std::time::Duration;
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
    }
    let mut previous = false;
    let mut ignore_release = false;
    loop {
        let enabled = selection_bar_enabled(app.clone());
        std::thread::sleep(Duration::from_millis(if enabled { 35 } else { 300 }));
        if !enabled { previous = false; continue; }
        // Only Escape's state is inspected; no typed characters are captured.
        if unsafe { CGEventSourceKeyState(0, 53) } { dismiss(&app); }
        let down = unsafe { CGEventSourceButtonState(0, 0) };
        let state = app.state::<SelectionBarState>();
        let visible = app.get_webview_window(BAR).is_some_and(|window| window.is_visible().unwrap_or(false));
        let pinned = state.pinned.load(Ordering::SeqCst) && visible;
        if down && !previous {
            crate::translation_window::macos::prepare_browser_accessibility();
            ignore_release = app.get_webview_window(BAR).is_some_and(|w| {
                if !w.is_visible().unwrap_or(false) { return false; }
                match (w.outer_position(), w.outer_size(), app.cursor_position()) {
                    (Ok(p), Ok(s), Ok(c)) => c.x >= p.x as f64 && c.y >= p.y as f64 && c.x < p.x as f64 + s.width as f64 && c.y < p.y as f64 + s.height as f64,
                    _ => false,
                }
            });
            if !ignore_release && !pinned { dismiss(&app); }
        }
        if previous && !down && !ignore_release {
            std::thread::sleep(Duration::from_millis(100));
            if let (Ok(text), Ok(cursor)) = (crate::translation_window::macos::external_selected_text(), app.cursor_position()) {
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if !selection_bar_enabled(handle.clone()) { return; }
                    if let Err(error) = show(&handle, text, cursor) {
                        // Do not log selected text or silently send it to any service.
                        eprintln!("划词浮条无法显示: {error}");
                        dismiss(&handle);
                    }
                });
            }
        }
        previous = down;
    }
}

#[cfg(target_os = "macos")]
fn show(app: &AppHandle, text: String, cursor: tauri::PhysicalPosition<f64>) -> Result<(), String> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    use tauri_nspanel::{ManagerExt, WebviewWindowExt};
    let window = match app.get_webview_window(BAR) {
        Some(window) => window,
        None => WebviewWindowBuilder::new(app, BAR, WebviewUrl::App("index.html?selectionBar=1".into()))
            .title("方寸 · 划词浮条").inner_size(112.0, 36.0).min_inner_size(112.0, 36.0).resizable(true)
            .decorations(false).always_on_top(true).skip_taskbar(true).focused(false).focusable(false).accept_first_mouse(true).visible(false)
            .build().map_err(|_| "无法创建浮条")?,
    };
    if app.get_webview_panel(BAR).is_err() {
        let panel = window.to_panel::<SelectionPanel>().map_err(|_| "无法创建非激活浮条面板")?;
        panel.add_style_mask(tauri_nspanel::objc2_app_kit::NSWindowStyleMask::NonactivatingPanel)
            .map_err(|_| "无法设置浮条非激活模式")?;
        panel.add_style_mask(tauri_nspanel::objc2_app_kit::NSWindowStyleMask::Resizable)
            .map_err(|_| "无法设置浮条缩放模式")?;
        panel.set_hides_on_deactivate(false);
        panel.set_becomes_key_only_if_needed(true);
        panel.set_collection_behavior(tauri_nspanel::CollectionBehavior::new().can_join_all_spaces().full_screen_auxiliary().into());
    }
    let monitor = app.available_monitors().map_err(|_| "无法读取屏幕")?.into_iter().find(|m| {
        let p = m.position(); let s = m.size();
        cursor.x >= p.x as f64 && cursor.y >= p.y as f64 && cursor.x < p.x as f64 + s.width as f64 && cursor.y < p.y as f64 + s.height as f64
    }).ok_or("无法定位屏幕")?;
    let scale = monitor.scale_factor();
    let p = monitor.position(); let s = monitor.size();
    let x = (cursor.x + 12.0 * scale).min(p.x as f64 + s.width as f64 - 112.0 * scale).max(p.x as f64);
    let y = (cursor.y + 16.0 * scale).min(p.y as f64 + s.height as f64 - 36.0 * scale).max(p.y as f64);
    let state = app.state::<SelectionBarState>();
    let pinned = state.pinned.load(Ordering::SeqCst);
    *state.text.lock().map_err(|_| "无法暂存选区")? = text;
    window.emit("selection-bar-reset", pinned).map_err(|_| "无法重置浮条")?;
    if !pinned {
        window.set_size(tauri::LogicalSize::new(112.0, 36.0)).map_err(|_| "无法缩小浮条")?;
        window.set_position(tauri::PhysicalPosition::new(x as i32, y as i32)).map_err(|_| "无法定位浮条")?;
    }
    app.get_webview_panel(BAR).map_err(|_| "无法读取浮条面板")?.show();
    Ok(())
}
