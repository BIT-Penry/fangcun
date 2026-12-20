use crate::reset_alerts::{fetch_reset_alerts, FetchError, ResetEvent};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::Path,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
use tokio::sync::Mutex;

const INTERVAL: Duration = Duration::from_secs(300);
const MIN_WAIT: u64 = 60;
const CACHE: &str = "reset-alerts.json";

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn event_time(event: &ResetEvent) -> &str {
    event.completed_at.as_deref().unwrap_or(&event.announced_at)
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Cache {
    enabled: bool,
    muted: Vec<String>,
    checked_at: u64,
    events: Vec<ResetEvent>,
}

impl Cache {
    fn load(app: &AppHandle) -> Result<Self, String> {
        let path = app
            .path()
            .app_config_dir()
            .map_err(|_| "无法读取提醒设置目录")?
            .join(CACHE);
        let bytes = match fs::read(path) {
            Ok(bytes) => bytes,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Self::default()),
            Err(_) => return Err("无法读取重置提醒设置".into()),
        };
        serde_json::from_slice::<Self>(&bytes)
            .ok()
            .filter(|c| c.events.iter().all(ResetEvent::is_valid))
            .ok_or_else(|| "提醒缓存损坏，已暂停自动检查，请重新开启".into())
    }

    fn save(&self, app: &AppHandle, preserve_old: bool) -> Result<(), String> {
        let dir = app
            .path()
            .app_config_dir()
            .map_err(|_| "无法读取提醒设置目录")?;
        self.save_in(&dir, preserve_old)
    }

    fn save_in(&self, dir: &Path, preserve_old: bool) -> Result<(), String> {
        let bytes = serde_json::to_vec(self).map_err(|_| "无法生成提醒缓存")?;
        let tmp = dir.join("reset-alerts.json.tmp");
        let file = dir.join(CACHE);
        fs::create_dir_all(dir)
            .and_then(|_| fs::write(&tmp, bytes))
            .map_err(|_| "无法保存重置提醒设置和缓存")?;
        if preserve_old {
            // Do not replace a cache we could not read without a recovery copy.
            let backup = dir.join(format!("reset-alerts-recovery-{}.json", now_secs()));
            if let Err(error) = fs::hard_link(&file, backup) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err("无法保留原有提醒缓存，未覆盖原文件".into());
                }
            }
        }
        fs::rename(&tmp, file).map_err(|_| "无法保存重置提醒设置和缓存".to_string())
    }

    // Keep known IDs across partial responses. A stale replica must not undo a completion.
    fn merge(&mut self, fetched: Vec<ResetEvent>, now: u64) -> Vec<ResetEvent> {
        let mut known = HashMap::new();
        // Compare with the last event per platform, not the polling clock. The
        // source may publish a new announcement hours after the original post.
        let mut latest = HashMap::new();
        for item in self.events.drain(..) {
            let time = latest.entry(item.tool.clone()).or_insert_with(String::new);
            if event_time(&item) > time.as_str() {
                *time = event_time(&item).to_owned();
            }
            known.insert((item.tool.clone(), item.id.clone()), item);
        }
        let mut fresh = Vec::new();
        for item in fetched {
            let key = (item.tool.clone(), item.id.clone());
            let previous = known.get(&key);
            if previous.is_some_and(|old| old.stage == "completed" && item.stage == "scheduled") {
                continue;
            }
            let new_stage = match previous {
                Some(old) => old.stage != item.stage,
                None => match latest.get(&item.tool) {
                    Some(time) => event_time(&item) >= time.as_str(),
                    // A partial first response may omit an entire platform. In that
                    // case use the previous successful check to silence backfills.
                    None => crate::news::parse_iso_timestamp(event_time(&item))
                        .and_then(|s| u64::try_from(s).ok())
                        .is_some_and(|s| s >= self.checked_at),
                },
            };
            if self.checked_at != 0 && self.enabled && new_stage && !self.muted.contains(&item.tool)
            {
                fresh.push(item.clone());
            }
            known.insert(key, item);
        }
        self.checked_at = now;
        self.events = known.into_values().collect();
        self.events
            .sort_by(|a, b| event_time(b).cmp(event_time(a)).then(b.id.cmp(&a.id)));
        self.events.truncate(500);
        fresh
    }
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    #[serde(flatten)]
    cache: Cache,
    busy: bool,
    error: Option<String>,
    storage_error: Option<String>,
    cache_read_failed: bool,
    #[serde(skip)]
    started: bool,
    #[serde(skip)]
    cooldown: Cooldown,
}

