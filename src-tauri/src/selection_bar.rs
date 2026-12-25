use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
#[cfg(not(feature = "mas-preflight"))]
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Listener, Manager, WebviewWindow};

#[cfg(windows)]
mod win;

const BAR: &str = "selection-bar";

static APPLE_PREPARE_ACTIVE: AtomicUsize = AtomicUsize::new(0);

/// Keeps the floating selection bar open while macOS's native Translation
/// language-pack download sheet is presented from `selection-bar`.
pub struct ApplePrepareGuard {
    active: bool,
}

impl Drop for ApplePrepareGuard {
    fn drop(&mut self) {
        if self.active {
            APPLE_PREPARE_ACTIVE.fetch_sub(1, Ordering::SeqCst);
        }
    }
}

pub fn begin_apple_prepare(window_label: &str) -> ApplePrepareGuard {
    if window_label == BAR {
        APPLE_PREPARE_ACTIVE.fetch_add(1, Ordering::SeqCst);
        ApplePrepareGuard { active: true }
    } else {
        ApplePrepareGuard { active: false }
    }
}

#[cfg(any(not(feature = "mas-preflight"), test))]
pub fn is_apple_prepare_active() -> bool {
    APPLE_PREPARE_ACTIVE.load(Ordering::SeqCst) > 0
}

fn can_use_translation_popup(label: &str) -> bool {
    label == "translation" || (!cfg!(feature = "mas-preflight") && label == BAR)
}

#[cfg(not(feature = "mas-preflight"))]
const PILL_WIDTH: f64 = 136.0;
#[cfg(not(feature = "mas-preflight"))]
const PILL_HEIGHT: f64 = 36.0;
#[cfg(not(feature = "mas-preflight"))]
const CARD_WIDTH: f64 = 388.0;
#[cfg(not(feature = "mas-preflight"))]
const CARD_DEFAULT_HEIGHT: f64 = 256.0;

#[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
tauri_nspanel::tauri_panel! {
    panel!(SelectionPanel {
        config: {
            can_become_key_window: true,
            can_become_main_window: false,
            is_floating_panel: true
        }
    })
}

fn default_engine() -> String {
    "ai".into()
}

fn normalize_engine(engine: &str) -> String {
    if engine == "fast" {
        "fast".into()
    } else {
        "ai".into()
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionBarPreferences {
    pub enabled: bool,
    pub trigger_mode: String,
    pub unwrap_pdf: bool,
    #[serde(default = "default_engine")]
    pub engine: String,
}

impl Default for SelectionBarPreferences {
    fn default() -> Self {
        Self {
            enabled: false,
            trigger_mode: "pill".into(),
            unwrap_pdf: true,
            engine: default_engine(),
        }
    }
}

#[cfg(not(feature = "mas-preflight"))]
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectionBarResetPayload {
    pub pinned: bool,
    pub instant: bool,
    pub unwrap_pdf: bool,
    pub engine: String,
    pub error: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QuickVocabularyPayload {
    pub reply_event: String,
    pub term: String,
    pub definition: String,
    pub context: String,
}

pub struct SelectionBarState {
    enabled: AtomicBool,
    #[cfg(not(feature = "mas-preflight"))]
    started: AtomicBool,
    #[cfg(not(feature = "mas-preflight"))]
    pinned: AtomicBool,
    #[cfg(not(feature = "mas-preflight"))]
    shortcut_active: AtomicBool,
    #[cfg(windows)]
    shortcut_pending: AtomicBool,
    #[cfg(windows)]
    source: Mutex<Option<(isize, u32)>>,
    trigger_instant: AtomicBool,
    unwrap_pdf: AtomicBool,
    engine_fast: AtomicBool,
    #[cfg(not(feature = "mas-preflight"))]
    text: Mutex<String>,
    #[cfg(not(feature = "mas-preflight"))]
    latest_payload: Mutex<Option<SelectionBarResetPayload>>,
}

impl Default for SelectionBarState {
    fn default() -> Self {
        Self {
            enabled: AtomicBool::new(false),
            #[cfg(not(feature = "mas-preflight"))]
            started: AtomicBool::new(false),
            #[cfg(not(feature = "mas-preflight"))]
            pinned: AtomicBool::new(false),
            #[cfg(not(feature = "mas-preflight"))]
            shortcut_active: AtomicBool::new(false),
            #[cfg(windows)]
            shortcut_pending: AtomicBool::new(false),
            #[cfg(windows)]
            source: Mutex::new(None),
            trigger_instant: AtomicBool::new(false),
            unwrap_pdf: AtomicBool::new(true),
            engine_fast: AtomicBool::new(false),
            #[cfg(not(feature = "mas-preflight"))]
            text: Mutex::new(String::new()),
            #[cfg(not(feature = "mas-preflight"))]
            latest_payload: Mutex::new(None),
        }
    }
}

fn normalize_trigger_mode(mode: &str) -> String {
    if mode == "instant" {
        "instant".into()
    } else {
        "pill".into()
    }
}

fn preferences_from_state(state: &SelectionBarState) -> SelectionBarPreferences {
    SelectionBarPreferences {
        enabled: state.enabled.load(Ordering::SeqCst),
        trigger_mode: if state.trigger_instant.load(Ordering::SeqCst) {
            "instant".into()
        } else {
            "pill".into()
        },
        unwrap_pdf: state.unwrap_pdf.load(Ordering::SeqCst),
        engine: if state.engine_fast.load(Ordering::SeqCst) {
            "fast".into()
        } else {
            "ai".into()
        },
    }
}

fn save_preferences_file(app: &AppHandle, prefs: &SelectionBarPreferences) -> Result<(), String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|_| "无法读取应用配置目录".to_string())?;
    std::fs::create_dir_all(&dir).map_err(|_| "无法创建配置目录".to_string())?;
    let serialized =
        serde_json::to_string_pretty(prefs).map_err(|_| "无法序列化划词配置".to_string())?;
    std::fs::write(dir.join("selection-bar.json"), serialized)
        .map_err(|_| "划词设置保存失败，请重试".to_string())
}

#[cfg(all(any(target_os = "macos", windows), not(feature = "mas-preflight")))]
fn ensure_monitor_started(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let _ = ensure_panel_created(&handle);
        });
    }
    let state = app.state::<SelectionBarState>();
    if !state.started.swap(true, Ordering::SeqCst) {
        let handle = app.clone();
        std::thread::spawn(move || monitor(handle));
    }
}

