//! A narrow fallback for PDF viewers that omit text from their accessibility tree.
use super::{escape_down, external_window, mouse_down, window_class};
use std::{mem::size_of, thread::sleep, time::Duration};
use windows::{
    core::PWSTR,
    Win32::{
        Foundation::{CloseHandle, GlobalFree, HANDLE, HGLOBAL, HWND},
        System::{
            DataExchange::{
                CloseClipboard, CountClipboardFormats, EmptyClipboard, EnumClipboardFormats,
                GetClipboardData, GetClipboardFormatNameW, GetClipboardOwner,
                GetClipboardSequenceNumber, OpenClipboard, SetClipboardData,
            },
            Memory::{GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE},
            Ole::{
                OleDuplicateData, CF_LOCALE, CF_OEMTEXT, CF_TEXT, CF_UNICODETEXT, CLIPBOARD_FORMAT,
            },
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
        },
        UI::{
            Input::KeyboardAndMouse::{
                GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT,
                KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_C, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN,
                VK_SHIFT, VK_T,
            },
            WindowsAndMessaging::{
                GetGUIThreadInfo, GetWindowTextW, GetWindowThreadProcessId, GUITHREADINFO,
            },
        },
    },
};

#[derive(Clone, Copy, PartialEq)]
pub(super) enum Viewer {
    Edge,
    Sumatra,
}

fn pid(window: HWND) -> u32 {
    let mut id = 0;
    unsafe { GetWindowThreadProcessId(window, Some(&mut id)) };
    id
}

fn executable(id: u32) -> Option<String> {
    let mut path = [0; 1024];
    let mut len = path.len() as u32;
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id).ok()?;
        let result = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(path.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(process);
        result.ok()?;
    }
    let path = String::from_utf16_lossy(&path[..len as usize]);
    Some(path.rsplit('\\').next()?.to_ascii_lowercase())
}

fn sumatra_pdf(window: HWND) -> bool {
    let mut title = [0; 1024];
    let n = unsafe { GetWindowTextW(window, &mut title) };
    let title = String::from_utf16_lossy(&title[..n as usize]).to_ascii_lowercase();
    title.ends_with(".pdf") || title.contains(".pdf - ")
}

fn focused_window() -> Option<HWND> {
    let mut info = GUITHREADINFO {
        cbSize: size_of::<GUITHREADINFO>() as u32,
        ..Default::default()
    };
    unsafe { GetGUIThreadInfo(0, &mut info) }.ok()?;
    (!info.hwndFocus.is_invalid()).then_some(info.hwndFocus)
}

struct Clipboard;

impl Clipboard {
    fn open(owner: HWND) -> Option<Self> {
        unsafe { OpenClipboard(Some(owner)) }.ok()?;
        Some(Self)
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

// Only byte-backed formats we can restore. Leave files, bitmaps, private formats
// and oversized data untouched, even if they also offer plain text.
struct SavedFormat {
    format: u32,
    handle: HANDLE,
}

impl Drop for SavedFormat {
    fn drop(&mut self) {
        unsafe {
            let _ = GlobalFree(Some(HGLOBAL(self.handle.0)));
        }
    }
}

fn snapshot(owner: HWND) -> Option<(u32, Vec<SavedFormat>)> {
    let _lock = (0..6).find_map(|attempt| {
        if attempt != 0 {
            sleep(Duration::from_millis(10));
        }
        Clipboard::open(owner)
    })?;
    let mut saved = Vec::new();
    let mut budget = 16 * 1024 * 1024usize;
    let mut format = 0;
    unsafe {
        for _ in 0..CountClipboardFormats() {
            format = EnumClipboardFormats(format);
            let kind = CLIPBOARD_FORMAT(format.try_into().ok()?);
            if !matches!(kind, CF_UNICODETEXT | CF_TEXT | CF_OEMTEXT | CF_LOCALE) {
                let mut name = [0; 64];
                let n = GetClipboardFormatNameW(format, &mut name);
                match String::from_utf16_lossy(&name[..n as usize]).as_str() {
                    // OLE bookkeeping belongs to the old owner, never replay its pointers.
                    "DataObject" | "Ole Private Data" => continue,
                    "HTML Format" | "Rich Text Format" | "CSV" | "text/html" => {}
                    _ => return None,
                }
            }
            let data = GetClipboardData(format).ok()?;
            let size = GlobalSize(HGLOBAL(data.0));
            if size == 0 {
                return None;
            }
            budget = budget.checked_sub(size)?;
            let copy = OleDuplicateData(data, kind, GMEM_MOVEABLE);
            if copy.is_invalid() {
                return None;
            }
            saved.push(SavedFormat {
                format,
                handle: copy,
            });
        }
        if EnumClipboardFormats(format) != 0 || (format != 0 && saved.is_empty()) {
            return None;
        }
        Some((GetClipboardSequenceNumber(), saved))
    }
}

fn restore(_lock: &Clipboard, saved: Vec<SavedFormat>) -> bool {
    unsafe {
        if EmptyClipboard().is_err() {
            return false;
        }
        let mut restored = true;
        for item in saved {
            if SetClipboardData(item.format, Some(item.handle)).is_ok() {
                std::mem::forget(item); // ownership transferred to Windows
            } else {
                restored = false;
            }
        }
        restored
    }
}

fn unicode_text(_lock: &Clipboard) -> Option<String> {
    unsafe {
        let handle = HGLOBAL(GetClipboardData(CF_UNICODETEXT.0.into()).ok()?.0);
        let len = (GlobalSize(handle) / 2).min(16_001);
        let data = GlobalLock(handle).cast::<u16>();
        if data.is_null() {
            return None;
        }
        let units = std::slice::from_raw_parts(data, len);
        let text = units
            .iter()
            .position(|&v| v == 0)
            .and_then(|end| String::from_utf16(&units[..end]).ok());
        let _ = GlobalUnlock(handle);
        text
    }
}

fn key(vk: VIRTUAL_KEY, up: bool) -> INPUT {
    INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                dwFlags: if up {
                    KEYEVENTF_KEYUP
                } else {
                    Default::default()
                },
                ..Default::default()
            },
        },
    }
}

