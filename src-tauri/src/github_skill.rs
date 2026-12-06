use reqwest::header::{ACCEPT, CONTENT_TYPE};
use reqwest::Url;
use serde::{Deserialize, Serialize};
use std::fs;
use std::time::Duration;

const MAX_SKILL_BYTES: u64 = 128 * 1024 * 1024;
const SKILL_SIZE_ERROR: &str = "GitHub Skill 仓库超过 128 MiB，请下载后从本地导入";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubSkillSource {
    filename: String,
    local_path: String,
    preferred_skill_path: Option<String>,
}

#[derive(Deserialize)]
struct RepositoryMetadata {
    default_branch: String,
}

#[tauri::command]
pub async fn fetch_github_skill(url: String) -> Result<GithubSkillSource, String> {
    let source = parse_github_source(&url)?;
    let client = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        // A slow but progressing archive must not be cut off by a total deadline.
        .read_timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(4))
        .user_agent("Fangcun/0.1 GitHub skill importer")
        .build()
        .map_err(|_| "无法初始化 GitHub 请求".to_string())?;

    let (download_url, filename, preferred_skill_path) = match source {
        GithubSource::Raw { url, filename } => (url, filename, None),
        GithubSource::Repository { owner, repo, branch, path } => {
            let branch = match branch {
                Some(value) => value,
                None => {
                    let metadata_url = format!("https://api.github.com/repos/{owner}/{repo}");
                    let response = client.get(metadata_url).timeout(Duration::from_secs(30)).header(ACCEPT, "application/vnd.github+json")
                        .send().await.map_err(|error| if error.is_timeout() { "读取 GitHub 仓库信息超时，请检查网络或代理后重试".to_string() } else { "无法连接 GitHub，请检查网络或代理".to_string() })?;
                    if !response.status().is_success() {
                        return Err(format!("GitHub 仓库无法访问（{}）", response.status().as_u16()));
                    }
                    response.json::<RepositoryMetadata>().await
                        .map_err(|_| "GitHub 仓库信息无法解析".to_string())?.default_branch
                }
            };
            let archive_url = Url::parse(&format!("https://codeload.github.com/{owner}/{repo}/zip/refs/heads/{branch}"))
                .map_err(|_| "GitHub 仓库地址无法解析".to_string())?;
            let preferred = path.map(|value| format!("{}/SKILL.md", value.trim_matches('/')));
            (archive_url, format!("{repo}.zip"), preferred)
        }
    };

    let bytes = download_skill(&client, download_url, MAX_SKILL_BYTES).await?;
    let local_path = std::env::temp_dir().join(format!(
        "fangcun-github-skill-{}-{}",
        std::process::id(),
        filename.replace(|character: char| !character.is_ascii_alphanumeric() && character != '.', "-")
    ));
    fs::write(&local_path, &bytes).map_err(|_| "GitHub Skill 临时文件无法写入".to_string())?;
    Ok(GithubSkillSource {
        filename,
        local_path: local_path.to_string_lossy().into_owned(),
        preferred_skill_path,
    })
}

