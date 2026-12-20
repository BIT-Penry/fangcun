use serde::Serialize;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Mutex,
};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const POPUP: &str = "translation";
#[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
const SHORTCUT: &str = "CommandOrControl+Shift+T";
#[cfg(windows)]
const SHORTCUT: &str = "Control+Alt+T";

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
    #[cfg(all(any(target_os = "macos", windows), not(feature = "mas-preflight")))]
    {
        use tauri_plugin_global_shortcut::GlobalShortcutExt;
        ShortcutStatus {
            supported: true,
            enabled: app.global_shortcut().is_registered(SHORTCUT),
            #[cfg(target_os = "macos")]
            accessibility_granted: macos::trusted(false),
            #[cfg(windows)]
            accessibility_granted: true,
        }
    }
    #[cfg(any(not(any(target_os = "macos", windows)), feature = "mas-preflight"))]
    {
        let _ = app;
        ShortcutStatus {
            supported: false,
            enabled: false,
            accessibility_granted: false,
        }
    }
}

#[cfg(not(feature = "mas-preflight"))]
#[tauri::command]
pub fn request_translation_accessibility() -> bool {
    #[cfg(target_os = "macos")]
    {
        let granted = macos::trusted(true);
        if !granted {
            let _ = std::process::Command::new("/usr/bin/open")
                .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility")
                .spawn();
        }
        granted
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

#[cfg(not(feature = "mas-preflight"))]
#[tauri::command]
pub fn set_translation_shortcut(app: AppHandle, enabled: bool) -> Result<ShortcutStatus, String> {
    #[cfg(any(target_os = "macos", windows))]
    {
        use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
        let was_enabled = app.global_shortcut().is_registered(SHORTCUT);
        if enabled && !was_enabled {
            app.global_shortcut()
                .on_shortcut(SHORTCUT, |app, _, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    #[cfg(windows)]
                    crate::selection_bar::request_shortcut(app);
                    #[cfg(target_os = "macos")]
                    {
                        let selection = macos::selected_text();
                        let cursor = app
                            .cursor_position()
                            .unwrap_or(tauri::PhysicalPosition::new(420.0, 280.0));
                        let handle = app.clone();
                        let _ = app.run_on_main_thread(move || {
                            if let Err(message) =
                                crate::selection_bar::show_from_shortcut(&handle, selection, cursor)
                            {
                                use tauri_plugin_dialog::DialogExt;
                                handle
                                    .dialog()
                                    .message(message)
                                    .title("无法打开翻译")
                                    .show(|_| {});
                            }
                        });
                    }
                })
                .map_err(|_| "快捷键注册失败，可能已被其他应用占用")?;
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
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (app, enabled);
        Err("当前仅 macOS 支持系统划词；你仍可在工具箱中翻译".into())
    }
}

#[cfg(not(feature = "mas-preflight"))]
pub fn restore_shortcut(app: &AppHandle) {
    #[cfg(any(target_os = "macos", windows))]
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
    #[cfg(not(any(target_os = "macos", windows)))]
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
pub async fn open_translation_popup(app: AppHandle) -> Result<(), String> {
    let hint = if cfg!(windows) {
        "按 Ctrl+V 粘贴文本，然后按 Ctrl+Enter 翻译。"
    } else if cfg!(feature = "mas-preflight") {
        "按 ⌘V 粘贴文本，然后点击翻译。"
    } else {
        "粘贴文本后点击翻译，或在其他应用选中文字后按 ⌘⇧T。"
    };
    show_popup(&app, Err(hint.into()))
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

#[cfg(all(any(target_os = "macos", windows, test), not(feature = "mas-preflight")))]
pub(crate) fn is_meaningful_mouse_selection(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() || !trimmed.chars().any(|c| c.is_alphabetic()) {
        return false;
    }
    if trimmed.is_ascii() {
        return trimmed.chars().filter(|c| c.is_ascii_alphabetic()).count() >= 2;
    }
    true
}

#[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
pub(crate) mod macos {
    use super::is_meaningful_mouse_selection;
    use core_foundation::{
        array::CFArray,
        base::{CFType, CFTypeRef, TCFType},
        boolean::CFBoolean,
        data::{CFData, CFDataRef},
        dictionary::{CFDictionary, CFDictionaryRef},
        number::CFNumber,
        string::{CFString, CFStringRef},
    };
    use std::{ffi::c_void, ptr};
    use tauri_nspanel::objc2::{
        msg_send,
        rc::autoreleasepool,
        runtime::{AnyClass, AnyObject},
    };

    type AXUIElementRef = *const c_void;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct CGPoint {
        x: f64,
        y: f64,
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFAttributedStringGetString(a_str: CFTypeRef) -> CFStringRef;
        fn CFRelease(cf: *const c_void);
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventCreate(source: *const c_void) -> *const c_void;
        fn CGEventGetLocation(event: *const c_void) -> CGPoint;
        fn CGEventCreateKeyboardEvent(
            source: *const c_void,
            virtual_key: u16,
            key_down: bool,
        ) -> *const c_void;
        fn CGEventSetFlags(event: *const c_void, flags: u64);
        fn CGEventPost(tap: u32, event: *const c_void);
    }

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrustedWithOptions(options: CFDictionaryRef) -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> i32;
        fn AXUIElementCopyElementAtPosition(
            application: AXUIElementRef,
            x: f32,
            y: f32,
            element: *mut AXUIElementRef,
        ) -> i32;
        fn AXUIElementSetMessagingTimeout(element: AXUIElementRef, timeout: f32) -> i32;
        fn AXUIElementGetPid(element: AXUIElementRef, pid: *mut i32) -> i32;
        fn AXUIElementSetAttributeValue(element: AXUIElementRef, attribute: CFStringRef, value: CFTypeRef) -> i32;
        fn AXUIElementPerformAction(element: AXUIElementRef, action: CFStringRef) -> i32;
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
        read_selection(false, true)
    }

    pub fn external_selected_text(dragged: bool) -> Result<String, String> {
        read_selection(true, dragged)
    }

    #[cfg(test)]
    fn is_supported_browser_title(title: &str) -> bool {
        title == "Google Chrome" || title.contains("Safari")
    }

    pub(crate) fn accessibility_activation_flags(title: &str) -> (bool, bool) {
        if title.contains("方寸") || title.eq_ignore_ascii_case("fangcun") {
            return (false, false);
        }
        if title.contains("Safari") || title == "预览" || title == "Preview" {
            return (false, false);
        }
        if [
            "Chrome",
            "Chromium",
            "Arc",
            "Edge",
            "Brave",
            "Vivaldi",
            "Opera",
            "Dia",
        ]
        .iter()
        .any(|name| title.contains(name))
        {
            return (true, true);
        }
        (true, false)
    }

    pub(crate) fn is_ignored_mouse_role(role: &str, dragged: bool) -> bool {
        if matches!(role, "AXComboBox" | "AXSearchField" | "AXTextField") {
            return true;
        }
        if !dragged
            && matches!(
                role,
                "AXButton"
                    | "AXCheckBox"
                    | "AXRadioButton"
                    | "AXPopUpButton"
                    | "AXSlider"
                    | "AXScrollBar"
                    | "AXTabButton"
            )
        {
            return true;
        }
        false
    }

    fn element_role(element: AXUIElementRef) -> Option<String> {
        attribute(element, "AXRole")
            .and_then(|value| value.downcast::<CFString>())
            .map(|value| value.to_string())
    }

    fn is_secure_field(element: AXUIElementRef) -> bool {
        attribute(element, "AXSubrole")
            .and_then(|value| value.downcast::<CFString>())
            .is_some_and(|value| value.to_string() == "AXSecureTextField")
    }

    fn quartz_cursor_location() -> Option<CGPoint> {
        let event = unsafe { CGEventCreate(ptr::null()) };
        if event.is_null() {
            return None;
        }
        let point = unsafe { CGEventGetLocation(event) };
        unsafe { CFRelease(event) };
        Some(point)
    }

    fn element_at_quartz_cursor(system: AXUIElementRef) -> Option<CFType> {
        let point = quartz_cursor_location()?;
        let mut hit = ptr::null();
        let status = unsafe {
            AXUIElementCopyElementAtPosition(system, point.x as f32, point.y as f32, &mut hit)
        };
        if status != 0 || hit.is_null() {
            None
        } else {
            Some(unsafe { CFType::wrap_under_create_rule(hit) })
        }
    }

    static ACTIVATED_AX_PIDS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<i32>>> =
        std::sync::OnceLock::new();

    fn activate_accessibility_for_app(application: AXUIElementRef) -> bool {
        let mut pid = 0;
        if unsafe { AXUIElementGetPid(application, &mut pid) } != 0
            || pid <= 0
            || pid == std::process::id() as i32
        {
            return false;
        }
        let Some(title) = attribute(application, "AXTitle")
            .and_then(|value| value.downcast::<CFString>())
            .map(|value| value.to_string())
        else {
            return false;
        };
        let (manual_ax, enhanced_ui) = accessibility_activation_flags(&title);
        if !manual_ax && !enhanced_ui {
            return false;
        }
        let cache = ACTIVATED_AX_PIDS
            .get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()));
        if let Ok(guard) = cache.lock() {
            if guard.contains(&pid) {
                return false;
            }
        }
        if manual_ax {
            unsafe {
                AXUIElementSetAttributeValue(
                    application,
                    CFString::new("AXManualAccessibility").as_concrete_TypeRef(),
                    CFBoolean::true_value().as_CFTypeRef(),
                );
            }
        }
        if enhanced_ui {
            unsafe {
                AXUIElementSetAttributeValue(
                    application,
                    CFString::new("AXEnhancedUserInterface").as_concrete_TypeRef(),
                    CFBoolean::true_value().as_CFTypeRef(),
                );
            }
        }
        if let Ok(mut guard) = cache.lock() {
            if guard.len() >= 128 {
                guard.clear();
            }
            guard.insert(pid);
        }
        true
    }

    // Chromium/Electron and Gecko (Zotero/Firefox) lazily expose their accessibility trees.
    // Prepare them on mouse-down or shortcut trigger without ever touching the clipboard.
    pub fn prepare_browser_accessibility() {
        if !trusted(false) {
            return;
        }
        let raw = unsafe { AXUIElementCreateSystemWide() };
        if raw.is_null() {
            return;
        }
        let system = unsafe { CFType::wrap_under_create_rule(raw) };
        if let Some(application) = attribute(system.as_CFTypeRef(), "AXFocusedApplication") {
            let _ = activate_accessibility_for_app(application.as_CFTypeRef());
        }
    }

    fn element_selection(element: AXUIElementRef) -> Option<String> {
        if is_secure_field(element) {
            return None;
        }
        if let Some(text) = attribute(element, "AXSelectedText").and_then(|value| value.downcast::<CFString>()) {
            let value = text.to_string();
            if !value.trim().is_empty() {
                return Some(value);
            }
        }
        // WebKit, Chromium Blink (AXWebArea) and PDFKit often expose a selected text marker range.
        if let Some(range) = attribute(element, "AXSelectedTextMarkerRange") {
            let mut value = ptr::null();
            let status = unsafe {
                AXUIElementCopyParameterizedAttributeValue(
                    element,
                    CFString::new("AXStringForTextMarkerRange").as_concrete_TypeRef(),
                    range.as_CFTypeRef(),
                    &mut value,
                )
            };
            if status == 0 && !value.is_null() {
                if let Some(text) = unsafe { CFType::wrap_under_create_rule(value) }
                    .downcast::<CFString>()
                    .map(|s| s.to_string())
                {
                    if !text.trim().is_empty() {
                        return Some(text);
                    }
                }
            }
            let mut attr_value = ptr::null();
            let attr_status = unsafe {
                AXUIElementCopyParameterizedAttributeValue(
                    element,
                    CFString::new("AXAttributedStringForTextMarkerRange").as_concrete_TypeRef(),
                    range.as_CFTypeRef(),
                    &mut attr_value,
                )
            };
            if attr_status == 0 && !attr_value.is_null() {
                let owned = unsafe { CFType::wrap_under_create_rule(attr_value) };
                let str_ref = unsafe { CFAttributedStringGetString(owned.as_CFTypeRef()) };
                if !str_ref.is_null() {
                    let text = unsafe { CFString::wrap_under_get_rule(str_ref) }.to_string();
                    if !text.trim().is_empty() {
                        return Some(text);
                    }
                }
            }
        }
        // Fallback for PDFKit / custom Cocoa text views that expose AXSelectedTextRange + AXStringForRange.
        if let Some(range) = attribute(element, "AXSelectedTextRange") {
            let mut value = ptr::null();
            let status = unsafe {
                AXUIElementCopyParameterizedAttributeValue(
                    element,
                    CFString::new("AXStringForRange").as_concrete_TypeRef(),
                    range.as_CFTypeRef(),
                    &mut value,
                )
            };
            if status == 0 && !value.is_null() {
                if let Some(text) = unsafe { CFType::wrap_under_create_rule(value) }
                    .downcast::<CFString>()
                    .map(|s| s.to_string())
                {
                    if !text.trim().is_empty() {
                        return Some(text);
                    }
                }
            }
        }
        None
    }

    fn selection_from_ancestors(start: AXUIElementRef, max_hops: usize) -> Option<String> {
        if is_secure_field(start) {
            return None;
        }
        if let Some(text) = element_selection(start) {
            return Some(text);
        }
        let mut current = attribute(start, "AXParent");
        for _ in 0..max_hops {
            let Some(node) = current else { break };
            unsafe {
                AXUIElementSetMessagingTimeout(node.as_CFTypeRef(), 0.15);
            }
            if is_secure_field(node.as_CFTypeRef()) {
                return None;
            }
            if let Some(text) = element_selection(node.as_CFTypeRef()) {
                return Some(text);
            }
            current = attribute(node.as_CFTypeRef(), "AXParent");
        }
        None
    }

    fn window_selection(application: AXUIElementRef) -> Option<String> {
        let root = attribute(application, "AXFocusedWindow")?;
        let mut queue = std::collections::VecDeque::from([(root, 0)]);
        let started = std::time::Instant::now();
        let mut visited = std::collections::HashSet::new();
        while let Some((element, depth)) = queue.pop_front() {
            if visited.len() >= 120 || started.elapsed() > std::time::Duration::from_millis(60) {
                break;
            }
            if !visited.insert(element.as_CFTypeRef() as usize) {
                continue;
            }
            unsafe {
                AXUIElementSetMessagingTimeout(element.as_CFTypeRef(), 0.1);
            }
            if let Some(role) = element_role(element.as_CFTypeRef()) {
                if matches!(role.as_str(), "AXToolbar" | "AXMenuBar" | "AXScrollBar" | "AXDockItem")
                {
                    continue;
                }
            }
            if let Some(text) = element_selection(element.as_CFTypeRef()) {
                return Some(text);
            }
            if depth >= 18 {
                continue;
            }
            for name in ["AXSelectedChildren", "AXVisibleChildren", "AXContents", "AXChildren"] {
                if let Some(children) = attribute(element.as_CFTypeRef(), name)
                    .and_then(|value| value.downcast::<CFArray>())
                {
                    for child in children.iter().take(64) {
                        if !(*child).is_null() {
                            queue.push_back((
                                unsafe { CFType::wrap_under_get_rule(*child) },
                                depth + 1,
                            ));
                        }
                    }
                }
            }
        }
        None
    }

    fn find_enabled_copy_menu_item(application: AXUIElementRef) -> Option<CFType> {
        let menu_bar = attribute(application, "AXMenuBar")?;
        let top_items = attribute(menu_bar.as_CFTypeRef(), "AXChildren")?.downcast::<CFArray>()?;
        for top_ptr in top_items.iter().take(12) {
            if (*top_ptr).is_null() {
                continue;
            }
            let top_item = unsafe { CFType::wrap_under_get_rule(*top_ptr) };
            let Some(submenus) = attribute(top_item.as_CFTypeRef(), "AXChildren")
                .and_then(|value| value.downcast::<CFArray>())
            else {
                continue;
            };
            for menu_ptr in submenus.iter().take(2) {
                if (*menu_ptr).is_null() {
                    continue;
                }
                let menu = unsafe { CFType::wrap_under_get_rule(*menu_ptr) };
                let Some(items) = attribute(menu.as_CFTypeRef(), "AXChildren")
                    .and_then(|value| value.downcast::<CFArray>())
                else {
                    continue;
                };
                for item_ptr in items.iter().take(48) {
                    if (*item_ptr).is_null() {
                        continue;
                    }
                    let item = unsafe { CFType::wrap_under_get_rule(*item_ptr) };
                    let is_cmd_c = attribute(item.as_CFTypeRef(), "AXMenuItemCmdChar")
                        .and_then(|value| value.downcast::<CFString>())
                        .is_some_and(|ch| ch.to_string().eq_ignore_ascii_case("c"));
                    if !is_cmd_c {
                        continue;
                    }
                    let modifiers = attribute(item.as_CFTypeRef(), "AXMenuItemCmdModifiers")
                        .and_then(|value| value.downcast::<CFNumber>())
                        .and_then(|n| n.to_i64())
                        .unwrap_or(0);
                    if modifiers != 0 {
                        continue;
                    }
                    let enabled = attribute(item.as_CFTypeRef(), "AXEnabled")
                        .and_then(|value| value.downcast::<CFBoolean>())
                        .is_some_and(|flag| flag == CFBoolean::true_value());
                    if enabled {
                        return Some(item);
                    }
                }
            }
        }
        None
    }

    fn post_cmd_c_keystroke() {
        const K_VK_ANSI_C: u16 = 8;
        const K_CG_EVENT_FLAG_MASK_COMMAND: u64 = 0x0010_0000;
        const K_CG_HID_EVENT_TAP: u32 = 0;
        unsafe {
            let down = CGEventCreateKeyboardEvent(ptr::null(), K_VK_ANSI_C, true);
            if !down.is_null() {
                CGEventSetFlags(down, K_CG_EVENT_FLAG_MASK_COMMAND);
                CGEventPost(K_CG_HID_EVENT_TAP, down);
                CFRelease(down);
            }
            let up = CGEventCreateKeyboardEvent(ptr::null(), K_VK_ANSI_C, false);
            if !up.is_null() {
                CGEventSetFlags(up, K_CG_EVENT_FLAG_MASK_COMMAND);
                CGEventPost(K_CG_HID_EVENT_TAP, up);
                CFRelease(up);
            }
        }
    }

    fn capture_via_menu_copy_preserving_pasteboard(application: AXUIElementRef) -> Option<String> {
        let copy_item = find_enabled_copy_menu_item(application)?;
        autoreleasepool(|_| {
            let pb_cls = AnyClass::get(c"NSPasteboard")?;
            let item_cls = AnyClass::get(c"NSPasteboardItem")?;
            let array_cls = AnyClass::get(c"NSMutableArray")?;
            let pb: *mut AnyObject = unsafe { msg_send![pb_cls, generalPasteboard] };
            if pb.is_null() {
                return None;
            }
            let before_count: isize = unsafe { msg_send![pb, changeCount] };

            // Snapshot every item and representation so the user's clipboard is restored losslessly.
            let mut snapshot: Vec<Vec<(String, Vec<u8>)>> = Vec::new();
            let pb_items: *mut AnyObject = unsafe { msg_send![pb, pasteboardItems] };
            if !pb_items.is_null() {
                let item_count: usize = unsafe { msg_send![pb_items, count] };
                for idx in 0..item_count {
                    let item: *mut AnyObject = unsafe { msg_send![pb_items, objectAtIndex: idx] };
                    if item.is_null() {
                        continue;
                    }
                    let types: *mut AnyObject = unsafe { msg_send![item, types] };
                    if types.is_null() {
                        continue;
                    }
                    let type_count: usize = unsafe { msg_send![types, count] };
                    let mut entry: Vec<(String, Vec<u8>)> = Vec::new();
                    for t_idx in 0..type_count {
                        let ty_obj: *mut AnyObject =
                            unsafe { msg_send![types, objectAtIndex: t_idx] };
                        if ty_obj.is_null() {
                            continue;
                        }
                        let ty_name =
                            unsafe { CFString::wrap_under_get_rule(ty_obj as CFStringRef) }
                                .to_string();
                        if ty_name.starts_with("org.nspasteboard.") {
                            continue;
                        }
                        let data_obj: *mut AnyObject =
                            unsafe { msg_send![item, dataForType: ty_obj] };
                        if !data_obj.is_null() {
                            let bytes =
                                unsafe { CFData::wrap_under_get_rule(data_obj as CFDataRef) }
                                    .bytes()
                                    .to_vec();
                            entry.push((ty_name, bytes));
                        }
                    }
                    if !entry.is_empty() {
                        snapshot.push(entry);
                    }
                }
            }

            // Trigger Copy via Accessibility AXPress first; fall back to Cmd+C if the app's
            // out-of-process plugin (such as Chrome PDFium) requires keyboard dispatch.
            unsafe {
                AXUIElementPerformAction(
                    copy_item.as_CFTypeRef(),
                    CFString::new("AXPress").as_concrete_TypeRef(),
                );
            }
            let mut changed = false;
            for _ in 0..5 {
                std::thread::sleep(std::time::Duration::from_millis(4));
                let now_count: isize = unsafe { msg_send![pb, changeCount] };
                if now_count != before_count {
                    changed = true;
                    break;
                }
            }
            if !changed {
                post_cmd_c_keystroke();
                for _ in 0..12 {
                    std::thread::sleep(std::time::Duration::from_millis(4));
                    let now_count: isize = unsafe { msg_send![pb, changeCount] };
                    if now_count != before_count {
                        changed = true;
                        break;
                    }
                }
            }
            if !changed {
                return None;
            }

            let utf8_key = CFString::new("public.utf8-plain-text");
            let utf8_ns = utf8_key.as_concrete_TypeRef() as *const AnyObject;
            let raw_str: *mut AnyObject = unsafe { msg_send![pb, stringForType: utf8_ns] };
            let captured = if !raw_str.is_null() {
                let text = unsafe { CFString::wrap_under_get_rule(raw_str as CFStringRef) }
                    .to_string();
                if text.trim().is_empty() {
                    None
                } else {
                    Some(text)
                }
            } else {
                None
            };

            // Always restore the user's original clipboard immediately.
            let _: isize = unsafe { msg_send![pb, clearContents] };
            if !snapshot.is_empty() {
                let restored_array: *mut AnyObject =
                    unsafe { msg_send![array_cls, arrayWithCapacity: snapshot.len()] };
                if !restored_array.is_null() {
                    let empty_marker = CFData::from_buffer(&[]);
                    let empty_ns = empty_marker.as_concrete_TypeRef() as *const AnyObject;
                    let transient_key = CFString::new("org.nspasteboard.TransientType");
                    let autogen_key = CFString::new("org.nspasteboard.AutoGeneratedType");
                    for (idx, entries) in snapshot.iter().enumerate() {
                        let new_item: *mut AnyObject = unsafe { msg_send![item_cls, new] };
                        if new_item.is_null() {
                            continue;
                        }
                        for (ty_name, bytes) in entries {
                            let cf_type = CFString::new(ty_name);
                            let cf_data = CFData::from_buffer(bytes);
                            let _: bool = unsafe {
                                msg_send![
                                    new_item,
                                    setData: cf_data.as_concrete_TypeRef() as *const AnyObject,
                                    forType: cf_type.as_concrete_TypeRef() as *const AnyObject
                                ]
                            };
                        }
                        if idx == 0 {
                            let _: bool = unsafe {
                                msg_send![
                                    new_item,
                                    setData: empty_ns,
                                    forType: transient_key.as_concrete_TypeRef() as *const AnyObject
                                ]
                            };
                            let _: bool = unsafe {
                                msg_send![
                                    new_item,
                                    setData: empty_ns,
                                    forType: autogen_key.as_concrete_TypeRef() as *const AnyObject
                                ]
                            };
                        }
                        let _: () = unsafe { msg_send![restored_array, addObject: new_item] };
                        let _: () = unsafe { msg_send![new_item, release] };
                    }
                    let _: bool = unsafe { msg_send![pb, writeObjects: restored_array] };
                }
            }

            captured
        })
    }

    fn read_selection(external_only: bool, dragged: bool) -> Result<String, String> {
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
        let focused_app = attribute(system.as_CFTypeRef(), "AXFocusedApplication");
        if external_only {
            if let Some(application) = focused_app.as_ref() {
                let mut app_pid = 0;
                if unsafe { AXUIElementGetPid(application.as_CFTypeRef(), &mut app_pid) } == 0
                    && app_pid == std::process::id() as i32
                {
                    return Err("不监听方寸自身选区".into());
                }
            }
        }
        let activated = focused_app
            .as_ref()
            .is_some_and(|application| activate_accessibility_for_app(application.as_CFTypeRef()));

        let hit_element = element_at_quartz_cursor(system.as_CFTypeRef());
        if let Some(hit) = hit_element.as_ref() {
            unsafe {
                AXUIElementSetMessagingTimeout(hit.as_CFTypeRef(), 0.25);
            }
            if is_secure_field(hit.as_CFTypeRef()) {
                return Err("密码输入区域不支持划词翻译".into());
            }
            if external_only {
                let mut hit_pid = 0;
                if unsafe { AXUIElementGetPid(hit.as_CFTypeRef(), &mut hit_pid) } == 0
                    && hit_pid == std::process::id() as i32
                {
                    return Err("不监听方寸自身选区".into());
                }
                if let Some(role) = element_role(hit.as_CFTypeRef()) {
                    if is_ignored_mouse_role(&role, dragged) {
                        return Err("已忽略输入框或按钮区域的误触".into());
                    }
                }
            }
        }

        let focused = attribute(system.as_CFTypeRef(), "AXFocusedUIElement")
            .or_else(|| {
                focused_app
                    .as_ref()
                    .and_then(|application| attribute(application.as_CFTypeRef(), "AXFocusedUIElement"))
            })
            .or_else(|| {
                focused_app
                    .as_ref()
                    .and_then(|application| attribute(application.as_CFTypeRef(), "AXFocusedWindow"))
            });
        if let Some(focused_el) = focused.as_ref() {
            let mut pid = 0;
            if external_only
                && (unsafe { AXUIElementGetPid(focused_el.as_CFTypeRef(), &mut pid) } != 0
                    || pid == std::process::id() as i32)
            {
                return Err("不监听方寸自身选区".into());
            }
            unsafe {
                AXUIElementSetMessagingTimeout(focused_el.as_CFTypeRef(), 0.5);
            }
            if is_secure_field(focused_el.as_CFTypeRef()) {
                return Err("密码输入区域不支持划词翻译".into());
            }
            if external_only {
                if let Some(role) = element_role(focused_el.as_CFTypeRef()) {
                    if is_ignored_mouse_role(&role, dragged) {
                        return Err("已忽略输入框或按钮区域的误触".into());
                    }
                }
            }
        }

        let ancestor_extract = |hit: Option<&CFType>, focus: Option<&CFType>| -> Option<String> {
            hit.and_then(|el| selection_from_ancestors(el.as_CFTypeRef(), 18))
                .or_else(|| focus.and_then(|el| selection_from_ancestors(el.as_CFTypeRef(), 12)))
        };

        let mut text = ancestor_extract(hit_element.as_ref(), focused.as_ref());
        if text.is_none() && activated {
            std::thread::sleep(std::time::Duration::from_millis(40));
            let retry_hit = element_at_quartz_cursor(system.as_CFTypeRef());
            text = ancestor_extract(retry_hit.as_ref().or(hit_element.as_ref()), focused.as_ref());
        }
        // Stage-2 fallback for sandboxed renderers (Chrome built-in PDF viewer, canvas apps):
        // check whether Edit -> Copy (⌘C) is enabled and restore NSPasteboard losslessly before
        // paying for a full window AX BFS walk.
        if text.is_none() {
            if let Some(app_el) = focused_app.as_ref() {
                text = capture_via_menu_copy_preserving_pasteboard(app_el.as_CFTypeRef());
            }
        }
        if text.is_none() {
            if let Some(app_el) = focused_app.as_ref() {
                text = window_selection(app_el.as_CFTypeRef());
            }
        }
        let text = text.ok_or("未读取到选中文字；若在浏览器内置 PDF 或画布中，请按 ⌘C 后点下方粘贴即译")?;
        let text = text.trim();
        if text.is_empty() {
            return Err("请先选中文字；若应用不支持取词，可按 ⌘C 复制后粘贴".into());
        }
        if external_only && !is_meaningful_mouse_selection(text) {
            return Err("已忽略空白或单字符误触".into());
        }
        if text.chars().count() > 8_000 {
            return Err("选中文字超过 8000 字，请缩小选区后重试".into());
        }
        Ok(text.to_string())
    }

    #[cfg(test)]
    mod tests {
        use super::{
            accessibility_activation_flags, is_ignored_mouse_role, is_meaningful_mouse_selection,
            is_supported_browser_title,
        };

        #[test]
        fn recognizes_localized_safari_titles() {
            assert!(is_supported_browser_title("Safari"));
            assert!(is_supported_browser_title("Safari浏览器"));
            assert!(is_supported_browser_title("Safari Technology Preview"));
            assert!(is_supported_browser_title("Google Chrome"));
            assert!(!is_supported_browser_title("方寸"));
        }

        #[test]
        fn selects_accessibility_flags_for_zotero_browsers_and_editors() {
            assert_eq!(accessibility_activation_flags("Zotero"), (true, false));
            assert_eq!(accessibility_activation_flags("Firefox"), (true, false));
            assert_eq!(accessibility_activation_flags("Google Chrome"), (true, true));
            assert_eq!(accessibility_activation_flags("Google Chrome Canary"), (true, true));
            assert_eq!(accessibility_activation_flags("Microsoft Edge"), (true, true));
            assert_eq!(accessibility_activation_flags("Arc"), (true, true));
            assert_eq!(accessibility_activation_flags("Obsidian"), (true, false));
            assert_eq!(accessibility_activation_flags("飞书"), (true, false));
            assert_eq!(accessibility_activation_flags("Safari"), (false, false));
            assert_eq!(accessibility_activation_flags("预览"), (false, false));
            assert_eq!(accessibility_activation_flags("方寸"), (false, false));
        }

        #[test]
        fn filters_accidental_micro_selections_while_keeping_real_terms() {
            assert!(!is_meaningful_mouse_selection(""));
            assert!(!is_meaningful_mouse_selection("   "));
            assert!(!is_meaningful_mouse_selection("..."));
            assert!(!is_meaningful_mouse_selection("2026"));
            assert!(!is_meaningful_mouse_selection("a"));
            assert!(is_meaningful_mouse_selection("RL"));
            assert!(is_meaningful_mouse_selection("Transformer"));
            assert!(is_meaningful_mouse_selection("熵"));
        }

        #[test]
        fn ignores_omnibox_and_double_clicked_buttons_on_mouse_auto_popup() {
            assert!(is_ignored_mouse_role("AXTextField", true));
            assert!(is_ignored_mouse_role("AXComboBox", true));
            assert!(is_ignored_mouse_role("AXSearchField", true));
            assert!(!is_ignored_mouse_role("AXStaticText", true));
            assert!(!is_ignored_mouse_role("AXWebArea", false));
            assert!(is_ignored_mouse_role("AXButton", false));
            assert!(!is_ignored_mouse_role("AXButton", true));
        }
    }
}
