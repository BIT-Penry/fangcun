use serde::Serialize;
use tauri::WebviewWindow;

pub const DOWNLOAD_REQUIRED_ERROR: &str =
    "系统离线语言包尚未下载，请先下载「英语 / 简体中文」系统语言包，或切换至 AI 精译";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AvailabilityStatus {
    Installed,
    Supported,
    Unsupported,
}

impl AvailabilityStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Installed => "installed",
            Self::Supported => "supported",
            Self::Unsupported => "unsupported",
        }
    }

    #[cfg(any(target_os = "macos", test))]
    fn from_wire(raw: &str) -> Self {
        match raw.trim() {
            "installed" => Self::Installed,
            "supported" => Self::Supported,
            _ => Self::Unsupported,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AppleTranslationStatus {
    pub available: bool,
    pub status: String,
    pub engine_label: String,
}

pub fn language_pair_for_target(target: &str) -> Result<(&'static str, &'static str), String> {
    match target {
        "zh" => Ok(("en", "zh-Hans")),
        "en" => Ok(("zh-Hans", "en")),
        _ => Err("不支持的目标语言".into()),
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::*;
    use std::{
        ffi::{c_char, c_void, CStr, CString},
        sync::{
            atomic::{AtomicBool, Ordering},
            Arc, Mutex,
        },
        time::Duration,
    };
    use tokio::sync::oneshot;

    type StatusCallback = extern "C" fn(*mut c_void, *const c_char);
    type ResultCallback = extern "C" fn(*mut c_void, bool, *const c_char);

    extern "C" {
        fn fangcun_apple_translation_runtime_available() -> bool;
        fn fangcun_apple_translation_status(
            source_utf8: *const c_char,
            target_utf8: *const c_char,
            ctx: *mut c_void,
            cb: StatusCallback,
        );
        fn fangcun_apple_translate(
            ns_window_ptr: *mut c_void,
            text_utf8: *const c_char,
            source_utf8: *const c_char,
            target_utf8: *const c_char,
            ctx: *mut c_void,
            cb: ResultCallback,
        ) -> *mut c_void;
        fn fangcun_apple_translation_prepare(
            ns_window_ptr: *mut c_void,
            source_utf8: *const c_char,
            target_utf8: *const c_char,
            ctx: *mut c_void,
            cb: ResultCallback,
        ) -> *mut c_void;
        fn fangcun_apple_translation_cancel_and_release(handle: *mut c_void) -> bool;
    }

    extern "C" fn status_trampoline(ctx: *mut c_void, status_ptr: *const c_char) {
        if ctx.is_null() {
            return;
        }
        let payload = if status_ptr.is_null() {
            String::new()
        } else {
            unsafe { CStr::from_ptr(status_ptr) }
                .to_string_lossy()
                .into_owned()
        };
        let tx = unsafe { Box::from_raw(ctx as *mut oneshot::Sender<String>) };
        let _ = tx.send(payload);
    }

    extern "C" fn result_trampoline(ctx: *mut c_void, ok: bool, msg_ptr: *const c_char) {
        if ctx.is_null() {
            return;
        }
        let payload = if msg_ptr.is_null() {
            String::new()
        } else {
            unsafe { CStr::from_ptr(msg_ptr) }
                .to_string_lossy()
                .into_owned()
        };
        let tx = unsafe { Box::from_raw(ctx as *mut oneshot::Sender<Result<String, String>>) };
        let value = if ok { Ok(payload) } else { Err(payload) };
        let _ = tx.send(value);
    }

    struct ActiveOp {
        handle: *mut c_void,
        ctx: *mut c_void,
    }

    // The Swift bridge protects cancellation & callback invocation under NSLock.
    unsafe impl Send for ActiveOp {}

    impl ActiveOp {
        fn cancel_now(self) {
            if self.handle.is_null() {
                return;
            }
            let cancelled_before_callback =
                unsafe { fangcun_apple_translation_cancel_and_release(self.handle) };
            if cancelled_before_callback && !self.ctx.is_null() {
                unsafe {
                    drop(Box::from_raw(
                        self.ctx as *mut oneshot::Sender<Result<String, String>>,
                    ));
                }
            }
        }
    }

    struct OpGuard {
        cancelled: Arc<AtomicBool>,
        slot: Arc<Mutex<Option<ActiveOp>>>,
    }

    impl Drop for OpGuard {
        fn drop(&mut self) {
            self.cancelled.store(true, Ordering::SeqCst);
            if let Ok(mut guard) = self.slot.lock() {
                if let Some(op) = guard.take() {
                    op.cancel_now();
                }
            }
        }
    }

    pub fn runtime_available() -> bool {
        unsafe { fangcun_apple_translation_runtime_available() }
    }

    pub async fn status_for_pair(source: &str, target: &str) -> AvailabilityStatus {
        if !runtime_available() {
            return AvailabilityStatus::Unsupported;
        }
        let Ok(c_source) = CString::new(source) else {
            return AvailabilityStatus::Unsupported;
        };
        let Ok(c_target) = CString::new(target) else {
            return AvailabilityStatus::Unsupported;
        };
        let (tx, rx) = oneshot::channel::<String>();
        let ctx = Box::into_raw(Box::new(tx)) as *mut c_void;
        unsafe {
            fangcun_apple_translation_status(
                c_source.as_ptr(),
                c_target.as_ptr(),
                ctx,
                status_trampoline,
            );
        }
        match tokio::time::timeout(Duration::from_secs(5), rx).await {
            Ok(Ok(raw)) => AvailabilityStatus::from_wire(&raw),
            _ => AvailabilityStatus::Unsupported,
        }
    }

    async fn run_window_op(
        window: &WebviewWindow,
        timeout: Duration,
        start_fn: impl FnOnce(*mut c_void, *mut c_void, ResultCallback) -> *mut c_void + Send + 'static,
    ) -> Result<String, String> {
        if !runtime_available() {
            return Err("当前系统不支持苹果离线翻译，需要 macOS 15 或更高版本".into());
        }
        let (tx, rx) = oneshot::channel::<Result<String, String>>();
        let cancelled = Arc::new(AtomicBool::new(false));
        let slot: Arc<Mutex<Option<ActiveOp>>> = Arc::new(Mutex::new(None));
        let _guard = OpGuard {
            cancelled: Arc::clone(&cancelled),
            slot: Arc::clone(&slot),
        };

        let win_handle = window.clone();
        let cancelled_for_main = Arc::clone(&cancelled);
        let slot_for_main = Arc::clone(&slot);
        let mut tx_opt = Some(tx);

        window
            .run_on_main_thread(move || {
                if cancelled_for_main.load(Ordering::SeqCst) {
                    return;
                }
                let Some(tx) = tx_opt.take() else {
                    return;
                };
                let ns_window_ptr = win_handle
                    .ns_window()
                    .ok()
                    .map(|p| p as *mut c_void)
                    .unwrap_or(std::ptr::null_mut());
                let ctx = Box::into_raw(Box::new(tx)) as *mut c_void;
                let handle = start_fn(ns_window_ptr, ctx, result_trampoline);
                if handle.is_null() {
                    // Synchronous completion already invoked result_trampoline and freed ctx.
                    return;
                }
                let op = ActiveOp { handle, ctx };
                let mut guard = match slot_for_main.lock() {
                    Ok(g) => g,
                    Err(poisoned) => poisoned.into_inner(),
                };
                if cancelled_for_main.load(Ordering::SeqCst) {
                    drop(guard);
                    op.cancel_now();
                } else {
                    *guard = Some(op);
                }
            })
            .map_err(|_| "无法在主线程启动系统离线翻译".to_string())?;

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(res)) => res,
            Ok(Err(_)) => Err("系统离线翻译已取消".into()),
            Err(_) => Err("系统离线翻译超时，请重试或切换至 AI 精译".into()),
        }
    }

    pub async fn translate_on_window(
        window: &WebviewWindow,
        text: &str,
        target: &str,
    ) -> Result<String, String> {
        let (source_lang, target_lang) = language_pair_for_target(target)?;
        let c_text = CString::new(text).map_err(|_| "待翻译文本包含无效空字符")?;
        let c_source = CString::new(source_lang).map_err(|_| "无效源语言")?;
        let c_target = CString::new(target_lang).map_err(|_| "无效目标语言")?;
        run_window_op(window, Duration::from_secs(30), move |ns_win, ctx, cb| unsafe {
            fangcun_apple_translate(
                ns_win,
                c_text.as_ptr(),
                c_source.as_ptr(),
                c_target.as_ptr(),
                ctx,
                cb,
            )
        })
        .await
    }

    pub async fn prepare_on_window(window: &WebviewWindow, target: &str) -> Result<String, String> {
        let (source_lang, target_lang) = language_pair_for_target(target)?;
        let c_source = CString::new(source_lang).map_err(|_| "无效源语言")?;
        let c_target = CString::new(target_lang).map_err(|_| "无效目标语言")?;
        run_window_op(
            window,
            Duration::from_secs(300),
            move |ns_win, ctx, cb| unsafe {
                fangcun_apple_translation_prepare(
                    ns_win,
                    c_source.as_ptr(),
                    c_target.as_ptr(),
                    ctx,
                    cb,
                )
            },
        )
        .await
    }
}

#[cfg(not(target_os = "macos"))]
mod imp {
    use super::*;

    pub fn runtime_available() -> bool {
        false
    }

    pub async fn status_for_pair(_source: &str, _target: &str) -> AvailabilityStatus {
        AvailabilityStatus::Unsupported
    }

    pub async fn translate_on_window(
        _window: &WebviewWindow,
        _text: &str,
        _target: &str,
    ) -> Result<String, String> {
        Err("当前系统不支持苹果离线翻译".into())
    }

    pub async fn prepare_on_window(
        _window: &WebviewWindow,
        _target: &str,
    ) -> Result<String, String> {
        Err("当前系统不支持苹果离线翻译".into())
    }
}

pub fn runtime_available() -> bool {
    imp::runtime_available()
}

pub async fn pair_status(target: &str) -> Result<AvailabilityStatus, String> {
    let (source_lang, target_lang) = language_pair_for_target(target)?;
    Ok(imp::status_for_pair(source_lang, target_lang).await)
}

#[cfg(not(feature = "mas-preflight"))]
pub async fn is_any_offline_pack_installed() -> bool {
    if !runtime_available() {
        return false;
    }
    imp::status_for_pair("en", "zh-Hans").await == AvailabilityStatus::Installed
        || imp::status_for_pair("zh-Hans", "en").await == AvailabilityStatus::Installed
}

pub async fn translate_on_window(
    window: &WebviewWindow,
    text: &str,
    target: &str,
) -> Result<String, String> {
    imp::translate_on_window(window, text, target).await
}

#[tauri::command]
pub async fn apple_translation_status(target: String) -> Result<AppleTranslationStatus, String> {
    let status = pair_status(&target).await?;
    let available = runtime_available() && status != AvailabilityStatus::Unsupported;
    let engine_label = if available {
        "系统离线"
    } else {
        "极速翻译"
    };
    Ok(AppleTranslationStatus {
        available,
        status: status.as_str().to_string(),
        engine_label: engine_label.to_string(),
    })
}

#[tauri::command]
pub async fn prepare_apple_translation(
    window: WebviewWindow,
    target: String,
) -> Result<String, String> {
    let _prepare_guard = crate::selection_bar::begin_apple_prepare(window.label());
    imp::prepare_on_window(&window, &target).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_target_languages_and_wire_status() {
        assert_eq!(language_pair_for_target("zh").unwrap(), ("en", "zh-Hans"));
        assert_eq!(language_pair_for_target("en").unwrap(), ("zh-Hans", "en"));
        assert!(language_pair_for_target("fr").is_err());

        assert_eq!(
            AvailabilityStatus::from_wire("installed"),
            AvailabilityStatus::Installed
        );
        assert_eq!(
            AvailabilityStatus::from_wire("supported"),
            AvailabilityStatus::Supported
        );
        assert_eq!(
            AvailabilityStatus::from_wire("unsupported"),
            AvailabilityStatus::Unsupported
        );
        assert_eq!(
            AvailabilityStatus::from_wire("error:bad"),
            AvailabilityStatus::Unsupported
        );
    }

    #[tokio::test]
    async fn reports_runtime_availability_and_status_cleanly() {
        let result = apple_translation_status("zh".to_string()).await.unwrap();
        assert!(matches!(
            result.status.as_str(),
            "installed" | "supported" | "unsupported"
        ));
        if result.available {
            assert_eq!(result.engine_label, "系统离线");
            assert_ne!(result.status, "unsupported");
        } else {
            assert_eq!(result.engine_label, "极速翻译");
            assert_eq!(result.status, "unsupported");
        }
    }
}
