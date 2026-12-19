use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    sync::LazyLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

const EVENTS_URL: &str = "https://airesetalert.com/api/events";
const MAX_BYTES: usize = 2 * 1024 * 1024;
const INVALID: &str = "AI Reset Alert 返回的数据不完整，请稍后重试";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResetEvent {
    pub(crate) id: String,
    pub(crate) tool: String,
    #[serde(rename = "type")]
    pub(crate) kind: String,
    pub(crate) stage: String,
    pub(crate) announced_at: String,
    pub(crate) completed_at: Option<String>,
    pub(crate) scope: String,
    pub(crate) occasion: String,
    pub(crate) forecast_at: Option<String>,
    pub(crate) forecast_bound: Option<String>,
    pub(crate) source_url: Option<String>,
}

impl ResetEvent {
    pub(crate) fn is_valid(&self) -> bool {
        static ID: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^[A-Za-z0-9_-]{1,100}$").unwrap());
        let valid_stage = match (self.stage.as_str(), self.completed_at.as_deref()) {
            ("completed", Some(at)) => valid_timestamp(at),
            ("scheduled", None) => true,
            _ => false,
        };
        ID.is_match(&self.id)
            && matches!(self.tool.as_str(), "codex" | "antigravity" | "claude-code")
            && matches!(self.kind.as_str(), "usage_reset" | "reset_card")
            && valid_stage
            && valid_timestamp(&self.announced_at)
            && [&self.scope, &self.occasion]
                .iter()
                .all(|text| text.chars().count() <= 120 && !text.chars().any(char::is_control))
            && self.forecast_at.as_deref().is_none_or(valid_timestamp)
            && self
                .forecast_bound
                .as_deref()
                .is_none_or(|bound| self.forecast_at.is_some() && valid_bound(bound))
            && self.source_url.as_deref().is_none_or(valid_post_url)
    }
}

#[derive(Debug)]
pub(crate) enum FetchError {
    Backoff {
        status: u16,
        retry_after: Option<u64>,
    },
    Failed(String),
}

impl From<&str> for FetchError {
    fn from(message: &str) -> Self {
        Self::Failed(message.to_owned())
    }
}

fn retry_delay(value: &str, now: u64) -> Option<u64> {
    let value = value.trim();
    if value.bytes().all(|b| b.is_ascii_digit()) {
        return value.parse().ok();
    }
    // Restrict the more permissive news parser to the standard HTTP date format.
    static HTTP_DATE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^[A-Za-z]{3}, [0-9]{2} [A-Za-z]{3} [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$")
            .unwrap()
    });
    if !HTTP_DATE.is_match(value) {
        return None;
    }
    let until = crate::news::parse_rfc2822_timestamp(value)?;
    Some((until.max(0) as u64).saturating_sub(now))
}

pub(crate) async fn fetch_reset_alerts() -> Result<Vec<ResetEvent>, FetchError> {
    let mut response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(15))
        .user_agent(concat!("Fangcun/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "无法初始化重置消息查询")?
        .get(EVENTS_URL)
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "查询重置消息超时，请稍后重试"
            } else {
                "无法连接 AI Reset Alert，请检查网络"
            }
        })?;
    let status = response.status().as_u16();
    if matches!(status, 429 | 503) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        let retry_after = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|header| header.to_str().ok())
            .and_then(|value| retry_delay(value, now));
        return Err(FetchError::Backoff {
            status,
            retry_after,
        });
    }
    if !response.status().is_success() {
        return Err(FetchError::Failed(format!(
            "AI Reset Alert 暂时不可用（{status}）"
        )));
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| INVALID)? {
        if data.len() + chunk.len() > MAX_BYTES {
            return Err("重置消息响应过大".into());
        }
        data.extend_from_slice(&chunk);
    }
    parse_events(&data).map_err(FetchError::Failed)
}

fn parse_events(data: &[u8]) -> Result<Vec<ResetEvent>, String> {
    let feed: Value = serde_json::from_slice(data).map_err(|_| INVALID)?;
    let events: Vec<_> = feed["events"]
        .as_array()
        .ok_or(INVALID)?
        .iter()
        .filter_map(parse_event)
        .collect();
    // The public feed includes historical events. Don't replace a good cache on schema changes.
    if events.is_empty() {
        return Err(INVALID.into());
    }
    Ok(events)
}