#[cfg(windows)]
pub(crate) fn request_shortcut(app: &AppHandle) {
    app.state::<SelectionBarState>().shortcut_pending.store(true, Ordering::SeqCst);
    ensure_monitor_started(app);
}

#[cfg(any(target_os = "macos", windows))]
fn restore_translation_settings(state: &SelectionBarState, saved: &SelectionBarPreferences) {
    #[cfg(not(feature = "mas-preflight"))]
    state
        .trigger_instant
        .store(saved.trigger_mode == "instant", Ordering::SeqCst);
    state.unwrap_pdf.store(saved.unwrap_pdf, Ordering::SeqCst);
    state
        .engine_fast
        .store(saved.engine == "fast", Ordering::SeqCst);
}

#[cfg(all(feature = "mas-preflight", test))]
#[test]
fn preflight_ignores_old_monitor_settings_but_keeps_the_translation_engine() {
    let state = SelectionBarState::default();
    let saved = serde_json::from_str(
        r#"{"enabled":true,"triggerMode":"instant","unwrapPdf":false,"engine":"fast"}"#,
    )
    .unwrap();
    restore_translation_settings(&state, &saved);
    let current = preferences_from_state(&state);
    assert!(!current.enabled);
    assert_eq!(current.trigger_mode, "pill");
    assert_eq!(current.engine, "fast");
    assert!(!current.unwrap_pdf);
    assert!(can_use_translation_popup("translation"));
    assert!(!can_use_translation_popup("selection-bar"));
}

