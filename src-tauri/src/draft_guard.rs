// Only the editing state crosses IPC. Drafts never leave the editor or get written to disk.
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use tauri::{plugin::TauriPlugin, Listener, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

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
    fn fangcun_confirm_quit(saving: bool) -> bool;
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
            let discard = unsafe { fangcun_confirm_quit(decision == Decision::Saving) };
            STATE.prompting.store(false, Ordering::SeqCst);
            discard && STATE.status(None) != SAVING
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
                    if state.status(target.as_deref()) == SAVING {
                        return;
                    }
                    if !matches!(answer, MessageDialogResult::No)
                        && answer != MessageDialogResult::Custom(discard.into())
                    {
                        return;
                    }
                    if quit {
                        handle.exit(0);
                    } else if window.destroy().is_err() {
                        handle
                            .dialog()
                            .message("窗口关闭失败，内容仍在。请保存后重试。")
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
}