// Shared by the timer, manual refresh and re-enabling automatic checks.
#[derive(Clone, Default)]
struct Cooldown {
    until: Option<Instant>,
    backoff: u64,
}

impl Cooldown {
    fn restore(&mut self, checked_at: u64, now: u64, instant: Instant) {
        if let Some(elapsed) = now.checked_sub(checked_at).filter(|s| *s < MIN_WAIT) {
            self.until = Some(instant + Duration::from_secs(MIN_WAIT - elapsed));
        }
    }

    fn remaining(&self, now: Instant) -> u64 {
        let Some(until) = self.until else { return 0 };
        let wait = until.saturating_duration_since(now);
        wait.as_secs() + u64::from(wait.subsec_nanos() != 0)
    }

    fn record(&mut self, now: Instant, error: Option<&FetchError>) -> u64 {
        let wait = if let Some(FetchError::Backoff { retry_after, .. }) = error {
            self.backoff = (self.backoff * 2).clamp(INTERVAL.as_secs(), 3600);
            // Bound even a malformed Retry-After so it cannot disable checks indefinitely.
            retry_after.unwrap_or(self.backoff).clamp(MIN_WAIT, 86_400)
        } else {
            self.backoff = 0;
            MIN_WAIT
        };
        self.until = Some(now + Duration::from_secs(wait));
        wait
    }
}

fn wait_label(seconds: u64) -> String {
    match (seconds / 60, seconds % 60) {
        (0, s) => format!("{s} 秒"),
        (m, 0) => format!("{m} 分钟"),
        (m, s) => format!("{m} 分 {s} 秒"),
    }
}

#[derive(Default)]
pub struct Monitor(Mutex<Status>);

fn report(app: &AppHandle, state: &Status) -> Result<(), String> {
    app.emit_to("main", "reset-alerts-status", state)
        .map_err(|_| "无法更新重置公告".into())
}

fn summary(item: &ResetEvent) -> String {
    let tool = match item.tool.as_str() {
        "codex" => "Codex",
        "antigravity" => "Gemini（Antigravity）",
        _ => "Claude Code",
    };
    let kind = match (item.kind.as_str(), item.stage.as_str()) {
        ("reset_card", "scheduled") => "重置卡预告",
        ("reset_card", _) => "已发放重置卡",
        (_, "scheduled") => "额度重置预告",
        _ => "额度重置已完成",
    };
    format!("{tool} · {kind}")
}

fn notify(app: &AppHandle, fresh: Vec<ResetEvent>) -> Result<(), String> {
    let Some(first) = fresh.first() else {
        return Ok(());
    };
    let Some(main) = app.get_webview_window("main") else {
        return Ok(());
    };
    if !main.is_focused().unwrap_or(false) {
        let title = if fresh.len() == 1 {
            summary(first)
        } else {
            format!("{} 条额度重置动态", fresh.len())
        };
        let body = if fresh.len() == 1 {
            first.scope.clone()
        } else {
            fresh.iter().map(summary).collect::<Vec<_>>().join("、")
        };
        let event = (fresh.len() == 1).then(|| format!("{}:{}", first.tool, first.id));
        if crate::reset_popup::show(app, &title, &body, event.as_deref()).is_ok() {
            return Ok(());
        }
    }
    app.emit_to("main", "reset-alerts-notice", fresh)
        .map_err(|_| "无法显示重置提醒".into())
}

