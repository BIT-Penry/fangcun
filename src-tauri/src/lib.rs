#[cfg(target_os = "macos")]
mod updates;
mod ai_service;
mod bookmark_metadata;
mod database;
mod database_backup;
mod external_browser;
mod github_skill;
mod image_tools;
mod ip_reputation;
mod news;
mod papers;
mod reset_alerts;
mod reset_monitor;
mod reset_popup;
mod speed_test;
mod translation_window;
mod selection_bar;
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .manage(updates::Pending::default())
        .plugin(tauri_plugin_updater::Builder::new().build());
    builder
        .manage(translation_window::TranslationWindowState::default())
        .manage(selection_bar::SelectionBarState::default())
        .manage(reset_monitor::Monitor::default())
        .setup(|app| {
            #[cfg(any(target_os = "macos", windows))]
            app.handle().plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
            #[cfg(target_os = "macos")]
            app.handle().plugin(tauri_nspanel::init())?;
            translation_window::restore_shortcut(app.handle());
            selection_bar::restore_preferences(app.handle());
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                ai_service::translation::cancel_window(window.label());
                if window.label() == "main" {
                    reset_popup::dismiss(window.app_handle());
                }
                #[cfg(windows)]
                if window.label() == "main" {
                    if let Some(bar) = window.app_handle().get_webview_window("selection-bar") {
                        let _ = bar.destroy();
                    }
                }
                if window.label() == "translation" {
                    translation_window::clear_selection(window.app_handle());
                }
            }
        })
        .plugin(database::sql_plugin().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            database_backup::backup_legacy_database,
            database_backup::restore_database,
            bookmark_metadata::fetch_bookmark_metadata,
            bookmark_metadata::fetch_ai_bookmark_metadata,
            bookmark_metadata::fetch_import_bookmark_metadata,
            #[cfg(target_os = "macos")]
            updates::check_release,
            #[cfg(target_os = "macos")]
            updates::download_release,
            #[cfg(target_os = "macos")]
            updates::install_release,
            ai_service::seek::bookmark_keywords,
            ai_service::seek::seek_bookmarks,
            ai_service::get_ai_service_config,
            ai_service::list_ai_models,
            ai_service::save_ai_service_config,
            ai_service::delete_ai_service_config,
            ai_service::format_prompt_content,
            ai_service::format_skill_content,
            ai_service::generate_skill_description,
            ai_service::generate_skill_tags,
            ai_service::palettes::generate_color_palettes,
            ai_service::recognize_formula,
            ai_service::translation::translate_text,
            ai_service::translation::cancel_translation,
            ai_service::translation::get_translation_background,
            ai_service::translation::save_translation_background,
            translation_window::translation_shortcut_status,
            translation_window::set_translation_shortcut,
            translation_window::request_translation_accessibility,
            translation_window::open_translation_popup,
            translation_window::get_translation_selection,
            selection_bar::selection_bar_enabled,
            selection_bar::set_selection_bar_enabled,
            selection_bar::get_selection_bar_preferences,
            selection_bar::set_selection_bar_preferences,
            selection_bar::set_selection_bar_engine,
            selection_bar::get_selection_bar_state,
            selection_bar::save_selection_vocabulary,
            selection_bar::selection_bar_action,
            selection_bar::selection_bar_resize,
            selection_bar::set_selection_bar_pinned,
            github_skill::fetch_github_skill,
            image_tools::recognize_text,
            image_tools::read_qr_code,
            image_tools::generate_qr_code,
            news::fetch_news_feeds,
            news::summarize_news_items,
            reset_monitor::reset_alerts,
            reset_popup::reset_popup_action,
            papers::fetch_arxiv_papers,
            ai_service::papers::suggest_paper_topic,
            ai_service::papers::explain_paper,
            external_browser::open_url_with_browser,
            ip_reputation::check_ip_reputation,
            speed_test::measure_network_latency,
            speed_test::measure_download_speed,
            speed_test::measure_upload_speed
        ])
        .run(tauri::generate_context!())
        .expect("error while running Fangcun");
}
