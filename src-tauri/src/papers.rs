use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::{sync::Mutex, time::Instant};

const ARXIV_API: &str = "https://export.arxiv.org/api/query";
const ARXIV_FEED: &str = "https://rss.arxiv.org/atom/";
const BUSY: &str = "arXiv 繁忙，请稍后重试";

// Serialize downloads across subscriptions and respect each server's Retry-After.
struct Requests {
    last: Option<Instant>,
    search_until: Option<Instant>,
    feed_until: Option<Instant>,
}
static REQUESTS: Mutex<Requests> = Mutex::const_new(Requests {
    last: None,
    search_until: None,
    feed_until: None,
});

fn query_url(query: &str) -> Result<reqwest::Url, String> {
    if query.trim().is_empty() || query.len() > 1600 || query.chars().any(char::is_control) {
        return Err("请精简检索条件".into());
    }
    reqwest::Url::parse_with_params(
        ARXIV_API,
        &[
            ("search_query", query),
            ("max_results", "40"),
            ("sortBy", "lastUpdatedDate"),
            ("sortOrder", "descending"),
        ],
    )
    .map_err(|_| "无法生成检索条件".into())
}

fn feed_url(categories: &[String]) -> Option<reqwest::Url> {
    if categories.is_empty()
        || categories.iter().any(|code| {
            code.split('.').count() > 2
                || code.split('.').any(|part| {
                    !part.starts_with(|c: char| c.is_ascii_alphabetic())
                        || !part.bytes().all(|b| b.is_ascii_alphabetic() || b == b'-')
                })
        })
    {
        return None;
    }
    let path = categories.join("+");
    if path.len() > 200 {
        return None;
    }
    reqwest::Url::parse(&format!("{ARXIV_FEED}{path}")).ok()
}

fn retry_delay(value: &str) -> Option<u64> {
    value.trim().parse().ok().or_else(|| {
        let until = crate::news::parse_rfc2822_timestamp(value)?;
        let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
        Some((until.max(0) as u64).saturating_sub(now))
    })
}

