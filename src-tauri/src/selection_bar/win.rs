mod pdf_copy;

use pdf_copy::Viewer;
use tauri::Manager;
use windows::Win32::{
    Foundation::{HWND, POINT},
    System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    },
    UI::{
        Accessibility::{
            CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTextPattern,
            IUIAutomationTreeWalker, IUIAutomationValuePattern, UIA_DocumentControlTypeId,
            UIA_TextPatternId, UIA_ValuePatternId,
        },
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE, VK_LBUTTON},
        WindowsAndMessaging::{
            GetAncestor, GetClassNameW, GetForegroundWindow, GetWindowThreadProcessId, IsIconic,
            IsWindowVisible, SetForegroundWindow, SetWindowPos, WindowFromPoint, GA_ROOT,
            HWND_TOPMOST, SWP_HIDEWINDOW, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
            SWP_SHOWWINDOW,
        },
    },
};

pub(super) fn mouse_down() -> bool {
    unsafe { GetAsyncKeyState(VK_LBUTTON.0.into()) < 0 }
}

pub(super) fn escape_down() -> bool {
    unsafe { GetAsyncKeyState(VK_ESCAPE.0.into()) < 0 }
}

// WebView2 may focus the bar as it processes a click. Only return focus if we still own it.
pub(super) fn restore_focus(window: &tauri::WebviewWindow) {
    let state = window.state::<super::SelectionBarState>();
    let Some((handle, original_pid)) = state.source.lock().ok().and_then(|source| *source) else {
        return;
    };
    let Ok(bar) = window.hwnd() else { return };
    let previous = HWND(handle as _);
    let mut pid = 0;
    unsafe {
        if GetForegroundWindow() == bar
            && GetWindowThreadProcessId(previous, Some(&mut pid)) != 0
            && pid == original_pid
            && IsWindowVisible(previous).as_bool()
            && !IsIconic(previous).as_bool()
        {
            let _ = SetForegroundWindow(previous);
        }
    }
}

pub(super) fn set_visible(window: &tauri::WebviewWindow, visible: bool) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|_| "无法定位划词浮窗")?;
    let state = window.state::<super::SelectionBarState>();
    if !visible {
        restore_focus(window);
    }
    let source = unsafe {
        let active = GetForegroundWindow();
        let mut pid = 0;
        (visible
            && GetWindowThreadProcessId(active, Some(&mut pid)) != 0
            && pid != std::process::id())
        .then_some((active.0 as isize, pid))
    };
    *state.source.lock().map_err(|_| "无法记录选区窗口")? = source;
    // Keep the non-activating panel above the source even when it is itself always on top.
    let (order, flags) = if visible {
        (Some(HWND_TOPMOST), SWP_SHOWWINDOW)
    } else {
        (None, SWP_HIDEWINDOW | SWP_NOZORDER)
    };
    unsafe {
        SetWindowPos(
            hwnd,
            order,
            0,
            0,
            0,
            0,
            flags | SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE,
        )
        .map_err(|_| "无法切换划词浮窗".into())
    }
}

const UNAVAILABLE: &str = "未读取到选中文字。请在支持取词的应用中选择文本，或复制后点击粘贴。";

// Keep UI Automation alive on the selection worker. Chromium builds its accessibility
// tree lazily and the first mouse-up alone may be too late to get the PDF selection.
pub(super) struct Reader {
    automation: Option<IUIAutomation>,
    initialized: bool,
}

impl Drop for Reader {
    fn drop(&mut self) {
        self.automation.take();
        if self.initialized {
            unsafe { CoUninitialize() };
        }
    }
}

fn window_class(window: HWND) -> String {
    let mut name = [0; 128];
    let len = unsafe { GetClassNameW(window, &mut name) };
    String::from_utf16_lossy(&name[..len as usize])
}

fn external_window() -> Option<HWND> {
    let foreground = unsafe { GetForegroundWindow() };
    let mut pid = 0;
    let thread = unsafe { GetWindowThreadProcessId(foreground, Some(&mut pid)) };
    (thread != 0 && pid != std::process::id()).then_some(foreground)
}

impl Reader {
    pub(super) fn new() -> Self {
        let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok();
        let automation = if initialized {
            unsafe { CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER) }.ok()
        } else {
            None
        };
        Self {
            automation,
            initialized,
        }
    }

    pub(super) fn prepare(&self, pos: tauri::PhysicalPosition<f64>) {
        let (Some(automation), Some(window)) = (&self.automation, external_window()) else {
            return;
        };
        if !window_class(window).starts_with("Chrome_WidgetWin_") {
            return;
        }
        let point = POINT {
            x: pos.x as i32,
            y: pos.y as i32,
        };
        unsafe {
            if GetAncestor(WindowFromPoint(point), GA_ROOT) == window {
                // Only enable the tree here. Never read text on mouse-down.
                let _ = automation.ElementFromPoint(point);
            }
        }
    }

    pub(super) fn selected_text(
        &self,
        app: &tauri::AppHandle,
        cursor: Option<tauri::PhysicalPosition<f64>>,
    ) -> Result<String, String> {
        let automation = self
            .automation
            .as_ref()
            .ok_or("无法启动 Windows 取词服务")?;
        let foreground = external_window().ok_or(UNAVAILABLE)?;
        let mut selected = read_range(automation, foreground, cursor);
        if window_class(foreground).starts_with("Chrome_WidgetWin_") {
            for delay in [70, 150, 260] {
                if !matches!(&selected, Err(msg) if msg == UNAVAILABLE) {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(delay));
                if external_window() != Some(foreground) || mouse_down() || escape_down() {
                    return Err(UNAVAILABLE.into());
                }
                selected = read_range(automation, foreground, cursor);
            }
        }
        let raw = match selected? {
            Selection::Text(text) => text,
            Selection::Pdf(viewer) => {
                let owner = app
                    .get_webview_window("main")
                    .and_then(|window| window.hwnd().ok())
                    .ok_or(UNAVAILABLE)?;
                pdf_copy::copy_selection(viewer, foreground, owner).ok_or(UNAVAILABLE)?
            }
        };
        if raw.chars().count() > 8_000 {
            return Err("选中文字超过 8000 字，请缩小选区后重试".into());
        }
        let text = raw.trim();
        if text.is_empty()
            || (cursor.is_some() && !crate::translation_window::is_meaningful_mouse_selection(text))
        {
            return Err(UNAVAILABLE.into());
        }
        Ok(text.to_owned())
    }
}

