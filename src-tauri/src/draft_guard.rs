// Only the editing state crosses IPC. Drafts never leave the editor or get written to disk.
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use tauri::{plugin::TauriPlugin, Listener, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

#[derive(Default)]
struct Guard {
    editing: AtomicU8,
    prompting: AtomicBool,
}

const CLEAN: u8 = 0;
const EDITING: u8 = 1;
const SAVING: u8 = 2;

// AppKit and Tauri both consult the one main editor in this process.
static STATE: Guard = Guard {
    editing: AtomicU8::new(CLEAN),
    prompting: AtomicBool::new(false),
};

#[cfg(target_os = "macos")]
extern "C" {
    fn fangcun_install_quit_guard(check: extern "C" fn() -> bool) -> bool;
    fn fangcun_confirm_quit(saving: bool) -> bool;
}

#[cfg(target_os = "macos")]
extern "C" fn may_quit() -> bool {
    let decision = STATE.request();
    match decision {
        Decision::Allow => true,
        Decision::Wait => false,
        Decision::Ask | Decision::Saving => {
            // AppKit invokes this on its main thread. Recheck after the modal
            // loop so a write started meanwhile cannot be interrupted.
            let discard = unsafe { fangcun_confirm_quit(decision == Decision::Saving) };
            STATE.prompting.store(false, Ordering::SeqCst);
            discard && STATE.editing.load(Ordering::SeqCst) != SAVING
        }
    }
}

impl Guard {
    fn sync(&self, payload: &str) {
        let value = match payload {
            "true" => EDITING,
            "false" => CLEAN,
            "\"saving\"" => SAVING,
            _ => return,
        };
        self.editing.store(value, Ordering::SeqCst);
    }

    fn request(&self) -> Decision {
        let state = self.editing.load(Ordering::SeqCst);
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
}

#[derive(PartialEq, Debug)]
enum Decision {
    Allow,
    Wait,
    Ask,
    Saving,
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
                state.sync(event.payload());
            });
            Ok(())
        })
        .on_event(move |app, event| {
            let (decision, quit) = match event {
                RunEvent::WindowEvent {
                    label,
                    event: WindowEvent::CloseRequested { api, .. },
                    ..
                } if label == "main" => {
                    let decision = state.request();
                    if decision != Decision::Allow {
                        api.prevent_close();
                    }
                    (decision, false)
                }
                RunEvent::ExitRequested {
                    code: None, api, ..
                } => {
                    let decision = state.request();
                    if decision != Decision::Allow {
                        api.prevent_exit();
                    }
                    (decision, true)
                }
                _ => return,
            };
            if !matches!(decision, Decision::Ask | Decision::Saving) {
                return;
            }
            let Some(window) = app.get_webview_window("main") else {
                state.prompting.store(false, Ordering::SeqCst);
                state.editing.store(CLEAN, Ordering::SeqCst);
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
            let discard = if quit {
                "放弃并退出"
            } else {
                "放弃并关闭"
            };
            app.dialog()
                .message("仍有内容尚未保存。放弃后，本次更改将丢失。")
                .parent(&window)
                .title("保留正在编辑的内容？")
                .buttons(MessageDialogButtons::YesNoCancelCustom(
                    "继续编辑".into(),
                    discard.into(),
                    "取消".into(),
                ))
                .show_with_result(move |answer| {
                    state.prompting.store(false, Ordering::SeqCst);
                    if state.editing.load(Ordering::SeqCst) == SAVING {
                        return;
                    }
                    if !matches!(answer, MessageDialogResult::No)
                        && answer != MessageDialogResult::Custom(discard.into())
                    {
                        return;
                    }
                    if quit {
                        handle.exit(0);
                    } else if window.destroy().is_ok() {
                        state.editing.store(CLEAN, Ordering::SeqCst);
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
        assert_eq!(guard.request(), Decision::Allow);
        guard.sync("true");
        assert_eq!(guard.request(), Decision::Ask);
        assert_eq!(guard.request(), Decision::Wait);
        guard.prompting.store(false, Ordering::SeqCst);
        assert_eq!(guard.request(), Decision::Ask);
        guard.prompting.store(false, Ordering::SeqCst);
        guard.sync("\"saving\"");
        assert_eq!(guard.request(), Decision::Saving);
        assert_eq!(guard.request(), Decision::Wait);
        guard.sync("false");
        assert_eq!(guard.request(), Decision::Allow);
    }
}