pub fn restore_preferences(app: &AppHandle) {
    #[cfg(any(target_os = "macos", windows))]
    {
        let Ok(dir) = app.path().app_config_dir() else {
            return;
        };
        let Ok(raw) = std::fs::read_to_string(dir.join("selection-bar.json")) else {
            return;
        };
        let Ok(saved) = serde_json::from_str::<SelectionBarPreferences>(&raw) else {
            return;
        };
        let state = app.state::<SelectionBarState>();
        restore_translation_settings(&state, &saved);
        #[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
        let can_start = saved.enabled && crate::translation_window::macos::trusted(false);
        #[cfg(windows)]
        let can_start = saved.enabled;
        #[cfg(not(feature = "mas-preflight"))]
        if can_start {
            state.enabled.store(true, Ordering::SeqCst);
            ensure_monitor_started(app);
        }
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    let _ = app;
}

#[tauri::command]
pub fn selection_bar_enabled(app: AppHandle) -> bool {
    app.state::<SelectionBarState>().enabled.load(Ordering::SeqCst)
}

#[tauri::command]
pub fn get_selection_bar_preferences(app: AppHandle) -> SelectionBarPreferences {
    let state = app.state::<SelectionBarState>();
    preferences_from_state(&state)
}

#[cfg(not(feature = "mas-preflight"))]
#[tauri::command]
pub fn get_selection_bar_state(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Option<SelectionBarResetPayload>, String> {
    if window.label() != BAR {
        return Err("只能从划词浮条读取状态".into());
    }
    app.state::<SelectionBarState>()
        .latest_payload
        .lock()
        .map(|guard| guard.clone())
        .map_err(|_| "无法读取浮条初始状态".into())
}

#[cfg(not(feature = "mas-preflight"))]
fn dismiss(app: &AppHandle) {
    let state = app.state::<SelectionBarState>();
    state.pinned.store(false, Ordering::SeqCst);
    state.shortcut_active.store(false, Ordering::SeqCst);
    if let Ok(mut text) = state.text.lock() {
        text.clear();
    }
    if let Ok(mut latest) = state.latest_payload.lock() {
        *latest = None;
    }
    crate::ai_service::translation::cancel_window(BAR);
    if let Some(window) = app.get_webview_window(BAR) {
        let payload = SelectionBarResetPayload {
            pinned: false,
            instant: false,
            unwrap_pdf: state.unwrap_pdf.load(Ordering::SeqCst),
            engine: if state.engine_fast.load(Ordering::SeqCst) {
                "fast".into()
            } else {
                "ai".into()
            },
            error: String::new(),
        };
        let _ = window.emit("selection-bar-reset", payload);
        #[cfg(windows)]
        let _ = app.run_on_main_thread(move || {
            let _ = win::set_visible(&window, false);
        });
        #[cfg(not(windows))]
        let _ = window.hide();
    }
}

#[cfg(not(feature = "mas-preflight"))]
#[tauri::command]
pub fn set_selection_bar_pinned(
    window: WebviewWindow,
    app: AppHandle,
    pinned: bool,
) -> Result<bool, String> {
    if window.label() != BAR {
        return Err("只能固定划词浮窗".into());
    }
    app.state::<SelectionBarState>()
        .pinned
        .store(pinned, Ordering::SeqCst);
    Ok(pinned)
}

#[tauri::command]
pub fn set_selection_bar_engine(
    window: WebviewWindow,
    app: AppHandle,
    engine: String,
) -> Result<String, String> {
    if window.label() != "main" && !can_use_translation_popup(window.label()) {
        return Err("只能从翻译窗口切换引擎".into());
    }
    let normalized = normalize_engine(&engine);
    let state = app.state::<SelectionBarState>();
    let mut next = preferences_from_state(&state);
    next.engine = normalized.clone();
    save_preferences_file(&app, &next)?;
    state
        .engine_fast
        .store(normalized == "fast", Ordering::SeqCst);
    Ok(normalized)
}

#[tauri::command]
pub fn set_selection_bar_preferences(
    window: WebviewWindow,
    app: AppHandle,
    enabled: bool,
    trigger_mode: String,
    unwrap_pdf: bool,
    engine: Option<String>,
) -> Result<SelectionBarPreferences, String> {
    if window.label() != "main" {
        return Err("请在主窗口设置划词浮条".into());
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (app, enabled, trigger_mode, unwrap_pdf, engine);
        Err("当前仅支持 macOS".into())
    }
    #[cfg(any(target_os = "macos", windows))]
    {
        #[cfg(feature = "mas-preflight")]
        crate::mas_preflight::check_preferences(enabled, &trigger_mode)?;
        #[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
        if enabled && !crate::translation_window::macos::trusted(false) {
            return Err("请先在系统设置中授予方寸辅助功能权限，再开启划词取词".into());
        }
        let state = app.state::<SelectionBarState>();
        let normalized_mode = normalize_trigger_mode(&trigger_mode);
        let normalized_engine = engine
            .as_deref()
            .map(normalize_engine)
            .unwrap_or_else(|| {
                if state.engine_fast.load(Ordering::SeqCst) {
                    "fast".into()
                } else {
                    "ai".into()
                }
            });
        let next = SelectionBarPreferences {
            enabled,
            trigger_mode: normalized_mode.clone(),
            unwrap_pdf,
            engine: normalized_engine.clone(),
        };
        save_preferences_file(&app, &next)?;
        state.enabled.store(enabled, Ordering::SeqCst);
        state
            .trigger_instant
            .store(normalized_mode == "instant", Ordering::SeqCst);
        state.unwrap_pdf.store(unwrap_pdf, Ordering::SeqCst);
        state
            .engine_fast
            .store(normalized_engine == "fast", Ordering::SeqCst);
        #[cfg(not(feature = "mas-preflight"))]
        if !enabled && !state.shortcut_active.load(Ordering::SeqCst) {
            dismiss(&app);
        }
        #[cfg(not(feature = "mas-preflight"))]
        if enabled {
            ensure_monitor_started(&app);
        }
        Ok(next)
    }
}

#[cfg(not(feature = "mas-preflight"))]
#[tauri::command]
pub fn set_selection_bar_enabled(
    window: WebviewWindow,
    app: AppHandle,
    enabled: bool,
) -> Result<bool, String> {
    let current = get_selection_bar_preferences(app.clone());
    let updated = set_selection_bar_preferences(
        window,
        app,
        enabled,
        current.trigger_mode,
        current.unwrap_pdf,
        Some(current.engine),
    )?;
    Ok(updated.enabled)
}

#[tauri::command]
pub async fn save_selection_vocabulary(
    window: WebviewWindow,
    app: AppHandle,
    term: String,
    definition: String,
    context: String,
) -> Result<bool, String> {
    if !can_use_translation_popup(window.label()) {
        return Err("只能从划词或翻译浮窗收藏生词".into());
    }
    let clean_term = term.trim().to_string();
    let clean_definition = definition.trim().to_string();
    if clean_term.is_empty() || clean_term.chars().count() > 120 || clean_definition.is_empty() {
        return Err("生词或释义无效，无法收藏".into());
    }
    let clean_context: String = context.trim().chars().take(500).collect();
    // Only the main window owns the database. Emitting an event alone doesn't confirm a write.
    static NEXT_SAVE: AtomicU64 = AtomicU64::new(0);
    let reply_event = format!(
        "fangcun:vocabulary-saved-{}",
        NEXT_SAVE.fetch_add(1, Ordering::Relaxed)
    );
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let listener = app.once(reply_event.clone(), move |event| {
        let _ = sender.send(serde_json::from_str::<bool>(event.payload()).ok());
    });
    let sent = app.emit_to(
        "main",
        "fangcun:quick-save-vocabulary",
        QuickVocabularyPayload {
            reply_event,
            term: clean_term,
            definition: clean_definition,
            context: clean_context,
        },
    );
    if sent.is_err() {
        app.unlisten(listener);
        return Err("无法同步生词到主工作台，请重试".into());
    }
    match tokio::time::timeout(std::time::Duration::from_secs(8), receiver).await {
        Ok(Ok(Some(added))) => Ok(added),
        Ok(_) => Err("写入单词本失败，请重试".into()),
        Err(_) => {
            app.unlisten(listener);
            Err("未收到收藏确认，请检查单词本后重试".into())
        }
    }
}

#[cfg(not(feature = "mas-preflight"))]
#[tauri::command]
pub async fn selection_bar_action(
    window: WebviewWindow,
    app: AppHandle,
    action: String,
) -> Result<String, String> {
    if window.label() != BAR {
        return Err("只能从划词浮条操作".into());
    }
    if action == "dismiss" {
        dismiss(&app);
        return Ok(String::new());
    }
    let state = app.state::<SelectionBarState>();
    let pinned = state.pinned.load(Ordering::SeqCst);
    if action == "open_studio" {
        let text = state.text.lock().map_err(|_| "无法读取选区")?.clone();
        let selected = if text.is_empty() {
            Err("请先选中文字，或粘贴文本后点击翻译。".into())
        } else {
            Ok(text.clone())
        };
        crate::translation_window::show_popup(&app, selected)?;
        if !pinned {
            dismiss(&app);
        }
        return Ok(text);
    }
    if !matches!(action.as_str(), "translate" | "dictionary" | "auto") {
        return Err("未知操作".into());
    }
    let allowed = selection_bar_enabled(app.clone()) || state.shortcut_active.load(Ordering::SeqCst);
    if !allowed {
        return Err("划词浮条已关闭".into());
    }
    let text = state.text.lock().map_err(|_| "无法读取选区")?.clone();
    if text.is_empty() {
        return Err("选区已失效，请重新选择".into());
    }
    if action == "dictionary" && text.chars().count() > 120 {
        return Err("查词支持 120 字以内，请缩小选区或使用翻译".into());
    }
    // Expand in place without activating the main app or creating another window.
    if !pinned {
        if let Ok(Some(monitor)) = window.current_monitor() {
            let p = monitor.position();
            let s = monitor.size();
            let scale = monitor.scale_factor();
            if let Ok(current) = window.outer_position() {
                let x = (current.x as f64)
                    .min(p.x as f64 + s.width as f64 - (CARD_WIDTH + 8.0) * scale)
                    .max(p.x as f64 + 8.0 * scale);
                let y = (current.y as f64)
                    .min(p.y as f64 + s.height as f64 - 380.0 * scale)
                    .max(p.y as f64 + 8.0 * scale);
                window
                    .set_position(tauri::PhysicalPosition::new(x as i32, y as i32))
                    .map_err(|_| "无法定位结果")?;
            }
        }
    }
    #[cfg(windows)]
    let _ = app.run_on_main_thread(move || win::restore_focus(&window));
    Ok(text)
}

#[cfg(not(feature = "mas-preflight"))]
#[tauri::command]
pub fn selection_bar_resize(window: WebviewWindow, height: f64) -> Result<(), String> {
    if window.label() != BAR {
        return Err("只能调整划词浮条尺寸".into());
    }
    let collapsed = height <= 48.0;
    let (width, target_height) = if collapsed {
        (PILL_WIDTH, PILL_HEIGHT)
    } else {
        (CARD_WIDTH, height.clamp(176.0, 540.0))
    };
    window
        .set_size(tauri::LogicalSize::new(width, target_height))
        .map_err(|_| "无法调整浮条尺寸".to_string())?;
    #[cfg(target_os = "macos")]
    apply_panel_corner_radius(&window, if collapsed { PILL_HEIGHT / 2.0 } else { 13.0 });
    if let Ok(Some(monitor)) = window.current_monitor() {
        let scale = monitor.scale_factor();
        let monitor_position = monitor.position();
        let monitor_size = monitor.size();
        if let Ok(position) = window.outer_position() {
            let max_x = monitor_position.x
                + (monitor_size.width as f64 - (width + 8.0) * scale).max(0.0) as i32;
            let max_y = monitor_position.y
                + (monitor_size.height as f64 - (target_height + 8.0) * scale).max(0.0) as i32;
            let min_x = monitor_position.x + (8.0 * scale) as i32;
            let min_y = monitor_position.y + (8.0 * scale) as i32;
            let x = position.x.clamp(min_x, max_x.max(min_x));
            let y = position.y.clamp(min_y, max_y.max(min_y));
            window
                .set_position(tauri::PhysicalPosition::new(x, y))
                .map_err(|_| "无法定位浮条".to_string())?;
        }
    }
    Ok(())
}

#[cfg(all(any(target_os = "macos", windows), not(feature = "mas-preflight")))]
pub(crate) fn show_from_shortcut(
    app: &AppHandle,
    selected: Result<String, String>,
    cursor: tauri::PhysicalPosition<f64>,
) -> Result<(), String> {
    let state = app.state::<SelectionBarState>();
    state.shortcut_active.store(true, Ordering::SeqCst);
    ensure_monitor_started(app);
    let (text, error) = match selected {
        Ok(text) => (text, String::new()),
        Err(message) => (String::new(), message),
    };
    present_panel(app, text, error, cursor, true)
}

#[cfg(not(any(target_os = "macos", windows)))]
#[allow(dead_code)]
pub(crate) fn show_from_shortcut(
    _app: &AppHandle,
    _selected: Result<String, String>,
    _cursor: tauri::PhysicalPosition<f64>,
) -> Result<(), String> {
    Err("当前仅支持 macOS".into())
}

#[cfg(all(any(target_os = "macos", windows), not(feature = "mas-preflight")))]
fn monitor(app: AppHandle) {
    use std::time::{Duration, Instant};
    #[cfg(target_os = "macos")]
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn CGEventSourceButtonState(state: i32, button: u32) -> bool;
        fn CGEventSourceKeyState(state: i32, key: u16) -> bool;
    }
    #[cfg(windows)]
    let reader = win::Reader::new();
    let mut previous = false;
    let mut ignore_release = false;
    let mut down_cursor: Option<tauri::PhysicalPosition<f64>> = None;
    let mut last_release: Option<(Instant, tauri::PhysicalPosition<f64>)> = None;

    loop {
        let state = app.state::<SelectionBarState>();
        #[cfg(windows)]
        if state.shortcut_pending.swap(false, Ordering::SeqCst) {
            if let Ok(cursor) = app.cursor_position() {
                if let Err(error) = show_from_shortcut(&app, reader.selected_text(&app, None), cursor) {
                    eprintln!("划词浮窗无法显示: {error}");
                    dismiss(&app);
                }
            }
        }
        let enabled = state.enabled.load(Ordering::SeqCst);
        let shortcut_active = state.shortcut_active.load(Ordering::SeqCst);
        let active_watch = enabled || shortcut_active;
        #[cfg(windows)]
        let delay = if active_watch { 20 } else { 100 };
        #[cfg(target_os = "macos")]
        let delay = if active_watch { 35 } else { 300 };
        std::thread::sleep(Duration::from_millis(delay));
        if !active_watch {
            previous = false;
            down_cursor = None;
            continue;
        }
        // Only Escape's state is inspected; no typed characters are captured.
        #[cfg(target_os = "macos")]
        let (down, escape) = unsafe {
            (CGEventSourceButtonState(0, 0), CGEventSourceKeyState(0, 53))
        };
        #[cfg(windows)]
        let (down, escape) = (win::mouse_down(), win::escape_down());
        if is_apple_prepare_active() {
            previous = down;
            down_cursor = None;
            continue;
        }
        let visible = app
            .get_webview_window(BAR)
            .is_some_and(|window| window.is_visible().unwrap_or(false));
        if escape && visible {
            dismiss(&app);
        }
        let pinned = state.pinned.load(Ordering::SeqCst) && visible;

        if down && !previous {
            down_cursor = app.cursor_position().ok();
            #[cfg(target_os = "macos")]
            if enabled {
                crate::translation_window::macos::prepare_browser_accessibility();
            }
            ignore_release = app.get_webview_window(BAR).is_some_and(|w| {
                if !w.is_visible().unwrap_or(false) {
                    return false;
                }
                match (w.outer_position(), w.outer_size(), app.cursor_position()) {
                    (Ok(p), Ok(s), Ok(c)) => {
                        c.x >= p.x as f64
                            && c.y >= p.y as f64
                            && c.x < p.x as f64 + s.width as f64
                            && c.y < p.y as f64 + s.height as f64
                    }
                    _ => false,
                }
            });
            #[cfg(windows)]
            if enabled && !ignore_release {
                if let Some(pos) = down_cursor {
                    reader.prepare(pos);
                }
            }
            if visible && !ignore_release && !pinned {
                dismiss(&app);
            }
        }

        if previous && !down && !ignore_release && enabled {
            let up_cursor = app.cursor_position().ok();
            let dragged = match (down_cursor, up_cursor) {
                (Some(a), Some(b)) => (b.x - a.x).hypot(b.y - a.y) >= 4.0,
                _ => false,
            };
            let multi_click = match (last_release, up_cursor) {
                (Some((at, prev_pos)), Some(now_pos)) => {
                    at.elapsed() <= Duration::from_millis(480)
                        && (now_pos.x - prev_pos.x).hypot(now_pos.y - prev_pos.y) <= 12.0
                }
                _ => false,
            };
            last_release = up_cursor.map(|pos| (Instant::now(), pos));
            down_cursor = None;

            if dragged || multi_click {
                std::thread::sleep(Duration::from_millis(25));
                #[cfg(target_os = "macos")]
                let selected = crate::translation_window::macos::external_selected_text(dragged);
                #[cfg(windows)]
                let selected = match up_cursor {
                    Some(pos) if state.enabled.load(Ordering::SeqCst) => {
                        reader.selected_text(&app, Some(pos))
                    }
                    _ => Err(String::new()),
                };
                if let (Ok(text), Some(cursor)) = (selected, up_cursor) {
                    let handle = app.clone();
                    let show = move || {
                        if !selection_bar_enabled(handle.clone()) {
                            return;
                        }
                        let instant = handle
                            .state::<SelectionBarState>()
                            .trigger_instant
                            .load(Ordering::SeqCst);
                        if let Err(error) = present_panel(&handle, text, String::new(), cursor, instant)
                        {
                            // Do not log selected text or silently send it to any service.
                            eprintln!("划词浮条无法显示: {error}");
                            dismiss(&handle);
                        }
                    };
                    #[cfg(target_os = "macos")]
                    let _ = app.run_on_main_thread(show);
                    #[cfg(windows)]
                    show();
                }
            }
        } else if previous && !down {
            down_cursor = None;
        }
        previous = down;
    }
}

#[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
fn apply_panel_corner_radius(window: &WebviewWindow, radius: f64) {
    use tauri_nspanel::objc2::{
        msg_send,
        runtime::{AnyClass, AnyObject},
    };
    let Ok(ns_window_ptr) = window.ns_window() else {
        return;
    };
    let ns_window = ns_window_ptr as *mut AnyObject;
    if ns_window.is_null() {
        return;
    }
    unsafe {
        if let Some(color_cls) = AnyClass::get(c"NSColor") {
            let clear_color: *mut AnyObject = msg_send![color_cls, clearColor];
            if !clear_color.is_null() {
                let _: () = msg_send![ns_window, setOpaque: false];
                let _: () = msg_send![ns_window, setBackgroundColor: clear_color];
            }
        }
        let content_view: *mut AnyObject = msg_send![ns_window, contentView];
        if !content_view.is_null() {
            let _: () = msg_send![content_view, setWantsLayer: true];
            let layer: *mut AnyObject = msg_send![content_view, layer];
            if !layer.is_null() {
                let _: () = msg_send![layer, setCornerRadius: radius];
                let _: () = msg_send![layer, setMasksToBounds: true];
            }
        }
        let _: () = msg_send![ns_window, invalidateShadow];
    }
}

#[cfg(all(any(target_os = "macos", windows), not(feature = "mas-preflight")))]
fn ensure_panel_created(app: &AppHandle) -> Result<WebviewWindow, String> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    #[cfg(target_os = "macos")]
    use tauri_nspanel::{ManagerExt, WebviewWindowExt};

    let window = match app.get_webview_window(BAR) {
        Some(window) => window,
        None => {
            // On Windows this runs on the selection worker only after a real selection or shortcut.
            let builder = WebviewWindowBuilder::new(
                app, BAR, WebviewUrl::App("index.html?selectionBar=1".into()),
            );
            #[cfg(windows)]
            let builder = builder.transparent(true).shadow(false);
            builder
                .title("方寸 · 划词浮条")
                .inner_size(PILL_WIDTH, PILL_HEIGHT)
                .min_inner_size(130.0, 34.0)
                .resizable(true)
                .decorations(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .focused(false)
                .focusable(false)
                .accept_first_mouse(true)
                .visible(false)
                .build()
                .map_err(|_| "无法创建浮条")?
        }
    };
    #[cfg(target_os = "macos")]
    if app.get_webview_panel(BAR).is_err() {
        let panel = window
            .to_panel::<SelectionPanel>()
            .map_err(|_| "无法创建非激活浮条面板")?;
        panel
            .add_style_mask(tauri_nspanel::objc2_app_kit::NSWindowStyleMask::NonactivatingPanel)
            .map_err(|_| "无法设置浮条非激活模式")?;
        panel
            .add_style_mask(tauri_nspanel::objc2_app_kit::NSWindowStyleMask::Resizable)
            .map_err(|_| "无法设置浮条缩放模式")?;
        panel.set_floating_panel(true);
        panel.set_level(101);
        panel.set_hides_on_deactivate(false);
        panel.set_becomes_key_only_if_needed(true);
        panel.set_collection_behavior(
            tauri_nspanel::CollectionBehavior::new()
                .can_join_all_spaces()
                .full_screen_auxiliary()
                .transient()
                .into(),
        );
        apply_panel_corner_radius(&window, PILL_HEIGHT / 2.0);
    }
    Ok(window)
}

#[cfg(all(any(target_os = "macos", windows), not(feature = "mas-preflight")))]
fn present_panel(
    app: &AppHandle,
    text: String,
    error: String,
    cursor: tauri::PhysicalPosition<f64>,
    instant: bool,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    use tauri_nspanel::ManagerExt;

    let window = ensure_panel_created(app)?;

    let monitor = app
        .available_monitors()
        .map_err(|_| "无法读取屏幕")?
        .into_iter()
        .find(|m| {
            let p = m.position();
            let s = m.size();
            cursor.x >= p.x as f64
                && cursor.y >= p.y as f64
                && cursor.x < p.x as f64 + s.width as f64
                && cursor.y < p.y as f64 + s.height as f64
        })
        .or_else(|| app.primary_monitor().ok().flatten())
        .ok_or("无法定位屏幕")?;

    let scale = monitor.scale_factor();
    let p = monitor.position();
    let s = monitor.size();
    let state = app.state::<SelectionBarState>();
    let pinned = state.pinned.load(Ordering::SeqCst);
    let unwrap_pdf = state.unwrap_pdf.load(Ordering::SeqCst);
    let engine = if state.engine_fast.load(Ordering::SeqCst) {
        "fast".to_string()
    } else {
        "ai".to_string()
    };
    let has_text = !text.is_empty();
    *state.text.lock().map_err(|_| "无法暂存选区")? = text;
    if has_text && instant {
        crate::ai_service::translation::prewarm_connections(engine == "fast");
    }

    let expanded = instant || !error.is_empty();
    let (target_w, target_h) = if expanded {
        (CARD_WIDTH, CARD_DEFAULT_HEIGHT)
    } else {
        (PILL_WIDTH, PILL_HEIGHT)
    };

    if !pinned {
        let min_x = p.x as f64 + 8.0 * scale;
        let max_x = (p.x as f64 + s.width as f64 - (target_w + 8.0) * scale).max(min_x);
        let x = (cursor.x + 10.0 * scale).clamp(min_x, max_x);

        let min_y = p.y as f64 + 8.0 * scale;
        let below_y = cursor.y + 16.0 * scale;
        let bottom_limit = p.y as f64 + s.height as f64 - 8.0 * scale;
        let y = if below_y + target_h * scale > bottom_limit {
            (cursor.y - (target_h + 14.0) * scale).max(min_y)
        } else {
            below_y.max(min_y)
        };

        window
            .set_size(tauri::LogicalSize::new(target_w, target_h))
            .map_err(|_| "无法调整浮条尺寸")?;
        #[cfg(target_os = "macos")]
        apply_panel_corner_radius(&window, if expanded { 13.0 } else { PILL_HEIGHT / 2.0 });
        window
            .set_position(tauri::PhysicalPosition::new(x as i32, y as i32))
            .map_err(|_| "无法定位浮条")?;
    }

    let payload = SelectionBarResetPayload {
        pinned,
        instant,
        unwrap_pdf,
        engine,
        error,
    };
    if let Ok(mut latest) = state.latest_payload.lock() {
        *latest = Some(payload.clone());
    }
    window
        .emit("selection-bar-reset", &payload)
        .map_err(|_| "无法重置浮条")?;
    #[cfg(target_os = "macos")]
    {
        let panel = app
            .get_webview_panel(BAR)
            .map_err(|_| "无法读取浮条面板")?;
        panel.set_level(101);
        panel.order_front_regardless();
    }
    #[cfg(windows)]
    {
        // A failed shortcut may need a keyboard paste. Only an explicit click can focus it.
        window
            .set_focusable(!payload.error.is_empty())
            .map_err(|_| "无法设置划词窗口焦点")?;
        win::set_visible(&window, true)?;
    }
    Ok(())
}

#[cfg(test)]
mod apple_prepare_guard_tests {
    use super::*;

    #[test]
    fn apple_prepare_guard_tracks_only_selection_bar_and_resets_on_drop_or_unwind() {
        assert!(!is_apple_prepare_active());

        let main_guard = begin_apple_prepare("main");
        let popup_guard = begin_apple_prepare("translation");
        assert!(!is_apple_prepare_active());
        drop(main_guard);
        drop(popup_guard);

        {
            let g1 = begin_apple_prepare(BAR);
            assert!(is_apple_prepare_active());
            {
                let g2 = begin_apple_prepare(BAR);
                assert!(is_apple_prepare_active());
                drop(g2);
            }
            assert!(is_apple_prepare_active());
            drop(g1);
        }
        assert!(!is_apple_prepare_active());

        let panicked = std::panic::catch_unwind(|| {
            let _guard = begin_apple_prepare(BAR);
            assert!(is_apple_prepare_active());
            panic!("simulated prepare failure");
        });
        assert!(panicked.is_err());
        assert!(!is_apple_prepare_active());
    }
}