async fn check(app: &AppHandle, manual: bool) -> Result<(), String> {
    let monitor = app.state::<Monitor>();
    {
        let mut status = monitor.0.lock().await;
        if status.busy || (!manual && !status.cache.enabled) {
            return Ok(());
        }
        let remaining = status.cooldown.remaining(Instant::now());
        if remaining > 0 {
            if manual {
                let hint = format!("请在 {} 后再刷新", wait_label(remaining));
                app.emit_to("main", "reset-alerts-hint", hint)
                    .map_err(|_| "无法显示刷新提示")?;
            }
            return Ok(());
        }
        status.busy = true;
        let _ = report(app, &status);
    }
    let result = fetch_reset_alerts().await;
    let mut status = monitor.0.lock().await;
    status.busy = false;
    let wait = status
        .cooldown
        .record(Instant::now(), result.as_ref().err());
    let mut fresh = vec![];
    match result {
        Ok(items) => {
            fresh = status.cache.merge(items, now_secs());
            // A one-time refresh does not authorize replacing unreadable settings.
            if !status.cache_read_failed {
                status.storage_error = status.cache.save(app, false).err();
            }
            status.error = None;
        }
        Err(FetchError::Backoff { status: code, .. }) => {
            let reason = if code == 429 {
                "请求过于频繁"
            } else {
                "暂时不可用"
            };
            status.error = Some(format!(
                "AI Reset Alert {reason}（{code}），本次检查后需等待 {} 再试",
                wait_label(wait)
            ));
        }
        Err(FetchError::Failed(error)) => status.error = Some(error),
    }
    let sent = report(app, &status);
    drop(status);
    notify(app, fresh)?;
    sent
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase")]
pub enum Request {
    Start,
    Refresh,
    Configure { enabled: bool, muted: Vec<String> },
    TestDesktop,
}

#[tauri::command]
pub async fn reset_alerts(window: WebviewWindow, request: Request) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口操作重置提醒".into());
    }
    let app = window.app_handle();
    let monitor = app.state::<Monitor>();
    match request {
        Request::Start => {
            let mut status = monitor.0.lock().await;
            if status.started {
                return report(app, &status);
            }
            match Cache::load(app) {
                Ok(cache) => {
                    status
                        .cooldown
                        .restore(cache.checked_at, now_secs(), Instant::now());
                    status.cache = cache;
                }
                Err(reason) => {
                    status.cache.enabled = false;
                    status.storage_error = Some(reason);
                    status.cache_read_failed = true;
                }
            }
            report(app, &status)?;
            status.started = true;
            let handle = app.clone();
            // A background WebView can suspend JS timers while another app is active.
            tauri::async_runtime::spawn(async move {
                while handle.get_webview_window("main").is_some() {
                    if let Err(reason) = check(&handle, false).await {
                        eprintln!("重置提醒：{reason}");
                    }
                    tokio::time::sleep(INTERVAL).await;
                }
            });
            Ok(())
        }
        Request::Refresh => check(app, true).await,
        Request::Configure { enabled, muted } => {
            if muted.len() > 3
                || muted
                    .iter()
                    .any(|s| !matches!(s.as_str(), "codex" | "antigravity" | "claude-code"))
            {
                return Err("无法识别提醒平台".into());
            }
            let mut status = monitor.0.lock().await;
            let resume = enabled && !status.cache.enabled;
            status.cache.enabled = enabled;
            status.cache.muted = muted;
            status.storage_error = status.cache.save(app, status.cache_read_failed).err();
            if status.storage_error.is_none() {
                status.cache_read_failed = false;
            }
            report(app, &status)?;
            drop(status);
            if resume {
                check(app, false).await?;
            }
            Ok(())
        }
        Request::TestDesktop => crate::reset_popup::show(
            app,
            "额度重置提醒 · 测试",
            "方寸在后台运行时，新公告会显示在这里。",
            None,
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const START: u64 = 1_767_225_600; // 2026-01-01T00:00:00Z

    #[test]
    fn failed_write_preserves_the_last_file_and_retry_keeps_checks_off() {
        let dir = std::env::temp_dir().join(format!(
            "fangcun-reset-{}-{}",
            std::process::id(),
            now_secs()
        ));
        fs::create_dir(&dir).unwrap();
        let file = dir.join(CACHE);
        let tmp = dir.join("reset-alerts.json.tmp");
        let mut cache = Cache {
            enabled: true,
            ..Cache::default()
        };
        cache.save_in(&dir, false).unwrap();
        let before = fs::read(&file).unwrap();
        fs::create_dir(&tmp).unwrap();
        cache.enabled = false;
        assert!(cache.save_in(&dir, false).is_err());
        assert_eq!(fs::read(&file).unwrap(), before);
        fs::remove_dir(&tmp).unwrap();
        cache.save_in(&dir, false).unwrap();
        let reopened: Cache = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert!(!reopened.enabled);
        fs::write(&file, b"incomplete").unwrap();
        cache.save_in(&dir, true).unwrap();
        let recovery = fs::read_dir(&dir)
            .unwrap()
            .filter_map(Result::ok)
            .find(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("reset-alerts-recovery-")
            })
            .unwrap();
        assert_eq!(fs::read(recovery.path()).unwrap(), b"incomplete");
        fs::remove_file(recovery.path()).unwrap();
        fs::remove_file(file).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn auto_checks_are_opt_in_and_saved_choices_and_cache_shape_are_preserved() {
        assert!(!Cache::default().enabled);
        for enabled in [true, false] {
            let value = serde_json::json!({
                "enabled": enabled, "muted": ["antigravity"], "checkedAt": START, "events": []
            });
            let cache: Cache = serde_json::from_value(value.clone()).unwrap();
            assert_eq!(cache.enabled, enabled);
            assert_eq!(serde_json::to_value(cache).unwrap(), value);
        }
    }

    #[test]
    fn cooldown_applies_to_success_errors_and_recently_restarted_checks() {
        let mut cooldown = Cooldown::default();
        let now = Instant::now();
        cooldown.restore(0, START, now);
        assert_eq!(cooldown.remaining(now), 0);
        cooldown.restore(START + 10, START, now);
        assert_eq!(cooldown.remaining(now), 0);
        cooldown.restore(START - 22, START, now);
        assert_eq!(cooldown.remaining(now), 38);
        assert_eq!(cooldown.remaining(now + Duration::from_millis(37_999)), 1);
        assert_eq!(cooldown.remaining(now + Duration::from_secs(38)), 0);
        assert_eq!(cooldown.record(now, None), 60);
        assert_eq!(
            cooldown.record(now, Some(&FetchError::Failed("offline".into()))),
            60
        );
    }

    #[test]
    fn honors_retry_after_and_backs_off_on_repeated_throttling_until_recovery() {
        let mut cooldown = Cooldown::default();
        let now = Instant::now();
        let busy = FetchError::Backoff {
            status: 429,
            retry_after: None,
        };
        for wait in [300, 600, 1200, 2400, 3600, 3600] {
            assert_eq!(cooldown.record(now, Some(&busy)), wait);
            assert_eq!(cooldown.remaining(now), wait);
        }
        cooldown.record(now, None);
        assert_eq!(cooldown.record(now, Some(&busy)), 300);
        for (header, wait) in [(0, 60), (780, 780), (u64::MAX, 86_400)] {
            let error = FetchError::Backoff {
                status: 503,
                retry_after: Some(header),
            };
            assert_eq!(cooldown.record(now, Some(&error)), wait);
        }
    }

    fn scheduled(tool: &str, id: &str) -> ResetEvent {
        ResetEvent {
            id: id.into(),
            tool: tool.into(),
            kind: "usage_reset".into(),
            stage: "scheduled".into(),
            announced_at: "2026-01-01T00:00:00Z".into(),
            completed_at: None,
            scope: String::new(),
            occasion: String::new(),
            forecast_at: None,
            forecast_bound: None,
            source_url: None,
        }
    }

    #[test]
    fn initial_sync_is_silent_and_each_new_stage_survives_restart_and_stale_responses() {
        let mut cache = Cache {
            enabled: true,
            ..Cache::default()
        };
        let initial = scheduled("codex", "1");
        assert!(cache.merge(vec![initial.clone()], START).is_empty());
        let next = scheduled("codex", "2");
        let notices = cache.merge(
            vec![initial.clone(), next.clone(), next.clone()],
            START + 300,
        );
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].id, "2");

        let mut cache: Cache =
            serde_json::from_slice(&serde_json::to_vec(&cache).unwrap()).unwrap();
        assert!(cache.merge(vec![next.clone()], START + 600).is_empty());
        let done = ResetEvent {
            stage: "completed".into(),
            completed_at: Some("2026-01-01T00:14:00Z".into()),
            ..next.clone()
        };
        let notices = cache.merge(vec![done.clone()], START + 900);
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].stage, "completed");
        assert!(cache.merge(vec![initial, next], START + 1200).is_empty());
        assert!(cache.merge(vec![done], START + 1500).is_empty());
        assert_eq!(cache.events.len(), 2);
    }

    #[test]
    fn backfilled_history_is_silent_but_a_recent_completion_is_new() {
        let mut cache = Cache {
            enabled: true,
            checked_at: START + 7200,
            events: vec![scheduled("codex", "previous")],
            ..Cache::default()
        };
        let old = ResetEvent {
            announced_at: "2025-12-20T00:00:00Z".into(),
            ..scheduled("codex", "1")
        };
        let done = ResetEvent {
            id: "2".into(),
            stage: "completed".into(),
            completed_at: Some("2026-01-01T00:03:00Z".into()),
            ..old.clone()
        };
        let notices = cache.merge(vec![old, done], START + 7500);
        assert_eq!(cache.events.len(), 3);
        assert_eq!(cache.events[0].id, "2");
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].id, "2");
    }

    #[test]
    fn first_event_for_a_missing_platform_only_notifies_if_after_last_check() {
        let mut cache = Cache {
            enabled: true,
            ..Cache::default()
        };
        assert!(cache.merge(vec![scheduled("codex", "1")], START).is_empty());
        let history = ResetEvent {
            announced_at: "2025-12-31T23:59:30Z".into(),
            ..scheduled("antigravity", "2")
        };
        let fresh = ResetEvent {
            announced_at: "2026-01-01T00:01:00Z".into(),
            ..scheduled("antigravity", "3")
        };
        let notices = cache.merge(vec![history, fresh.clone()], START + 300);
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].id, "3");
        assert!(cache.merge(vec![fresh], START + 600).is_empty());
        assert_eq!(cache.events.len(), 3);
    }

    #[test]
    fn a_batch_keeps_all_providers_even_with_the_same_id() {
        let mut cache = Cache {
            enabled: true,
            checked_at: START,
            events: ["codex", "antigravity", "claude-code"]
                .map(|tool| scheduled(tool, "previous"))
                .to_vec(),
            ..Cache::default()
        };
        let batch = ["codex", "antigravity", "claude-code"].map(|tool| scheduled(tool, "1"));
        assert_eq!(cache.merge(batch.to_vec(), START + 300).len(), 3);
        assert_eq!(cache.events.len(), 6);
        assert!(cache.merge(batch.to_vec(), START + 600).is_empty());
    }

    #[test]
    fn muted_and_paused_refreshes_update_history_without_replaying_alerts() {
        let mut cache = Cache {
            enabled: true,
            checked_at: START,
            events: ["codex", "antigravity", "claude-code"]
                .map(|tool| scheduled(tool, "previous"))
                .to_vec(),
            muted: vec!["codex".into()],
        };
        let muted = scheduled("codex", "1");
        let active = scheduled("antigravity", "2");
        let notices = cache.merge(vec![muted.clone(), active], START + 300);
        assert_eq!(notices.len(), 1);
        assert_eq!(notices[0].tool, "antigravity");
        cache.enabled = false;
        let paused = scheduled("claude-code", "3");
        assert!(cache.merge(vec![paused.clone()], START + 600).is_empty());
        cache.enabled = true;
        cache.muted.clear();
        assert!(cache.merge(vec![muted, paused], START + 900).is_empty());
        assert_eq!(cache.events.len(), 6);
    }
}