async fn download_skill(client: &reqwest::Client, url: Url, limit: u64) -> Result<Vec<u8>, String> {
    let mut response = client.get(url).header(ACCEPT, "application/octet-stream, text/plain")
        .send().await.map_err(|error| download_error(&error, 0))?;
    if !response.status().is_success() {
        return Err(format!("GitHub 内容无法下载（{}）", response.status().as_u16()));
    }
    if response.content_length().is_some_and(|length| length > limit) {
        return Err(SKILL_SIZE_ERROR.to_string());
    }
    if let Some(content_type) = response.headers().get(CONTENT_TYPE) {
        let value = content_type.to_str().unwrap_or_default().to_ascii_lowercase();
        if value.contains("text/html") {
            return Err("GitHub 返回了网页而不是 Skill 文件，请检查链接".to_string());
        }
    }
    // Codeload can omit Content-Length; enforce the bound while receiving the body.
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| download_error(&error, bytes.len()))? {
        if bytes.len() as u64 + chunk.len() as u64 > limit {
            return Err(SKILL_SIZE_ERROR.to_string());
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn download_error(error: &reqwest::Error, received: usize) -> String {
    let reason = if error.is_timeout() { "下载超时" }
        else if error.is_connect() { "连接失败" }
        else { "传输中断" };
    format!("GitHub Skill {reason}（已接收 {:.1} MiB），请检查网络或代理后重试，也可下载 ZIP 后从本地导入", received as f64 / 1024.0 / 1024.0)
}

enum GithubSource {
    Raw { url: Url, filename: String },
    Repository { owner: String, repo: String, branch: Option<String>, path: Option<String> },
}

fn parse_github_source(input: &str) -> Result<GithubSource, String> {
    let url = Url::parse(input.trim()).map_err(|_| "请输入完整的 GitHub 链接".to_string())?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some() {
        return Err("只支持不含账号信息的 GitHub HTTPS 链接".to_string());
    }
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let segments = url.path_segments().map(|parts| parts.filter(|value| !value.is_empty()).map(str::to_string).collect::<Vec<_>>()).unwrap_or_default();
    if host == "raw.githubusercontent.com" {
        if segments.len() < 4 || !segments.last().is_some_and(|name| name.eq_ignore_ascii_case("SKILL.md")) {
            return Err("Raw 链接需要指向 SKILL.md".to_string());
        }
        return Ok(GithubSource::Raw { url, filename: "SKILL.md".to_string() });
    }
    if host != "github.com" || segments.len() < 2 {
        return Err("目前只支持 github.com 或 raw.githubusercontent.com".to_string());
    }
    let owner = segments[0].to_string();
    let repo = segments[1].trim_end_matches(".git").to_string();
    if segments.len() >= 5 && segments[2] == "blob" {
        if !segments.last().is_some_and(|name| name.eq_ignore_ascii_case("SKILL.md")) {
            return Err("GitHub 文件链接需要指向 SKILL.md".to_string());
        }
        let branch = &segments[3];
        let path = segments[4..].join("/");
        let raw = Url::parse(&format!("https://raw.githubusercontent.com/{owner}/{repo}/{branch}/{path}"))
            .map_err(|_| "GitHub 文件地址无法解析".to_string())?;
        return Ok(GithubSource::Raw { url: raw, filename: "SKILL.md".to_string() });
    }
    if segments.len() >= 4 && segments[2] == "tree" {
        return Ok(GithubSource::Repository {
            owner, repo, branch: Some(segments[3].to_string()), path: (segments.len() > 4).then(|| segments[4..].join("/")),
        });
    }
    Ok(GithubSource::Repository { owner, repo, branch: None, path: None })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn serve_once(response: Vec<u8>) -> (Url, std::thread::JoinHandle<()>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}/skill.zip", listener.local_addr().unwrap())).unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0; 4096];
            let _ = socket.read(&mut request);
            let _ = socket.write_all(&response);
        });
        (url, server)
    }

    #[tokio::test]
    async fn downloads_archive_larger_than_old_limit() {
        let body = vec![b'x'; 65 * 1024 * 1024];
        let mut response = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).into_bytes();
        response.extend_from_slice(&body);
        let (url, server) = serve_once(response);
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        let downloaded = download_skill(&client, url, MAX_SKILL_BYTES).await.unwrap();
        assert_eq!(downloaded, body);
        server.join().unwrap();
    }

    #[tokio::test]
    async fn enforces_limit_with_and_without_content_length() {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        for response in [
            "HTTP/1.1 200 OK\r\nContent-Length: 11\r\nConnection: close\r\n\r\nhello world",
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n",
        ] {
            let (url, server) = serve_once(response.as_bytes().to_vec());
            assert_eq!(download_skill(&client, url, 10).await.unwrap_err(), SKILL_SIZE_ERROR);
            server.join().unwrap();
        }
    }

    #[tokio::test]
    async fn reports_interrupted_download_and_rejects_html() {
        let client = reqwest::Client::builder().no_proxy().build().unwrap();
        for (response, expected) in [
            ("HTTP/1.1 200 OK\r\nContent-Length: 100\r\nConnection: close\r\n\r\nshort", "传输中断"),
            ("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 0\r\n\r\n", "网页而不是 Skill 文件"),
        ] {
            let (url, server) = serve_once(response.as_bytes().to_vec());
            assert!(download_skill(&client, url, MAX_SKILL_BYTES).await.unwrap_err().contains(expected));
            server.join().unwrap();
        }
    }

    #[tokio::test]
    async fn distinguishes_read_timeout_from_interrupted_transfer() {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = Url::parse(&format!("http://{}/skill.zip", listener.local_addr().unwrap())).unwrap();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            let mut request = [0; 4096];
            let _ = socket.read(&mut request);
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 100\r\n\r\n").unwrap();
            std::thread::sleep(Duration::from_millis(500));
        });
        let client = reqwest::Client::builder().no_proxy().read_timeout(Duration::from_millis(50)).build().unwrap();
        assert!(download_skill(&client, url, MAX_SKILL_BYTES).await.unwrap_err().contains("下载超时"));
        server.join().unwrap();
    }

    #[tokio::test]
    #[ignore = "downloads a public GitHub repository; run explicitly for live verification"]
    async fn imports_academic_figure_repository_live() {
        let source = fetch_github_skill("https://github.com/TingxiYu/academic-figure-skill.git".to_string()).await.unwrap();
        let bytes = fs::read(&source.local_path).unwrap();
        fs::remove_file(&source.local_path).unwrap();
        assert_eq!(source.filename, "academic-figure-skill.zip");
        assert!(bytes.starts_with(b"PK\x03\x04"));
        assert!(bytes.len() as u64 <= MAX_SKILL_BYTES);
        println!("Downloaded {} bytes through the application importer", bytes.len());
    }

    #[test]
    fn parses_repository_tree_and_raw_skill_links() {
        match parse_github_source("https://github.com/acme/skills/tree/main/paper-reader").unwrap() {
            GithubSource::Repository { owner, repo, branch, path } => {
                assert_eq!(owner, "acme"); assert_eq!(repo, "skills");
                assert_eq!(branch.as_deref(), Some("main")); assert_eq!(path.as_deref(), Some("paper-reader"));
            }
            _ => panic!("expected repository source"),
        }
        assert!(matches!(parse_github_source("https://raw.githubusercontent.com/acme/skills/main/SKILL.md").unwrap(), GithubSource::Raw { .. }));
    }

    #[test]
    fn preserves_branch_for_root_tree_links() {
        match parse_github_source("https://github.com/acme/skills/tree/develop").unwrap() {
            GithubSource::Repository { branch, path, .. } => {
                assert_eq!(branch.as_deref(), Some("develop"));
                assert_eq!(path, None);
            }
            _ => panic!("expected repository source"),
        }
    }

    #[test]
    fn rejects_non_github_and_non_skill_blob_links() {
        assert!(parse_github_source("https://example.com/SKILL.md").is_err());
        assert!(parse_github_source("https://github.com/acme/skills/blob/main/README.md").is_err());
    }
}
