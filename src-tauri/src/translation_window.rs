use serde::Serialize;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const POPUP: &str = "translation";
#[cfg(target_os = "macos")]
const SHORTCUT: &str = "CommandOrControl+Shift+T";

#[derive(Clone, Default, Serialize)]
pub struct Selection {
    id: u64,
    text: String,
    message: String,
    dictionary: bool,
}

#[derive(Default)]
pub struct TranslationWindowState {
    selection: Mutex<Selection>,
    sequence: AtomicU64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutStatus {
    supported: bool,
    enabled: bool,
    accessibility_granted: bool,
}

#[tauri::command]
pub fn translation_shortcut_status(app: AppHandle) -> ShortcutStatus {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_global_shortcut::GlobalShortcutExt;
        ShortcutStatus {
            supported: true,
            enabled: app.global_shortcut().is_registered(SHORTCUT),
            accessibility_granted: macos::trusted(false),
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        ShortcutStatus {
            supported: false,
            enabled: false,
            accessibility_granted: false,
        }
    }
}

#[tauri::command]
pub fn request_translation_accessibility() -> bool {
    #[cfg(target_os = "macos")]
    {
        macos::trusted(true)
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

#[tauri::command]
pub fn set_translation_shortcut(app: AppHandle, enabled: bool) -> Result<ShortcutStatus, String> {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
        let was_enabled = app.global_shortcut().is_registered(SHORTCUT);
        if enabled && !was_enabled {
            app.global_shortcut()
                .on_shortcut(SHORTCUT, |app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        // Read before focusing the popup; never simulate Copy or inspect the clipboard.
                        let selection = macos::selected_text();
                        if let Err(message) = show_popup(app, selection) {
                            use tauri_plugin_dialog::DialogExt;
                            app.dialog()
                                .message(message)
                                .title("无法打开翻译")
                                .show(|_| {});
                        }
                    }
                })
                .map_err(|_| "快捷键 ⌘⇧T 注册失败，可能已被其他应用占用")?;
        } else if !enabled && was_enabled {
            app.global_shortcut()
                .unregister(SHORTCUT)
                .map_err(|_| "无法关闭翻译快捷键")?;
        }
        let path = app
            .path()
            .app_config_dir()
            .map_err(|_| "无法读取应用配置目录")?;
        let saved = std::fs::create_dir_all(&path).and_then(|_| {
            std::fs::write(
                path.join("translation-shortcut.json"),
                if enabled { "true" } else { "false" },
            )
        });
        if saved.is_err() {
            // Do not report an enabled preference when it could not be persisted.
            if enabled && !was_enabled {
                let _ = app.global_shortcut().unregister(SHORTCUT);
            }
            return Err("快捷键设置保存失败，请重试".into());
        }
        Ok(translation_shortcut_status(app))
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, enabled);
        Err("当前仅 macOS 支持系统划词；你仍可在工具箱中翻译".into())
    }
}

