#[cfg(any(target_os = "macos", windows))]
use std::process::Command;

#[cfg(target_os = "macos")]
fn macos_open_args(url: &str, browser: &str) -> Result<Vec<String>, String> {
    if browser == "system" {
        return Ok(vec![url.to_string()]);
    }
    let app = match browser {
        "safari" => "Safari",
        "chrome" => "Google Chrome",
        "edge" => "Microsoft Edge",
        "firefox" => "Firefox",
        _ => return Err("不支持的浏览器".to_string()),
    };
    Ok(vec!["-a".to_string(), app.to_string(), url.to_string()])
}

#[cfg(windows)]
fn windows_browser_path(browser: &str) -> Result<std::path::PathBuf, String> {
    use windows_registry::{CURRENT_USER, LOCAL_MACHINE};
    let exe = match browser {
        "chrome" => "chrome.exe",
        "edge" => "msedge.exe",
        "firefox" => "firefox.exe",
        _ => return Err("不支持的浏览器".into()),
    };
    // Resolve an installed browser rather than searching the working directory.
    let key = format!(r"Software\Microsoft\Windows\CurrentVersion\App Paths\{exe}");
    [CURRENT_USER, LOCAL_MACHINE]
        .into_iter()
        .filter_map(|root| root.open(&key).ok()?.get_string("").ok())
        .map(|value| std::path::PathBuf::from(value.trim_matches('"')))
        .find(|path| {
            path.is_absolute()
                && path.file_name().is_some_and(|name| name.eq_ignore_ascii_case(exe))
                && path.is_file()
        })
        .ok_or_else(|| "浏览器不可用".into())
}

#[tauri::command]
pub fn open_url_with_browser(url: String, browser: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "网址格式无效".to_string())?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("只允许打开 http 或 https 地址".to_string());
    }

    #[cfg(target_os = "macos")]
    {
        let args = macos_open_args(parsed.as_str(), &browser)?;
        let status = Command::new("/usr/bin/open")
            .args(args)
            .status()
            .map_err(|error| format!("无法启动浏览器: {error}"))?;
        return status
            .success()
            .then_some(())
            .ok_or_else(|| "浏览器不可用".to_string());
    }

    #[cfg(windows)]
    {
        if browser == "system" {
            return tauri_plugin_opener::open_url(parsed.as_str(), None::<&str>)
                .map_err(|_| "无法启动系统浏览器".to_string());
        }
        Command::new(windows_browser_path(&browser)?)
            .arg(parsed.as_str())
            .spawn()
            .map(|_| ())
            .map_err(|_| "无法启动浏览器".to_string())
    }

    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = browser;
        Err("当前平台暂不支持指定浏览器".to_string())
    }
}

#[cfg(all(test, windows))]
#[test]
fn rejects_unsupported_browsers_and_non_web_urls() {
    for browser in ["safari", "other", "chrome.exe"] {
        assert!(windows_browser_path(browser).is_err());
    }
    assert!(open_url_with_browser("file:///example".into(), "system".into()).is_err());
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn opens_system_browser_without_an_app_override() {
        assert_eq!(
            macos_open_args("https://example.com/", "system").unwrap(),
            vec!["https://example.com/"]
        );
    }

    #[test]
    fn opens_selected_browser_by_application_name() {
        assert_eq!(
            macos_open_args("https://example.com/", "chrome").unwrap(),
            vec!["-a", "Google Chrome", "https://example.com/"]
        );
        assert!(macos_open_args("https://example.com/", "unknown").is_err());
    }
}
