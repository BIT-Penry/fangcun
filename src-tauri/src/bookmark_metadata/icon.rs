// Only the public hostname crosses IPC. Never request a saved page URL, a
// user-supplied favicon URL, or an external favicon aggregation service.
use super::{decode_entities, favicon_links, is_private_ip};
use reqwest::{redirect::Policy, Client, Url};
use std::{net::IpAddr, time::Duration};

const LIMIT: usize = 256 * 1024;
const FAILED: &str = "未取得可用的网站图标";

fn site(host: &str) -> Option<Url> {
    if host.len() > 253
        || !host.contains('.')
        || host.parse::<IpAddr>().is_ok()
        || host.split('.').any(|part| {
            part.is_empty()
                || part.len() > 63
                || !part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        || [
            ".localhost",
            ".local",
            ".internal",
            ".lan",
            ".home.arpa",
            ".onion",
        ]
        .iter()
        .any(|suffix| host.ends_with(suffix))
    {
        return None;
    }
    let url = Url::parse(&format!("https://{host}/")).ok()?;
    (url.domain() == Some(host)).then_some(url)
}

fn public(ip: IpAddr) -> bool {
    let ip = ip.to_canonical();
    if is_private_ip(ip) {
        return false;
    }
    match ip {
        IpAddr::V4(v) => {
            !v.is_documentation()
                && !matches!(
                    v.octets(),
                    [0 | 224.., ..] | [100, 64..=127, ..] | [198, 18..=19, ..] | [192, 0, 0, _]
                )
        }
        IpAddr::V6(v) => {
            matches!(v.segments(), [0x2000..=0x3fff, ..])
                && !matches!(v.segments(), [0x2001, 0xdb8, ..] | [0x2002, ..])
        }
    }
}

fn same_site(root: &Url, path: &str) -> Option<Url> {
    let mut url = root.join(path).ok()?;
    if url.origin() != root.origin() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    url.set_query(None);
    url.set_fragment(None);
    Some(url)
}

fn raster(bytes: &[u8]) -> bool {
    bytes.len() >= 22
        && (bytes.starts_with(b"\x89PNG\r\n\x1a\n")
            || bytes.starts_with(&[0, 0, 1, 0])
            || bytes.starts_with(&[255, 216, 255])
            || (bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WEBP")
            || bytes.starts_with(b"GIF87a")
            || bytes.starts_with(b"GIF89a"))
}

// A missing default icon can fall back to the site's own HTML declaration.
// Timeouts, rate limits and server failures stop the attempt for this site.
async fn read(client: &Client, mut url: Url, html: bool) -> Result<Vec<u8>, &'static str> {
    for _ in 0..3 {
        let mut response = client.get(url.clone()).send().await.map_err(|_| FAILED)?;
        if response.status().is_redirection() {
            let target = response
                .headers()
                .get("location")
                .and_then(|s| s.to_str().ok());
            let Some(next) = target.and_then(|s| same_site(&url, s)) else {
                return Ok(vec![]);
            };
            if url == next {
                return Ok(vec![]);
            }
            url = next;
            continue;
        }
        if response.status().as_u16() == 429 || response.status().is_server_error() {
            return Err(FAILED);
        }
        if !response.status().is_success()
            || (!html && response.content_length().is_some_and(|n| n > LIMIT as u64))
        {
            return Ok(vec![]);
        }
        let mut data = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| FAILED)? {
            if data.len() + chunk.len() > LIMIT {
                if !html {
                    return Ok(vec![]);
                }
                data.extend_from_slice(&chunk[..LIMIT - data.len()]);
                break;
            }
            data.extend_from_slice(&chunk);
        }
        return Ok(data);
    }
    Ok(vec![])
}

fn declared_icon(root: &Url, html: &str, default: &Url) -> Option<Url> {
    favicon_links(html)
        .filter_map(|href| same_site(root, &decode_entities(&href)))
        .find(|url| {
            url != default && url != root && !url.path().to_ascii_lowercase().ends_with(".svg")
        })
}

async fn download(host: &str) -> Result<Vec<u8>, &'static str> {
    let root = site(host).ok_or(FAILED)?;
    // Pin the checked DNS results for every request, including redirects.
    let addrs: Vec<_> = tokio::net::lookup_host((host, 443))
        .await
        .map_err(|_| FAILED)?
        .filter(|addr| public(addr.ip()))
        .collect();
    if addrs.is_empty() {
        return Err(FAILED);
    }
    let client = Client::builder()
        .redirect(Policy::none())
        .no_proxy()
        .resolve_to_addrs(host, &addrs)
        .connect_timeout(Duration::from_secs(4))
        .user_agent("Fangcun favicon")
        .build()
        .map_err(|_| FAILED)?;
    let default = root.join("favicon.ico").map_err(|_| FAILED)?;
    let data = read(&client, default.clone(), false).await?;
    if raster(&data) {
        return Ok(data);
    }
    let page = read(&client, root.clone(), true).await?;
    let html = String::from_utf8_lossy(&page);
    let icon = declared_icon(&root, &html, &default).ok_or(FAILED)?;
    let data = read(&client, icon, false).await?;
    if raster(&data) {
        Ok(data)
    } else {
        Err(FAILED)
    }
}

#[tauri::command]
pub async fn fetch_bookmark_icon(host: String) -> Result<tauri::ipc::Response, &'static str> {
    tokio::time::timeout(Duration::from_secs(10), download(&host))
        .await
        .map_err(|_| FAILED)?
        .map(tauri::ipc::Response::new)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_public_host_and_same_origin_icon_paths() {
        let root = site("example.org").unwrap();
        for input in [
            "localhost",
            "a.local",
            "example.org:443",
            "127.0.0.1",
            "127.1",
            "foo.localhost",
            "example.org/path",
            "user@example.org",
            "example.org?token=123",
            "[::1]",
        ] {
            assert!(site(input).is_none(), "{input}");
        }
        for input in [
            "//cdn.example.org/x",
            "http://example.org/x",
            "https://a@example.org/x",
            "data:image/png;base64,AAAA",
            "https://example.org:8443/x",
        ] {
            assert!(same_site(&root, input).is_none(), "{input}");
        }
        assert_eq!(
            same_site(&root, "/icon.png?v=1#x").unwrap().as_str(),
            "https://example.org/icon.png"
        );
        for addr in [
            "127.0.0.1",
            "192.168.2.1",
            "100.64.1.1",
            "::ffff:127.0.0.1",
            "fe80::1",
            "fc00::1",
        ] {
            assert!(!public(addr.parse().unwrap()));
        }
        assert!(public("1.1.1.1".parse().unwrap()));
    }

    #[test]
    fn finds_local_png_after_external_or_unsupported_icons() {
        let root = site("example.org").unwrap();
        let html = r#"<link rel="icon" href="https://other.example.org/file.ico">
            <link rel="icon" href="/logo.svg"><link rel="apple-touch-icon" href="/app.png?v=2">"#;
        let icon = declared_icon(&root, html, &root.join("favicon.ico").unwrap()).unwrap();
        assert_eq!(icon.as_str(), "https://example.org/app.png");
    }

    #[test]
    fn rejects_non_image_responses() {
        assert!(!raster(b"<html>no icon available</html>"));
        assert!(!raster(b"<svg xmlns='http://www.w3.org/2000/svg'/>"));
        assert!(!raster(&[0, 0, 1, 0]));
        assert!(raster(include_bytes!("../../icons/32x32.png")));
    }
}