fn parse_event(event: &Value) -> Option<ResetEvent> {
    let mut reset = ResetEvent::deserialize(event).ok()?;
    let forecast = &event["forecast"];
    reset.forecast_at = forecast["at"]
        .as_str()
        .filter(|s| valid_timestamp(s))
        .map(str::to_owned);
    reset.forecast_bound = reset
        .forecast_at
        .as_ref()
        .and_then(|_| forecast["bound"].as_str())
        .filter(|s| valid_bound(s))
        .map(str::to_owned);
    reset.source_url = latest_post(&event["posts"]);
    reset.is_valid().then_some(reset)
}

fn valid_bound(bound: &str) -> bool {
    (1..=24).contains(&bound.len()) && bound.bytes().all(|c| c.is_ascii_lowercase() || c == b'_')
}

// This feed uses second-precision UTC strings, so validated values sort chronologically.
fn valid_timestamp(time: &str) -> bool {
    static UTC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"^20[0-9]{2}-(0[1-9]|1[0-2])-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]Z$",
        )
        .unwrap()
    });
    if !UTC.is_match(time) {
        return false;
    }
    let last_day = match &time[5..7] {
        "02" if time[..4].parse::<u16>().is_ok_and(|year| year % 4 == 0) => 29,
        "02" => 28,
        "04" | "06" | "09" | "11" => 30,
        _ => 31,
    };
    time[8..10]
        .parse::<u8>()
        .is_ok_and(|day| (1..=last_day).contains(&day))
}

fn valid_post_url(url: &str) -> bool {
    static POST: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^https://x\.com/[A-Za-z0-9_]{1,15}/status/[0-9]{1,20}$").unwrap()
    });
    POST.is_match(url)
}

