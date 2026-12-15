use tauri::Manager;
use windows::Win32::{
    Foundation::{HWND, POINT},
    System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    },
    UI::{
        Accessibility::{
            CUIAutomation, IUIAutomation, IUIAutomationTextPattern, UIA_TextPatternId,
        },
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE, VK_LBUTTON},
        WindowsAndMessaging::{
            GetAncestor, GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
            SetForegroundWindow, SetWindowPos, WindowFromPoint, GA_ROOT, SWP_HIDEWINDOW,
            SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW,
        },
    },
};

pub(super) fn mouse_down() -> bool {
    unsafe { GetAsyncKeyState(VK_LBUTTON.0.into()) < 0 }
}

pub(super) fn escape_down() -> bool {
    unsafe { GetAsyncKeyState(VK_ESCAPE.0.into()) < 0 }
}

pub(super) fn set_visible(window: &tauri::WebviewWindow, visible: bool) -> Result<(), String> {
    let hwnd = window.hwnd().map_err(|_| "无法定位划词浮窗")?;
    let state = window.state::<super::SelectionBarState>();
    let mut source = state.source.lock().map_err(|_| "无法记录选区窗口")?;
    unsafe {
        let active = GetForegroundWindow();
        let mut pid = 0;
        if visible {
            if GetWindowThreadProcessId(active, Some(&mut pid)) != 0 && pid != std::process::id() {
                *source = Some((active.0 as isize, pid));
            }
        } else if let Some((handle, original_pid)) = source.take() {
            // WebView2 may activate the panel when a button is invoked. Never override an app switch.
            let previous = HWND(handle as _);
            if active == hwnd
                && GetWindowThreadProcessId(previous, Some(&mut pid)) != 0
                && pid == original_pid
                && IsWindowVisible(previous).as_bool()
                && !IsIconic(previous).as_bool()
            {
                let _ = SetForegroundWindow(previous);
            }
        }
        drop(source);
        // SW_HIDE can activate another window. Keep the foreground unchanged in both directions.
        let flags = SWP_NOACTIVATE
            | SWP_NOMOVE
            | SWP_NOSIZE
            | SWP_NOZORDER
            | if visible {
                SWP_SHOWWINDOW
            } else {
                SWP_HIDEWINDOW
            };
        SetWindowPos(hwnd, None, 0, 0, 0, 0, flags).map_err(|_| "无法切换划词浮窗".into())
    }
}

const UNAVAILABLE: &str = "未读取到选中文字。请在支持取词的应用中选择文本，或复制后点击粘贴。";

// Called exclusively on the selection worker. UI Automation must not block the WebView2 UI thread.
pub(super) fn selected_text(
    cursor: Option<tauri::PhysicalPosition<f64>>,
) -> Result<String, String> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED)
            .ok()
            .map_err(|_| "无法启动 Windows 取词服务")?;
        let result = read_range(cursor);
        CoUninitialize();
        result
    }
}

fn read_range(cursor: Option<tauri::PhysicalPosition<f64>>) -> Result<String, String> {
    // Keep all COM interfaces inside this scope, releasing them before CoUninitialize.
    unsafe {
        let foreground = GetForegroundWindow();
        let mut pid = 0;
        if GetWindowThreadProcessId(foreground, Some(&mut pid)) == 0 || pid == std::process::id() {
            return Err(UNAVAILABLE.into());
        }
        let automation: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)
                .map_err(|_| "无法启动 Windows 取词服务")?;
        let focus = automation.GetFocusedElement().map_err(|_| UNAVAILABLE)?;
        if focus
            .CurrentIsPassword()
            .map_err(|_| UNAVAILABLE)?
            .as_bool()
        {
            return Err("密码框不支持取词".into());
        }
        let mut element = if let Some(pos) = cursor {
            let point = POINT {
                x: pos.x as i32,
                y: pos.y as i32,
            };
            if GetAncestor(WindowFromPoint(point), GA_ROOT) != foreground {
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
                let text = raw.to_string();
                if text.chars().count() > 8_000 {
                    return Err("选中文字超过 8000 字，请缩小选区后重试".into());
                }
                let text = text.trim();
                if text.is_empty()
                    || (cursor.is_some()
                        && !crate::translation_window::is_meaningful_mouse_selection(text))
                {
                    return Err(UNAVAILABLE.into());
                }
                return Ok(text.to_owned());
            }
            element = walker.GetParentElement(&element).map_err(|_| UNAVAILABLE)?;
        }
        Err(UNAVAILABLE.into())
    }
}