pub fn restore_shortcut(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if let Ok(path) = app.path().app_config_dir() {
        if std::fs::read_to_string(path.join("translation-shortcut.json"))
            .ok()
            .as_deref()
            == Some("true")
        {
            // Registration failure is visible as disabled in the tool; never prevents app launch.
            let _ = set_translation_shortcut(app.clone(), true);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = app;
}

pub(crate) fn show_popup(app: &AppHandle, selected: Result<String, String>) -> Result<(), String> {
    show_selection_popup(app, selected, false)
}

pub(crate) fn show_selection_popup(app: &AppHandle, selected: Result<String, String>, dictionary: bool) -> Result<(), String> {
    let state = app.state::<TranslationWindowState>();
    let id = state.sequence.fetch_add(1, Ordering::Relaxed) + 1;
    let (text, message) = match selected {
        Ok(text) => (text, String::new()),
        Err(message) => (String::new(), message),
    };
    *state.selection.lock().map_err(|_| "无法读取选中文字")? = Selection { id, text, message, dictionary };
    let window = match app.get_webview_window(POPUP) {
        Some(window) => window,
        None => WebviewWindowBuilder::new(
            app,
            POPUP,
            WebviewUrl::App("index.html?translation=1".into()),
        )
        .title("方寸 · 翻译")
        .inner_size(460.0, 620.0)
        .min_inner_size(360.0, 420.0)
        .resizable(true)
        .skip_taskbar(true)
        .center()
        .build()
        .map_err(|_| "无法打开翻译浮窗")?,
    };
    window
        .emit("translation-selection", ())
        .map_err(|_| "无法通知翻译浮窗")?;
    window.show().map_err(|_| "无法显示翻译浮窗")?;
    window.set_focus().map_err(|_| "无法聚焦翻译浮窗")?;
    Ok(())
}

#[tauri::command]
pub fn open_translation_popup(app: AppHandle) -> Result<(), String> {
    show_popup(
        &app,
        Err("粘贴文本后点击翻译，或在其他应用选中文字后按 ⌘⇧T。".into()),
    )
}

#[tauri::command]
pub fn get_translation_selection(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Selection, String> {
    if window.label() != POPUP {
        return Err("只能在翻译浮窗中读取选中文字".into());
    }
    app.state::<TranslationWindowState>()
        .selection
        .lock()
        .map(|value| value.clone())
        .map_err(|_| "无法读取选中文字".into())
}

pub fn clear_selection(app: &AppHandle) {
    if let Ok(mut value) = app.state::<TranslationWindowState>().selection.lock() {
        *value = Selection::default();
    }
}

#[cfg(target_os = "macos")]
pub(crate) mod macos {
    use core_foundation::{
        array::CFArray,
        base::{CFType, CFTypeRef, TCFType},
        boolean::CFBoolean,
        dictionary::{CFDictionary, CFDictionaryRef},
        string::{CFString, CFStringRef},
    };
    use std::{ffi::c_void, ptr};

    type AXUIElementRef = *const c_void;
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> i32;
        fn AXUIElementSetMessagingTimeout(element: AXUIElementRef, timeout: f32) -> i32;
        fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> i32;
        fn AXUIElementSetAttributeValue(element: AXUIElementRef, attribute: CFStringRef, value: CFTypeRef) -> i32;
        fn AXUIElementCopyParameterizedAttributeValue(element: AXUIElementRef, attribute: CFStringRef, parameter: CFTypeRef, value: *mut CFTypeRef) -> i32;
    }

    pub fn trusted(prompt: bool) -> bool {
        let options = CFDictionary::from_CFType_pairs(&[(
            CFString::new("AXTrustedCheckOptionPrompt"),
            CFBoolean::from(prompt),
        )]);
        unsafe { AXIsProcessTrustedWithOptions(options.as_concrete_TypeRef()) }
    }

    fn attribute(element: AXUIElementRef, name: &str) -> Option<CFType> {
        let mut value = ptr::null();
        let status = unsafe {
            AXUIElementCopyAttributeValue(
                element,
                CFString::new(name).as_concrete_TypeRef(),
                &mut value,
            )
        };
        if status != 0 || value.is_null() {
            None
        } else {
            Some(unsafe { CFType::wrap_under_create_rule(value) })
        }
    }

    pub fn selected_text() -> Result<String, String> {
        read_selection(false)
    }

    pub fn external_selected_text() -> Result<String, String> {
        read_selection(true)
    }

    fn is_supported_browser_title(title: &str) -> bool {
        title == "Google Chrome" || title.contains("Safari")
    }

    fn browser_application(system: AXUIElementRef) -> Option<CFType> {
        let application = attribute(system, "AXFocusedApplication")?;
        let title = attribute(application.as_CFTypeRef(), "AXTitle")?.downcast::<CFString>()?.to_string();
        if is_supported_browser_title(&title) {
            Some(application)
        } else {
            None
        }
    }

    // Chromium lazily exposes its web accessibility tree. Prepare it on mouse-down,
    // before reading the selection on mouse-up; no clipboard or page script is used.
    pub fn prepare_browser_accessibility() {
        if !trusted(false) { return; }
        let raw = unsafe { AXUIElementCreateSystemWide() };
        if raw.is_null() { return; }
        let system = unsafe { CFType::wrap_under_create_rule(raw) };
        if let Some(application) = browser_application(system.as_CFTypeRef()) {
            let title = attribute(application.as_CFTypeRef(), "AXTitle").and_then(|value| value.downcast::<CFString>());
            if title.is_some_and(|value| value.to_string() == "Google Chrome") {
                unsafe {
                    AXUIElementSetAttributeValue(application.as_CFTypeRef(), CFString::new("AXEnhancedUserInterface").as_concrete_TypeRef(), CFBoolean::true_value().as_CFTypeRef());
                }
            }
        }
    }

    fn element_selection(element: AXUIElementRef) -> Option<String> {
        if attribute(element, "AXSubrole").and_then(|value| value.downcast::<CFString>())
            .is_some_and(|value| value.to_string() == "AXSecureTextField") { return None; }
        if let Some(text) = attribute(element, "AXSelectedText").and_then(|value| value.downcast::<CFString>()) {
            if !text.to_string().trim().is_empty() { return Some(text.to_string()); }
        }
        // WebKit may expose a selected text marker range instead of AXSelectedText.
        let range = attribute(element, "AXSelectedTextMarkerRange")?;
        let mut value = ptr::null();
        let status = unsafe { AXUIElementCopyParameterizedAttributeValue(element, CFString::new("AXStringForTextMarkerRange").as_concrete_TypeRef(), range.as_CFTypeRef(), &mut value) };
        if status != 0 || value.is_null() { return None; }
        let text = unsafe { CFType::wrap_under_create_rule(value) }.downcast::<CFString>()?.to_string();
        if text.trim().is_empty() { None } else { Some(text) }
    }

    fn browser_selection(application: AXUIElementRef) -> Option<String> {
        let root = attribute(application, "AXFocusedWindow")?;
        let mut queue = std::collections::VecDeque::from([(root, 0)]);
        let started = std::time::Instant::now();
        let mut visited = std::collections::HashSet::new();
        while let Some((element, depth)) = queue.pop_front() {
            if visited.len() >= 256 || started.elapsed() > std::time::Duration::from_millis(250) { break; }
            if !visited.insert(element.as_CFTypeRef() as usize) { continue; }
            unsafe { AXUIElementSetMessagingTimeout(element.as_CFTypeRef(), 0.1); }
            if let Some(text) = element_selection(element.as_CFTypeRef()) { return Some(text); }
            if depth >= 12 { continue; }
            for name in ["AXSelectedChildren", "AXChildren"] {
                if let Some(children) = attribute(element.as_CFTypeRef(), name).and_then(|value| value.downcast::<CFArray>()) {
                    for child in children.iter().take(64) {
                        if !(*child).is_null() {
                            queue.push_back((unsafe { CFType::wrap_under_get_rule(*child) }, depth + 1));
                        }
                    }
                }
            }
        }
        None
    }

    fn read_selection(external_only: bool) -> Result<String, String> {
        if !trusted(false) {
            return Err(
                "请在系统设置 → 隐私与安全性 → 辅助功能中允许方寸，或手动粘贴文本。".into(),
            );
        }
        let raw = unsafe { AXUIElementCreateSystemWide() };
        if raw.is_null() {
            return Err("无法读取当前应用，请手动粘贴文本".into());
        }
        let system = unsafe { CFType::wrap_under_create_rule(raw) };
        unsafe {
            AXUIElementSetMessagingTimeout(system.as_CFTypeRef(), 0.5);
        }
        let browser = browser_application(system.as_CFTypeRef());
        let focused = attribute(system.as_CFTypeRef(), "AXFocusedUIElement")
            .or_else(|| browser.as_ref().and_then(|application| attribute(application.as_CFTypeRef(), "AXFocusedUIElement")))
            .or_else(|| browser.as_ref().and_then(|application| attribute(application.as_CFTypeRef(), "AXFocusedWindow")))
            .ok_or("当前应用不支持取词，请复制后手动粘贴")?;
        let mut pid = 0;
        if external_only && (unsafe { AXUIElementGetPid(focused.as_CFTypeRef(), &mut pid) } != 0 || pid == std::process::id() as i32) {
            return Err("不监听方寸自身选区".into());
        }
        unsafe {
            AXUIElementSetMessagingTimeout(focused.as_CFTypeRef(), 0.5);
        }
        if attribute(focused.as_CFTypeRef(), "AXSubrole")
            .and_then(|v| v.downcast::<CFString>())
            .is_some_and(|v| v.to_string() == "AXSecureTextField")
        {
            return Err("密码输入区域不支持划词翻译".into());
        }
        let text = element_selection(focused.as_CFTypeRef())
            .or_else(|| browser.and_then(|application| browser_selection(application.as_CFTypeRef())))
            .ok_or("未读取到选中文字，请复制后手动粘贴")?;
        let text = text.trim();
        if text.is_empty() {
            return Err("请先选中文字；若应用不支持取词，可复制后手动粘贴".into());
        }
        if text.chars().count() > 8_000 {
            return Err("选中文字超过 8000 字，请缩小选区后重试".into());
        }
        Ok(text.to_string())
    }

    #[cfg(test)]
    mod tests {
        use super::is_supported_browser_title;

        #[test]
        fn recognizes_localized_safari_titles() {
            assert!(is_supported_browser_title("Safari"));
            assert!(is_supported_browser_title("Safari浏览器"));
            assert!(is_supported_browser_title("Safari Technology Preview"));
            assert!(is_supported_browser_title("Google Chrome"));
            assert!(!is_supported_browser_title("方寸"));
        }
    }
}
