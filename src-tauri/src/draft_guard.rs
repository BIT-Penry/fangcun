// Only the editing state crosses IPC. Drafts never leave the editor or get written to disk.
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use tauri::{
    plugin::TauriPlugin, Listener, Manager, RunEvent, Runtime, WebviewWindow, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

#[derive(Default)]
struct Guard {
    main: AtomicU8,
    popup: AtomicU8,
    prompting: AtomicBool,
}

const CLEAN: u8 = 0;
const EDITING: u8 = 1;
const SAVING: u8 = 2;

// Closing a window affects only its own editor. Quitting affects both.
static STATE: Guard = Guard {
    main: AtomicU8::new(CLEAN),
    popup: AtomicU8::new(CLEAN),
    prompting: AtomicBool::new(false),
};

#[cfg(target_os = "macos")]
extern "C" {
    fn fangcun_install_quit_guard(check: extern "C" fn() -> bool) -> bool;
    fn fangcun_confirm_close(saving: bool, quit: bool) -> bool;
}

#[cfg(target_os = "macos")]
extern "C" fn may_quit() -> bool {
    let decision = STATE.request(None);
    match decision {
        Decision::Allow => true,
        Decision::Wait => false,
        Decision::Ask | Decision::Saving => {
            // AppKit invokes this on its main thread. Recheck after the modal
            // loop so a write started meanwhile cannot be interrupted.
            let discard = unsafe { fangcun_confirm_close(decision == Decision::Saving, true) };
            STATE.finish(None, discard)
        }
    }
}

impl Guard {
    fn sync(&self, label: &str, payload: &str) {
        let value = match payload {
            "true" => EDITING,
            "false" => CLEAN,
            "\"saving\"" => SAVING,
            _ => return,
        };
        match label {
            "main" => self.main.store(value, Ordering::SeqCst),
            "translation" => self.popup.store(value, Ordering::SeqCst),
            _ => {}
        }
    }

    fn status(&self, window: Option<&str>) -> u8 {
        match window {
            Some("main") => self.main.load(Ordering::SeqCst),
            Some("translation") => self.popup.load(Ordering::SeqCst),
            Some(_) => CLEAN,
            None => self
                .status(Some("main"))
                .max(self.status(Some("translation"))),
        }
    }

    fn request(&self, window: Option<&str>) -> Decision {
        let state = self.status(window);
        if state == CLEAN {
            Decision::Allow
        } else if self.prompting.swap(true, Ordering::SeqCst) {
            Decision::Wait
        } else if state == SAVING {
            Decision::Saving
        } else {
            Decision::Ask
        }
    }

    fn finish(&self, window: Option<&str>, discard: bool) -> bool {
        self.prompting.store(false, Ordering::SeqCst);
        discard && self.status(window) != SAVING
    }
}

#[derive(PartialEq, Debug)]
enum Decision {
    Allow,
    Wait,
    Ask,
    Saving,
}

#[cfg(all(target_os = "macos", not(feature = "mas-preflight")))]
pub fn ensure_ready_for_update() -> Result<(), String> {
    if STATE.status(None) != CLEAN {
        return Err("还有内容未保存。请检查主窗口和翻译浮窗后再安装更新。".into());
    }
    Ok(())
}

// Called on a blocking worker after CloseRequested is prevented. AppKit owns
// the modal loop on the main thread. Never block that thread waiting on IPC.
#[cfg(target_os = "macos")]
fn confirm_discard<R: Runtime>(window: &WebviewWindow<R>, quit: bool) -> Result<bool, ()> {
    let (tx, rx) = std::sync::mpsc::channel();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(unsafe { fangcun_confirm_close(false, quit) });
        })
        .map_err(|_| ())?;
    rx.recv().map_err(|_| ())
}

#[cfg(any(windows, test))]
const KEEP_EDITING: i32 = 1001;
#[cfg(any(windows, test))]
const DISCARD: i32 = 1008;

#[cfg(any(windows, test))]
fn windows_discard(button: i32) -> bool {
    button == DISCARD
}