enum FetchError {
    Temporary(&'static str),
    Invalid(&'static str),
}

async fn download(client: &reqwest::Client, url: reqwest::Url) -> Result<String, FetchError> {
    use FetchError::*;
    let daily = url.host_str() == Some("rss.arxiv.org");
    let mut requests = REQUESTS.lock().await;
    let blocked = if daily {
        requests.feed_until
    } else {
        requests.search_until
    };
    if blocked.is_some_and(|until| until > Instant::now()) {
        return Err(Temporary(BUSY));
    }
    if let Some(start) = requests.last {
        tokio::time::sleep_until(start + Duration::from_secs(3)).await;
    }
    requests.last = Some(Instant::now());
    let mut response = client
        .get(url)
        .timeout(Duration::from_secs(if daily { 12 } else { 18 }))
        .send()
        .await
        .map_err(|err| {
            Temporary(if err.is_timeout() {
                "arXiv 检索超时"
            } else {
                "无法连接 arXiv"
            })
        })?;
    match response.status().as_u16() {
        200 => (),
        429 | 503 => {
            let seconds = response
                .headers()
                .get(reqwest::header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok())
                .and_then(retry_delay)
                .unwrap_or(60);
            let until = Instant::now().checked_add(Duration::from_secs(seconds));
            if daily {
                requests.feed_until = until;
            } else {
                requests.search_until = until;
            }
            return Err(Temporary(BUSY));
        }
        408 | 500..=599 => return Err(Temporary("arXiv 暂时不可用")),
        _ => return Err(Invalid("arXiv 请求失败，请检查检索条件")),
    }
    let limit = if daily { 8 * 1024 * 1024 } else { 1024 * 1024 };
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| Temporary("论文数据不完整"))?
    {
        if bytes.len() + chunk.len() > limit {
            return Err(Invalid("论文数据过大，请缩小检索范围"));
        }
        bytes.extend_from_slice(&chunk);
    }
    String::from_utf8(bytes).map_err(|_| Invalid("无法读取论文数据"))
}

#[tauri::command]
pub async fn fetch_arxiv_papers(
    query: String,
    categories: Option<Vec<String>>,
) -> Result<String, String> {
    let url = query_url(&query)?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!(
            "FangCun/",
            env!("CARGO_PKG_VERSION"),
            " (arXiv reader)"
        ))
        .build()
        .map_err(|_| "无法初始化论文请求")?;
    match download(&client, url).await {
        Ok(xml) => Ok(xml),
        Err(FetchError::Invalid(message)) => Err(message.into()),
        Err(FetchError::Temporary(message)) => {
            if let Some(url) = categories.as_deref().and_then(feed_url) {
                if let Ok(xml) = download(&client, url).await {
                    return Ok(xml);
                }
            }
            Err(message.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn arxiv_query_is_a_single_parameter_on_the_official_endpoint() {
        let query = r#"(ti:"R&D" OR abs:"R&D") AND cat:cs.AI"#;
        let url = query_url(query).unwrap();
        assert_eq!(url.host_str(), Some("export.arxiv.org"));
        assert_eq!(url.query_pairs().count(), 4);
        assert_eq!(url.query_pairs().next().unwrap().1, query);
        assert!(query_url(" ").is_err());
        assert!(query_url(&"a".repeat(1601)).is_err());
    }

    #[test]
    fn daily_feed_only_accepts_category_codes() {
        let url = feed_url(&["cs.RO".into(), "cs.AI".into(), "hep-th".into()]).unwrap();
        assert_eq!(
            url.as_str(),
            "https://rss.arxiv.org/atom/cs.RO+cs.AI+hep-th"
        );
        assert!(feed_url(&[]).is_none());
        for invalid in ["", "..", "cs.RO?x", "../../", "cs.AI+cs.RO", "cs.AI#x"] {
            assert!(feed_url(&[invalid.into()]).is_none());
        }
        assert_eq!(retry_delay("123"), Some(123));
        assert_eq!(retry_delay("Wed, 21 Oct 2015 07:28:00 GMT"), Some(0));
    }

    // An arXiv error entry can echo the query. Log only fixed labels, sizes
    // and structure hints, never the response text or request URL.
    fn response_summary(xml: &str) -> String {
        let matches = |pattern: &str| regex::Regex::new(pattern).unwrap().is_match(xml);
        format!(
            "bytes={} feed={} html={} entry={} daily={} zero_results={} error_entry={} abs={} summary={} updated={}",
            xml.len(),
            matches(r"^\s*(?:<\?xml[^>]*>\s*)?<(?:[\w.-]+:)?feed\b"),
            matches(r"(?i)^\s*(?:<!doctype\s+html[^>]*>\s*)?<html\b"),
            matches(r"<(?:[\w.-]+:)?entry\b"),
            xml.contains("rss.arxiv.org/atom/") || xml.contains("oai:arXiv.org:"),
            matches(r"<(?:[\w.-]+:)?totalResults(?:\s[^>]*)?>\s*0\s*</"),
            xml.contains("arxiv.org/api/errors"),
            xml.contains("/abs/"),
            xml.contains("<summary"),
            xml.contains("<updated>"),
        )
    }

    #[test]
    fn diagnostics_distinguish_empty_and_error_feeds_without_echoing_content() {
        let empty = response_summary(
            r#"<?xml version="1.0"?><feed><os:totalResults xmlns:os="test">0</os:totalResults></feed>"#,
        );
        assert!(empty.contains("feed=true html=false entry=false"));
        assert!(empty.contains("zero_results=true error_entry=false"));
        let error = response_summary(
            "<feed><entry><id>https://arxiv.org/api/errors#private-query</id><summary>private-value</summary></entry></feed>",
        );
        assert!(error.contains("error_entry=true abs=false summary=true updated=false"));
        assert!(!error.contains("private"));
        assert!(response_summary("<!DOCTYPE html><html/>").contains("html=true"));
    }

    #[test]
    #[ignore = "requires network"]
    fn live_arxiv() {
        let xml = tauri::async_runtime::block_on(fetch_arxiv_papers(
            r#"(cat:cs.RO OR cat:cs.AI OR cat:cs.CV) AND (ti:"vision-language-action" OR abs:"vision-language-action" OR ti:VLA OR abs:VLA OR ti:"embodied AI" OR abs:"embodied AI")"#.into(),
            Some(vec!["cs.RO".into(), "cs.AI".into(), "cs.CV".into()]),
        ))
        .unwrap();
        assert!(
            xml.contains("/abs/") && xml.contains("<summary") && xml.contains("<updated>"),
            "{}",
            response_summary(&xml)
        );
    }
}