pub(super) fn copy_selection(
    viewer: Viewer,
    source: HWND,
    owner: HWND,
    shortcut: bool,
) -> Result<String, &'static str> {
    const INTERRUPTED: &str = "取词期间焦点或操作发生变化，请重新选中 PDF 文字。";
    const CHANGED: &str = "剪贴板已被其他操作更新，已停止取词。";
    const NOT_COPIED: &str = "PDF 阅读器未复制出文字，请重新选择或手动粘贴。";
    let process = pid(source);
    let focus = focused_window().ok_or(INTERRUPTED)?;
    let exe = executable(process).ok_or(super::UNAVAILABLE)?;
    match viewer {
        Viewer::Edge if exe == "msedge.exe" => {}
        Viewer::Sumatra
            if (exe == "sumatrapdf.exe" || exe.starts_with("sumatrapdf-"))
                && sumatra_pdf(source)
                && matches!(
                    window_class(focus).as_str(),
                    "SUMATRA_PDF_FRAME" | "SUMATRA_PDF_CANVAS"
                ) => {}
        _ => return Err(super::UNAVAILABLE),
    }
    let still_focused = || {
        external_window() == Some(source)
            && focused_window() == Some(focus)
            && pid(source) == process
    };
    let modifiers_down = || {
        [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN, VK_C, VK_T]
            .iter()
            .any(|k| (unsafe { GetAsyncKeyState(k.0.into()) }) < 0)
    };
    // Ctrl+Alt+T is delivered on key-down. Never release the user's own keys.
    if shortcut {
        for _ in 0..90 {
            if !modifiers_down() {
                break;
            }
            if !still_focused() || mouse_down() || escape_down() {
                return Err(INTERRUPTED);
            }
            sleep(Duration::from_millis(10));
        }
        // Let the reader process key-up before it receives the separate copy gesture.
        sleep(Duration::from_millis(90));
    }
    if !still_focused() || mouse_down() || escape_down() {
        return Err(INTERRUPTED);
    }
    if modifiers_down() {
        return Err("请先松开快捷键，再尝试取词。");
    }
    let (before, saved) = snapshot(owner)
        .ok_or("剪贴板正忙或含有无法安全还原的内容。可复制文字后在下方按 Ctrl+V。")?;
    let keys = [
        key(VK_CONTROL, false),
        key(VK_C, false),
        key(VK_C, true),
        key(VK_CONTROL, true),
    ];
    unsafe {
        if !still_focused() || modifiers_down() || mouse_down() || escape_down() {
            return Err(INTERRUPTED);
        }
        if GetClipboardSequenceNumber() != before {
            return Err(CHANGED);
        }
        if SendInput(&keys, size_of::<INPUT>() as i32) != keys.len() as u32 {
            return Err("未能在 PDF 阅读器中执行复制，请手动粘贴。");
        }

        for _ in 0..50 {
            sleep(Duration::from_millis(10));
            if GetClipboardSequenceNumber() == before {
                continue;
            }
            let Some(lock) = Clipboard::open(owner) else {
                continue;
            };
            // SumatraPDF 3.6.1 opens the clipboard with NULL. Edge uses its own window.
            let writer = GetClipboardOwner().ok().map(pid);
            if !can_restore(viewer, process, writer, still_focused()) {
                return Err(CHANGED);
            }
            let selection = unicode_text(&lock);
            // Keep the clipboard locked between ownership check and restoration.
            let restored = restore(&lock, saved);
            drop(lock);
            if !restored {
                return Err("未能完整还原剪贴板，请检查剪贴板内容。");
            }
            if !still_focused() || mouse_down() || escape_down() {
                return Err(INTERRUPTED);
            }
            return selection.ok_or(NOT_COPIED);
        }
    }
    Err(NOT_COPIED)
}

fn can_restore(viewer: Viewer, source: u32, writer: Option<u32>, focused: bool) -> bool {
    match writer {
        Some(id) => id == source,
        None => viewer == Viewer::Sumatra && focused,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_overwrites_a_different_apps_copy() {
        for viewer in [Viewer::Edge, Viewer::Sumatra] {
            assert!(!can_restore(viewer, 10, Some(11), true));
            assert!(!can_restore(viewer, 10, Some(11), false));
            assert!(!can_restore(viewer, 10, None, false));
            assert!(can_restore(viewer, 10, Some(10), true));
        }
        assert!(!can_restore(Viewer::Edge, 10, None, true));
        assert!(can_restore(Viewer::Sumatra, 10, None, true));
    }
}