#[cfg(windows)]
fn confirm_discard<R: Runtime>(window: &WebviewWindow<R>, quit: bool) -> Result<bool, ()> {
    use windows::{
        core::w,
        Win32::UI::Controls::{
            TaskDialogIndirect, TASKDIALOGCONFIG, TASKDIALOGCONFIG_0, TASKDIALOG_BUTTON,
            TDF_ALLOW_DIALOG_CANCELLATION, TDF_POSITION_RELATIVE_TO_WINDOW, TDF_SIZE_TO_CONTENT,
            TD_WARNING_ICON,
        },
    };
    // The dialog plugin maps Esc to the second custom OkCancel label. Native
    // IDs distinguish that dismissal (IDCANCEL) from an explicit discard.
    let buttons = [
        TASKDIALOG_BUTTON {
            nButtonID: KEEP_EDITING,
            pszButtonText: w!("继续编辑"),
        },
        TASKDIALOG_BUTTON {
            nButtonID: DISCARD,
            pszButtonText: if quit {
                w!("放弃并退出")
            } else {
                w!("放弃并关闭")
            },
        },
    ];
    let config = TASKDIALOGCONFIG {
        cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
        hwndParent: window.hwnd().map_err(|_| ())?,
        dwFlags: TDF_ALLOW_DIALOG_CANCELLATION
            | TDF_POSITION_RELATIVE_TO_WINDOW
            | TDF_SIZE_TO_CONTENT,
        pszWindowTitle: w!("保留正在编辑的内容？"),
        Anonymous1: TASKDIALOGCONFIG_0 {
            pszMainIcon: TD_WARNING_ICON,
        },
        pszContent: w!("仍有内容尚未保存。放弃后，本次更改将丢失。"),
        cButtons: buttons.len() as u32,
        pButtons: buttons.as_ptr(),
        nDefaultButton: KEEP_EDITING,
        ..Default::default()
    };
    let mut clicked = 0;
    // All pointers remain valid through this synchronous call.
    unsafe { TaskDialogIndirect(&config, Some(&mut clicked), None, None) }.map_err(|_| ())?;
    Ok(windows_discard(clicked))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn confirm_discard<R: Runtime>(window: &WebviewWindow<R>, quit: bool) -> Result<bool, ()> {
    use tauri_plugin_dialog::MessageDialogResult;
    let discard = if quit {
        "放弃并退出"
    } else {
        "放弃并关闭"
    };
    let answer = window
        .app_handle()
        .dialog()
        .message("仍有内容尚未保存。放弃后，本次更改将丢失。")
        .parent(window)
        .title("保留正在编辑的内容？")
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            "继续编辑".into(),
            discard.into(),
            "取消".into(),
        ))
        .blocking_show_with_result();
    Ok(matches!(answer, MessageDialogResult::No)
        || answer == MessageDialogResult::Custom(discard.into()))
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    let state = &STATE;
    tauri::plugin::Builder::new("draft-guard")
        .setup(move |app, _| {
            #[cfg(target_os = "macos")]
            if !unsafe { fangcun_install_quit_guard(may_quit) } {
                return Err("无法注册方寸退出保护".into());
            }
            app.listen("fangcun:draft-active", move |event| {
                state.sync("main", event.payload());
            });
            app.listen("fangcun:translation-draft-active", move |event| {
                state.sync("translation", event.payload());
            });
            Ok(())
        })
        .on_event(move |app, event| {
            let (decision, target) = match event {
                RunEvent::WindowEvent {
                    label,
                    event: WindowEvent::CloseRequested { api, .. },
                    ..
                } if label == "main" || label == "translation" => {
                    let decision = state.request(Some(label));
                    if decision != Decision::Allow {
                        api.prevent_close();
                    }
                    (decision, Some(label.clone()))
                }
                RunEvent::WindowEvent {
                    label,
                    event: WindowEvent::Destroyed,
                    ..
                } => {
                    state.sync(label, "false");
                    return;
                }
                RunEvent::ExitRequested {
                    code: None, api, ..
                } => {
                    let decision = state.request(None);
                    if decision != Decision::Allow {
                        api.prevent_exit();
                    }
                    (decision, None)
                }
                _ => return,
            };
            if !matches!(decision, Decision::Ask | Decision::Saving) {
                return;
            }
            let quit = target.is_none();
            let parent = target.as_deref().unwrap_or_else(|| {
                if state.status(Some("translation")) > state.status(Some("main")) {
                    "translation"
                } else {
                    "main"
                }
            });
            let Some(window) = app.get_webview_window(parent) else {
                state.prompting.store(false, Ordering::SeqCst);
                return;
            };
            if decision == Decision::Saving {
                app.dialog()
                    .message("请先在编辑器里确认保存结果，再关闭方寸。")
                    .title("正在保存内容")
                    .parent(&window)
                    .buttons(MessageDialogButtons::OkCustom("返回编辑器".into()))
                    .show(move |_| state.prompting.store(false, Ordering::SeqCst));
                return;
            }
            let handle = app.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let answer = confirm_discard(&window, quit);
                if state.finish(target.as_deref(), answer == Ok(true)) {
                    if quit {
                        handle.exit(0);
                    } else if window.destroy().is_err() {
                        handle
                            .dialog()
                            .message("窗口关闭失败，内容仍在。请保存后重试。")
                            .show(|_| {});
                    }
                } else if answer.is_err() {
                    handle
                        .dialog()
                        .message("无法确认是否放弃更改，已取消关闭。请先保存内容。")
                        .show(|_| {});
                }
            });
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_opens_a_second_dialog_or_proceeds_on_cancel() {
        let guard = Guard::default();
        assert_eq!(guard.request(None), Decision::Allow);
        guard.sync("main", "true");
        assert_eq!(guard.request(None), Decision::Ask);
        assert_eq!(guard.request(None), Decision::Wait);
        guard.prompting.store(false, Ordering::SeqCst);
        assert_eq!(guard.request(None), Decision::Ask);
        guard.prompting.store(false, Ordering::SeqCst);
        guard.sync("main", "\"saving\"");
        assert_eq!(guard.request(None), Decision::Saving);
        assert_eq!(guard.request(None), Decision::Wait);
        guard.sync("main", "false");
        assert_eq!(guard.request(None), Decision::Allow);
    }

    #[test]
    fn closing_one_window_does_not_clear_the_other_or_interrupt_a_save() {
        let guard = Guard::default();
        guard.sync("translation", "true");
        guard.sync("main", "false");
        assert_eq!(guard.request(Some("main")), Decision::Allow);
        assert_eq!(guard.request(None), Decision::Ask);
        guard.prompting.store(false, Ordering::SeqCst);
        guard.sync("main", "true");
        guard.sync("translation", "\"saving\"");
        assert_eq!(guard.status(Some("main")), EDITING);
        assert_eq!(guard.request(None), Decision::Saving);
        guard.prompting.store(false, Ordering::SeqCst);
        guard.sync("translation", "false");
        assert_eq!(guard.request(Some("translation")), Decision::Allow);
        assert_eq!(guard.request(None), Decision::Ask);
    }

    #[test]
    fn windows_discard_requires_the_explicit_destructive_command() {
        for button in [0, 1, 2, 6, 7, 8, 1000, KEEP_EDITING, 1004, -1] {
            assert!(!windows_discard(button));
        }
        assert!(windows_discard(DISCARD));
    }

    #[test]
    fn dismissal_preserves_both_drafts_and_saving_wins_over_discard() {
        let guard = Guard::default();
        guard.sync("main", "true");
        guard.sync("translation", "true");
        assert_eq!(guard.request(None), Decision::Ask);
        assert!(!guard.finish(None, false));
        assert_eq!(guard.status(Some("main")), EDITING);
        assert_eq!(guard.status(Some("translation")), EDITING);
        assert_eq!(guard.request(None), Decision::Ask);
        guard.sync("translation", "\"saving\"");
        assert!(!guard.finish(None, true));
        assert_eq!(guard.request(Some("main")), Decision::Ask);
        assert!(guard.finish(Some("main"), true));
        assert_eq!(guard.status(Some("translation")), SAVING);
    }
}
