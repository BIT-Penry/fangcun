use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_updater::{Update, UpdaterExt};
use tokio::sync::Mutex;

#[derive(Default)]
pub struct Pending(pub Mutex<Option<(Update, Option<Vec<u8>>)>>);

#[derive(Serialize)]
pub struct Release {
    version: String,
    notes: String,
}

fn main_only(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口更新".into());
    }
    Ok(())
}

fn expected_url(version: &str) -> String {
    format!("https://github.com/BIT-Penry/fangcun/releases/download/v{version}/Fangcun_{version}_aarch64.app.tar.gz")
}

#[tauri::command]
pub async fn check_release(
    window: WebviewWindow,
    app: AppHandle,
    pending: State<'_, Pending>,
) -> Result<Option<Release>, String> {
    main_only(&window)?;
    let mut slot = pending.0.try_lock().map_err(|_| "正在更新")?;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|_| "更新服务配置异常")?;
    let next = match updater.check().await {
        Ok(value) => value,
        Err(_) => {
            // Older GitHub releases predate the signed update manifest.
            let response = reqwest::Client::new()
                .get("https://api.github.com/repos/BIT-Penry/fangcun/releases/latest")
                .header("User-Agent", "Fangcun-updater")
                .timeout(Duration::from_secs(10))
                .send()
                .await
                .and_then(|r| r.error_for_status())
                .map_err(|_| "无法连接 GitHub，请稍后重试")?;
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
    let Some(mut update) = next else {
        *slot = None;
        return Ok(None);
    };
    if update.download_url.as_str() != expected_url(&update.version) {
        return Err("更新包来源不匹配".into());
    }
    update.timeout = Some(Duration::from_secs(180));
    let release = Release {
        version: update.version.clone(),
        notes: update
            .body
            .as_deref()
            .unwrap_or_default()
            .chars()
            .take(1500)
            .collect(),
    };
    *slot = Some((update, None));
    Ok(Some(release))
}

#[tauri::command]
pub async fn download_release(
    window: WebviewWindow,
    version: String,
    pending: State<'_, Pending>,
) -> Result<(), String> {
    main_only(&window)?;
    let mut slot = pending.0.try_lock().map_err(|_| "正在更新")?;
    let (update, bytes) = slot
        .as_mut()
        .filter(|(u, _)| u.version == version)
        .ok_or("请重新检查更新")?;
    // The plugin returns bytes only after checking the embedded public key.
    *bytes = Some(
        update
            .download(|_, _| {}, || {})
            .await
            .map_err(|_| "下载或签名校验失败，未安装更新")?,
    );
    Ok(())
}

#[tauri::command]
pub async fn install_release(
    window: WebviewWindow,
    app: AppHandle,
    version: String,
    pending: State<'_, Pending>,
) -> Result<(), String> {
    main_only(&window)?;
    let mut slot = pending.0.try_lock().map_err(|_| "正在更新")?;
    let (update, bytes) = slot
        .as_ref()
        .filter(|(u, _)| u.version == version)
        .ok_or("请重新检查更新")?;
    update
        .install(bytes.as_deref().ok_or("请先下载更新")?)
        .map_err(|_| "安装失败，请检查应用目录权限")?;
    *slot = None;
    app.request_restart();
    Ok(())
}