fn latest_post(posts: &Value) -> Option<String> {
    posts
        .as_array()?
        .iter()
        .filter_map(|post| {
            let url = post["url"].as_str().filter(|url| valid_post_url(url))?;
            Some((post["at"].as_str().filter(|at| valid_timestamp(at)), url))
        })
        .max_by_key(|(at, _)| *at)
        .map(|(_, url)| url.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn announcement() -> Value {
        json!({
            "id":"123-2", "tool":"codex", "type":"usage_reset", "stage":"scheduled",
            "announcedAt":"2026-12-19T05:41:43Z", "completedAt":null,
            "scope":"所有付费用户", "occasion":"",
            "forecast":{"at":"2026-12-20T00:00:00Z", "bound":"before"},
            "posts":[{"url":"https://x.com/test/status/123","at":"2026-12-19T05:41:43Z","text":"omitted"}]
        })
    }

    #[test]
    fn retry_after_supports_seconds_and_http_dates() {
        let now = 1_767_225_600;
        assert_eq!(retry_delay(" 120 ", now), Some(120));
        assert_eq!(retry_delay("Thu, 01 Jan 2026 00:10:00 GMT", now), Some(600));
        assert_eq!(retry_delay("Wed, 31 Dec 2025 23:59:59 GMT", now), Some(0));
        for bad in [
            "",
            "-1",
            "tomorrow",
            "18446744073709551616",
            "Thu, 01 Jan 999999999999999999 00:10:00 GMT",
        ] {
            assert_eq!(retry_delay(bad, now), None);
        }
    }

    #[test]
    fn returns_only_display_fields_for_an_announcement() {
        let bytes = serde_json::to_vec(&json!({"events":[announcement()]})).unwrap();
        let events = parse_events(&bytes).unwrap();
        assert_eq!(
            serde_json::to_value(events).unwrap(),
            json!([{
                "id":"123-2", "tool":"codex", "type":"usage_reset", "stage":"scheduled",
                "announcedAt":"2026-12-19T05:41:43Z", "completedAt":null,
                "scope":"所有付费用户", "occasion":"",
                "forecastAt":"2026-12-20T00:00:00Z", "forecastBound":"before",
                "sourceUrl":"https://x.com/test/status/123"
            }])
        );
    }

    #[test]
    fn accepts_cards_and_resets_but_ignores_unrelated_or_malformed_events() {
        let mut card = announcement();
        card["id"] = json!("m-claude-code-2026-12-20-card");
        card["tool"] = json!("claude-code");
        card["type"] = json!("reset_card");
        card["stage"] = json!("completed");
        assert!(parse_event(&card).is_none());
        card["completedAt"] = json!("2026-12-20T01:00:00Z");
        card["forecast"] = Value::Null;
        card["posts"] = json!([]);
        let mut reset = announcement();
        reset["tool"] = json!("antigravity");
        let mut policy = announcement();
        policy["type"] = json!("policy");
        let bytes = serde_json::to_vec(&json!({"events":[card, policy, null, reset]})).unwrap();
        let events = parse_events(&bytes).unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(
            events[0].completed_at.as_deref(),
            Some("2026-12-20T01:00:00Z")
        );
        assert!(events[0].forecast_at.is_none() && events[0].source_url.is_none());
        assert_eq!(events[1].tool, "antigravity");
    }

    #[test]
    fn accepts_only_direct_x_post_urls_and_prefers_the_latest_valid_post() {
        let mut posts = json!([
            {"url":"https://x.com.evil.invalid/user/status/1"},
            {"url":"https://x.com/user/status/1?redirect=other"},
            {"url":"https://x.com/user/status/1/extra"},
            {"url":"https://x.com/../status/123"},
            {"url":"https://x.com/user/status/not_a_number"},
            {"url":"http://x.com/user/status/1"}
        ]);
        assert!(latest_post(&posts).is_none());
        posts.as_array_mut().unwrap().extend([
            json!({"url":"https://x.com/user_2/status/2","at":"2026-12-20T03:30:00Z"}),
            json!({"url":"https://x.com/user/status/1","at":"2026-12-20T02:30:00Z"}),
            json!({"url":"https://unrelated.invalid","at":"2026-12-20T04:30:00Z"}),
        ]);
        assert_eq!(
            latest_post(&posts).as_deref(),
            Some("https://x.com/user_2/status/2")
        );
    }

    #[test]
    fn rejects_malformed_feeds_unsafe_ids_invalid_dates_and_excessive_text() {
        for bad in ["not JSON", "{}", r#"{"events":[]}"#, r#"{"events":[{}]}"#] {
            assert!(parse_events(bad.as_bytes()).is_err());
        }
        for (key, bad) in [
            ("id", "../other"),
            ("tool", "other"),
            ("type", "credit_grant"),
            ("stage", "rumor"),
            ("announcedAt", "2026-02-29T00:00:00Z"),
            ("announcedAt", "2026-12-01T24:00:00Z"),
            ("scope", "bad\ntext"),
            ("occasion", &"字".repeat(121)),
        ] {
            let mut event = announcement();
            event[key] = json!(bad);
            assert!(parse_event(&event).is_none(), "{key}: {bad}");
        }
        assert!(valid_timestamp("2028-02-29T00:00:00Z"));
    }

    #[test]
    fn validates_cached_links_and_forecasts_too() {
        let event = parse_event(&announcement()).unwrap();
        let mut cache: ResetEvent =
            serde_json::from_value(serde_json::to_value(event).unwrap()).unwrap();
        assert!(cache.is_valid());
        cache.source_url = Some("https://unrelated.invalid".into());
        assert!(!cache.is_valid());
        cache.source_url = None;
        cache.forecast_at = Some("invalid".into());
        assert!(!cache.is_valid());
    }

    #[tokio::test]
    #[ignore = "explicitly accesses the public AI Reset Alert feed"]
    async fn live_reset_feed() {
        let events = fetch_reset_alerts().await.unwrap();
        assert!(events.iter().all(ResetEvent::is_valid));
        for tool in ["codex", "antigravity", "claude-code"] {
            let count = events.iter().filter(|event| event.tool == tool).count();
            println!("{tool}: {count}");
        }
        let scheduled = events
            .iter()
            .filter(|event| event.stage == "scheduled")
            .count();
        let links = events
            .iter()
            .filter(|event| event.source_url.is_some())
            .count();
        println!(
            "events: {}, scheduled: {scheduled}, direct links: {links}",
            events.len()
        );
    }
}
