// Only a boolean crosses IPC. Drafts never leave the editor or get written to disk.
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{plugin::TauriPlugin, Listener, Manager, RunEvent, Runtime, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogResult};

#[derive(Default)]
struct Guard {
    dirty: AtomicBool,
    prompting: AtomicBool,
}

impl Guard {
    fn request(&self) -> Decision {
        if !self.dirty.load(Ordering::SeqCst) {
            Decision::Allow
        } else if self.prompting.swap(true, Ordering::SeqCst) {
            Decision::Wait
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
}

pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    let state = Arc::new(Guard::default());
    let listening = Arc::clone(&state);
    tauri::plugin::Builder::new("draft-guard")
        .setup(move |app, _| {
            app.listen("fangcun:draft-active", move |event| {
                if let Ok(dirty) = serde_json::from_str::<bool>(event.payload()) {
                    listening.dirty.store(dirty, Ordering::SeqCst);
                }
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
            if decision != Decision::Ask {
                return;
            }
            let Some(window) = app.get_webview_window("main") else {
                state.prompting.store(false, Ordering::SeqCst);
                state.dirty.store(false, Ordering::SeqCst);
                return;
            };
            let state = Arc::clone(&state);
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
                    if !matches!(answer, MessageDialogResult::No)
                        && answer != MessageDialogResult::Custom(discard.into())
                    {
                        return;
                    }
                    if quit {
                        handle.exit(0);
                    } else if window.destroy().is_ok() {
                        state.dirty.store(false, Ordering::SeqCst);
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
        guard.dirty.store(true, Ordering::SeqCst);
        assert_eq!(guard.request(), Decision::Ask);
        assert_eq!(guard.request(), Decision::Wait);
        guard.prompting.store(false, Ordering::SeqCst);
        assert_eq!(guard.request(), Decision::Ask);
        guard.dirty.store(false, Ordering::SeqCst);
        assert_eq!(guard.request(), Decision::Allow);
    }
}