enum Selection {
    Text(String),
    Pdf(Viewer),
}

// Match the browser's own PDF extension, never a page title or a .pdf filename.
fn viewer_document(element: &IUIAutomationElement) -> bool {
    unsafe {
        element.CurrentControlType().ok() == Some(UIA_DocumentControlTypeId)
            && element.CurrentIsPassword().is_ok_and(|p| !p.as_bool())
            && element
                .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                .and_then(|value| value.CurrentValue())
                .is_ok_and(|url| {
                    url.to_string().starts_with(
                        "chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/edge_pdf/",
                    )
                })
    }
}

fn edge_pdf(
    walker: &IUIAutomationTreeWalker,
    element: &IUIAutomationElement,
    shortcut: bool,
) -> bool {
    unsafe {
        if element.CurrentControlType().ok() != Some(UIA_DocumentControlTypeId) {
            return false;
        }
        // After closing a card, keyboard focus may be on the viewer or the outer
        // document. Those nodes can expose a zero-length UIA selection.
        if shortcut
            && (viewer_document(element)
                || walker
                    .GetFirstChildElement(element)
                    .is_ok_and(|child| viewer_document(&child)))
        {
            return true;
        }
        let mut current = element.clone();
        for _ in 0..3 {
            let Ok(parent) = walker.GetParentElement(&current) else {
                break;
            };
            if parent.CurrentControlType().ok() != Some(UIA_DocumentControlTypeId) {
                break;
            }
            if viewer_document(&parent) {
                return true;
            }
            current = parent;
        }
    }
    false
}

fn read_range(
    automation: &IUIAutomation,
    foreground: HWND,
    cursor: Option<tauri::PhysicalPosition<f64>>,
) -> Result<Selection, String> {
    unsafe {
        let focus = automation.GetFocusedElement().map_err(|_| UNAVAILABLE)?;
        if focus
            .CurrentIsPassword()
            .map_err(|_| UNAVAILABLE)?
            .as_bool()
        {
            return Err("密码框不支持取词".into());
        }
        let sumatra = window_class(foreground) == "SUMATRA_PDF_FRAME";
        let mut element = if let Some(pos) = cursor {
            let point = POINT {
                x: pos.x as i32,
                y: pos.y as i32,
            };
            let hit = WindowFromPoint(point);
            if GetAncestor(hit, GA_ROOT) != foreground {
                return Err(UNAVAILABLE.into());
            }
            if sumatra && window_class(hit) != "SUMATRA_PDF_CANVAS" {
                return Err(UNAVAILABLE.into());
            }
            automation
                .ElementFromPoint(point)
                .map_err(|_| UNAVAILABLE)?
        } else {
            focus
        };
        let walker = automation.ControlViewWalker().map_err(|_| UNAVAILABLE)?;
        // A browser often exposes the hit as a text leaf and the selection on its document.
        for _ in 0..12 {
            if element
                .CurrentIsPassword()
                .map_err(|_| UNAVAILABLE)?
                .as_bool()
            {
                return Err("密码框不支持取词".into());
            }
            if sumatra {
                return Ok(Selection::Pdf(Viewer::Sumatra));
            }
            if cursor.is_none() && edge_pdf(&walker, &element, true) {
                return Ok(Selection::Pdf(Viewer::Edge));
            }
            if let Ok(pattern) =
                element.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId)
            {
                let ranges = pattern.GetSelection().map_err(|_| UNAVAILABLE)?;
                if ranges.Length().map_err(|_| UNAVAILABLE)? != 1 {
                    return Err(UNAVAILABLE.into());
                }
                // A UTF-8 scalar may occupy two UTF-16 units in a Windows text range.
                let raw = ranges
                    .GetElement(0)
                    .and_then(|r| r.GetText(16_001))
                    .map_err(|_| UNAVAILABLE)?;
                if GetForegroundWindow() != foreground || raw.is_empty() {
                    return Err(UNAVAILABLE.into());
                }
                if cursor.is_some() && edge_pdf(&walker, &element, false) {
                    return Ok(Selection::Pdf(Viewer::Edge));
                }
                return Ok(Selection::Text(raw.to_string()));
            }
            element = walker.GetParentElement(&element).map_err(|_| UNAVAILABLE)?;
        }
        Err(UNAVAILABLE.into())
    }
}
