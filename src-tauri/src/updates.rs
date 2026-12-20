mod download;

use download::{client_policy, Download};
use serde::Serialize;
use std::{path::Path, time::Duration};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::{watch, Mutex};

#[derive(Default)]
pub struct Pending {
    slot: Mutex<Option<(Update, Download)>>,
    pause: watch::Sender<()>,
}

#[derive(Serialize)]
pub struct Release {
    version: String,
    notes: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    retained: Option<download::Retained>,
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口更新".into());
    }
    Ok(())
}

fn archive_name(version: &str) -> String {
    format!("Fangcun_{version}_aarch64.app.tar.gz")
}

fn archive_url(version: &str) -> String {
    let file = archive_name(version);
    format!("https://github.com/BIT-Penry/fangcun/releases/download/v{version}/{file}")
}

fn validate_source(
    current: &semver::Version,
    version: &str,
    url: &str,
) -> Result<(), &'static str> {
    let next = semver::Version::parse(version).map_err(|_| "版本号无效")?;
    if !next.cmp_precedence(current).is_gt() {
        return Err("更新版本必须高于当前版本");
    }
    if url != archive_url(version) {
        return Err("更新包来源不匹配");
    }
    Ok(())
}

#[tauri::command]
pub async fn check_release(
    window: WebviewWindow,
    app: AppHandle,
    pending: State<'_, Pending>,
) -> Result<Option<Release>, String> {
    main_only(&window)?;
    let mut slot = pending.slot.try_lock().map_err(|_| "正在更新")?;
    let updater = app
        .updater_builder()
        .configure_client(client_policy)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "更新服务配置异常")?;
    let next = match updater.check().await {
        Ok(value) => value,
        Err(_) => {
            // Older GitHub releases predate the signed update manifest.
            let response = client_policy(reqwest::Client::builder())
                .build()
                .map_err(|_| "无法创建更新连接")?
                .get("https://api.github.com/repos/BIT-Penry/fangcun/releases/latest")
                .header("User-Agent", "Fangcun-updater")
                .timeout(Duration::from_secs(10))
                .send()
                .await
                .map_err(|_| "无法连接 GitHub，请稍后重试")?;
            if matches!(response.status().as_u16(), 403 | 429) {
                return Err("GitHub 暂时限制访问，请稍后再检查更新".into());
            }
            let response = response
                .error_for_status()
                .map_err(|_| "GitHub 暂时无法提供版本信息")?;
            let data: serde_json::Value = response.json().await.map_err(|_| "无法读取版本信息")?;
            let tag = data["tag_name"].as_str().ok_or("未找到正式版本")?;
            let latest =
                semver::Version::parse(tag.trim_start_matches('v')).map_err(|_| "版本号无效")?;
            if latest > app.package_info().version {
                return Err("新版暂时无法自动更新，请查看版本说明与下载".into());
            }
            None
        }
    };
    let Some(update) = next else {
        *slot = None;
        return Ok(None);
    };
    validate_source(
        &app.package_info().version,
        &update.version,
        update.download_url.as_str(),
    )?;
    let (download, retained) = slot
        .take()
        .map(|(old, download)| download.for_release((&old).into(), (&update).into()))
        .unwrap_or_default();
    let release = Release {
        version: update.version.clone(),
        retained,
        notes: update
            .body
            .as_deref()
            .unwrap_or_default()
            .chars()
            .take(1500)
            .collect(),
    };
    *slot = Some((update, download));
    Ok(Some(release))
}

#[tauri::command]
pub async fn download_release(
    window: WebviewWindow,
    version: String,
    pending: State<'_, Pending>,
) -> Result<(), String> {
    main_only(&window)?;
    let mut slot = pending.slot.try_lock().map_err(|_| "正在更新")?;
    let (update, download) = slot
        .as_mut()
        .filter(|(u, _)| u.version == version)
        .ok_or("请重新检查更新")?;
    let config = window
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|value| serde_json::from_value(value.clone()).ok())
        .ok_or("更新服务配置异常")?;
    let pause = pending.pause.subscribe();
    download
        .run(
            &download::release_client()?,
            (&*update).into(),
            config,
            pause,
            |event| {
                window
                    .emit_to("main", "fangcun-update-progress", event)
                    .map_err(|_| "无法显示下载进度，请重试")
            },
        )
        .await
        .map_err(String::from)
}

#[tauri::command]
pub fn cancel_release(window: WebviewWindow, pending: State<'_, Pending>) -> Result<(), String> {
    main_only(&window)?;
    // Wake the current transfer even during a connection attempt or retry delay.
    // A later download subscribes to the new generation and is unaffected.
    pending.pause.send_replace(());
    Ok(())
}

fn is_app_binary(path: &Path) -> bool {
    let Some(parent) = path.parent() else {
        return false;
    };
    parent.ends_with("Contents/MacOS")
        && parent
            .ancestors()
            .nth(2)
            .and_then(Path::extension)
            .is_some_and(|ext| ext == "app")
}

#[tauri::command]
pub async fn install_release(
    window: WebviewWindow,
    app: AppHandle,
    version: String,
    pending: State<'_, Pending>,
) -> Result<Option<&'static str>, String> {
    main_only(&window)?;
    let mut slot = pending.slot.try_lock().map_err(|_| "正在更新")?;
    let (update, download) = slot
        .as_ref()
        .filter(|(u, _)| u.version == version)
        .ok_or("请重新检查更新")?;
    // Outside an app bundle Tauri would replace the executable's parent directory.
    if !std::env::current_exe().is_ok_and(|path| is_app_binary(&path)) {
        return Err("请在已安装的方寸应用中更新".into());
    }
    crate::draft_guard::ensure_ready_for_update()?;
    update
        .install(download.verified_bytes().ok_or("请先下载并校验更新")?)
        .map_err(|_| "安装失败，请检查磁盘空间和应用目录权限，或手动安装")?;
    *slot = None;
    // Installing can wait for macOS. A new edit in either window must survive
    // that wait, since Tauri's explicit restart cannot be cancelled on exit.
    if crate::draft_guard::ensure_ready_for_update().is_err() {
        return Ok(Some("awaitingRestart"));
    }
    app.request_restart();
    Ok(None)
}
