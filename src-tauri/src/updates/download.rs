use super::archive_name;
use base64::{engine::general_purpose::STANDARD, Engine};
use minisign_verify::{PublicKey, Signature};
use reqwest::{header, redirect, Client, ClientBuilder, Response, StatusCode, Url};
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri_plugin_updater::{Config, Update};
use tokio::sync::watch;

#[cfg(test)]
mod tests;

const MAX_SIZE: usize = 128 * 1024 * 1024;
const MAX_ATTEMPTS: u8 = 3;
const PAUSED: &str = "下载已暂停";
const BAD_SIGNATURE: &str = "更新包签名校验失败，已丢弃文件，请重新下载";
const BAD_RANGE: &str = "服务器返回的续传位置不符，请重新下载";
const TOO_LARGE: &str = "更新包超过 128 MB，请在版本说明页核对后手动下载";
const INTERRUPTED: &str = "下载中断，请检查网络后重试";
const RATE_LIMIT: &str = "GitHub 暂时限制访问，请稍后重试";
const TIMEOUT: &str = "更新连接超时，请检查网络后重试";

fn approved_host(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "api.github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
                    | "github-releases.githubusercontent.com"
            )
        )
}

// Release downloads redirect to short-lived GitHub asset URLs. Never forward
// a referrer or surface a URL (which may contain query credentials) to the UI.
pub(super) fn client_policy(builder: ClientBuilder) -> ClientBuilder {
    builder
        .https_only(true)
        .referer(false)
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 5 && approved_host(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("unexpected release redirect")
            }
        }))
}

fn transfer_client(builder: ClientBuilder) -> Result<Client, &'static str> {
    builder
        .user_agent("Fangcun-updater")
        .connect_timeout(Duration::from_secs(15))
        // This idle timeout resets on each read. At 25 kB/s an 11.6 MB
        // release takes ~8 min, so a 3-minute total deadline is unsuitable.
        .read_timeout(Duration::from_secs(45))
        .build()
        .map_err(|_| "无法创建更新连接")
}

pub(super) fn release_client() -> Result<Client, &'static str> {
    transfer_client(client_policy(Client::builder()))
}

pub(super) struct Archive<'a> {
    url: &'a Url,
    version: &'a str,
    signature: &'a str,
}

impl<'a> From<&'a Update> for Archive<'a> {
    fn from(update: &'a Update) -> Self {
        Self {
            url: &update.download_url,
            version: &update.version,
            signature: &update.signature,
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Progress<'a> {
    version: &'a str,
    phase: &'static str,
    downloaded: usize,
    total: Option<usize>,
    bytes_per_second: usize,
    attempt: u8,
    max_attempts: u8,
    message: Option<&'static str>,
}

type Emit<'a> = dyn FnMut(&Progress) -> Result<(), &'static str> + Send + 'a;

#[derive(Debug, PartialEq)]
enum Failure {
    Retry(&'static str),
    Stop(&'static str),
}

impl From<reqwest::Error> for Failure {
    fn from(error: reqwest::Error) -> Self {
        if error.is_redirect() {
            Self::Stop("更新包跳转地址异常，已停止下载")
        } else if error.is_timeout() {
            Self::Retry(TIMEOUT)
        } else if error.is_connect() {
            Self::Retry("无法连接 GitHub，请检查网络后重试")
        } else {
            Self::Retry(INTERRUPTED)
        }
    }
}

#[derive(Default)]
pub(super) struct Download {
    bytes: Vec<u8>,
    total: Option<usize>,
    etag: Option<header::HeaderValue>,
    verified: bool,
}

#[derive(Serialize)]
pub(super) struct Retained {
    downloaded: usize,
    total: Option<usize>,
}

impl Download {
    pub(super) fn for_release(
        self,
        old: Archive<'_>,
        next: Archive<'_>,
    ) -> (Self, Option<Retained>) {
        if old.version != next.version || old.signature != next.signature {
            return (Self::default(), None);
        }
        // A pause while connecting can precede the first byte. Keep that
        // distinct from a different archive published under the same version.
        let retained = Retained {
            downloaded: self.bytes.len(),
            total: self.total,
        };
        (self, Some(retained))
    }

    pub(super) fn verified_bytes(&self) -> Option<&[u8]> {
        self.verified.then_some(&self.bytes)
    }

    fn progress<'a>(&self, version: &'a str, attempt: u8, phase: &'static str) -> Progress<'a> {
        Progress {
            version,
            phase,
            downloaded: self.bytes.len(),
            total: self.total,
            bytes_per_second: 0,
            attempt,
            max_attempts: MAX_ATTEMPTS,
            message: None,
        }
    }

    pub(super) async fn run(
        &mut self,
        client: &Client,
        archive: Archive<'_>,
        config: Config,
        pause: watch::Receiver<()>,
        mut emit: impl FnMut(&Progress) -> Result<(), &'static str> + Send,
    ) -> Result<(), &'static str> {
        if self.verified {
            return Ok(());
        }
        let mut attempt = 1;
        let transfer = self
            .transfer(
                client,
                archive.url,
                archive.version,
                pause,
                &mut attempt,
                &mut emit,
            )
            .await;
        let result = match transfer {
            Ok(()) => {
                emit(&self.progress(archive.version, attempt, "verifying"))?;
                let bytes = std::mem::take(&mut self.bytes);
                let version = archive.version.to_owned();
                let signature = archive.signature.to_owned();
                let checked = tauri::async_runtime::spawn_blocking(move || {
                    verify(&config, &version, &signature, &bytes)?;
                    Ok(bytes)
                })
                .await
                .unwrap_or(Err("无法完成签名校验，请重新下载"));
                *self = Self::default();
                checked.map(|data| {
                    self.bytes = data;
                    self.verified = true;
                })
            }
            Err(reason) => Err(reason),
        };
        if let Err(message) = result {
            let phase = if message == PAUSED {
                "paused"
            } else {
                "failed"
            };
            emit(&Progress {
                message: Some(message),
                ..self.progress(archive.version, attempt, phase)
            })?;
        }
        result
    }

    async fn transfer(
        &mut self,
        client: &Client,
        url: &Url,
        version: &str,
        mut pause: watch::Receiver<()>,
        attempt: &mut u8,
        emit: &mut Emit<'_>,
    ) -> Result<(), &'static str> {
        tokio::select! {
            biased;
            _ = pause.changed() => Err(PAUSED),
            result = async {
                loop {
                    emit(&self.progress(version, *attempt, "connecting"))?;
                    match self.receive(client, url, version, *attempt, emit).await {
                        Ok(()) => return Ok(()),
                        Err(Failure::Stop(reason)) => return Err(reason),
                        Err(Failure::Retry(reason)) if *attempt == MAX_ATTEMPTS => return Err(reason),
                        Err(Failure::Retry(reason)) => {
                            emit(&Progress {
                                message: Some(reason),
                                ..self.progress(version, *attempt, "retrying")
                            })?;
                            tokio::time::sleep(Duration::from_secs(u64::from(*attempt))).await;
                            *attempt += 1;
                        }
                    }
                }
            } => result,
        }
    }

    async fn receive(
        &mut self,
        client: &Client,
        url: &Url,
        version: &str,
        attempt: u8,
        emit: &mut Emit<'_>,
    ) -> Result<(), Failure> {
        let mut request = client
            .get(url.clone())
            .header(header::ACCEPT, "application/octet-stream")
            .header(header::ACCEPT_ENCODING, "identity");
        if !self.bytes.is_empty() {
            request = request.header(header::RANGE, format!("bytes={}-", self.bytes.len()));
            if let Some(etag) = &self.etag {
                request = request.header(header::IF_RANGE, etag);
            }
        }
        let mut response = request.send().await?;
        self.prepare(&response)?;
        let start = self.bytes.len();
        let started = Instant::now();
        let mut last = None;
        while let Some(chunk) = response.chunk().await? {
            if chunk.is_empty() {
                continue;
            }
            let end = self.bytes.len().saturating_add(chunk.len());
            if end > MAX_SIZE || self.total.is_some_and(|total| end > total) {
                *self = Self::default();
                return Err(Failure::Stop(if end > MAX_SIZE {
                    TOO_LARGE
                } else {
                    BAD_RANGE
                }));
            }
            self.bytes
                .try_reserve(chunk.len())
                .map_err(|_| Failure::Stop("可用内存不足，请稍后重试"))?;
            self.bytes.extend_from_slice(&chunk);
            let elapsed = started.elapsed();
            if last.is_none_or(|time| elapsed - time >= Duration::from_millis(250)) {
                let mut event = self.progress(version, attempt, "downloading");
                if elapsed >= Duration::from_millis(250) {
                    event.bytes_per_second =
                        ((end - start) as f64 / elapsed.as_secs_f64()) as usize;
                }
                emit(&event).map_err(Failure::Stop)?;
                last = Some(elapsed);
            }
        }
        if self.bytes.is_empty() || self.total.is_some_and(|total| self.bytes.len() != total) {
            return Err(Failure::Retry(INTERRUPTED));
        }
        self.total = Some(self.bytes.len());
        Ok(())
    }

    fn prepare(&mut self, response: &Response) -> Result<(), Failure> {
        let length = response.content_length();
        let headers = response.headers();
        let etag = headers
            .get(header::ETAG)
            .filter(|value| value.as_bytes().starts_with(b"\""));
        match response.status() {
            StatusCode::FORBIDDEN | StatusCode::TOO_MANY_REQUESTS => {
                return Err(Failure::Stop(RATE_LIMIT))
            }
            StatusCode::NOT_FOUND | StatusCode::GONE => {
                return Err(Failure::Stop("更新包已下架或尚未发布，请查看版本说明"))
            }
            StatusCode::RANGE_NOT_SATISFIABLE if !self.bytes.is_empty() => {
                *self = Self::default();
                return Err(Failure::Retry("当前断点已失效，需要从头下载"));
            }
            code if code.is_server_error() || code == StatusCode::REQUEST_TIMEOUT => {
                let reason = "GitHub 服务暂时不可用，请稍后重试";
                return Err(if headers.contains_key(header::RETRY_AFTER) {
                    Failure::Stop(reason)
                } else {
                    Failure::Retry(reason)
                });
            }
            StatusCode::OK => {
                // If-Range mismatch or a server ignoring Range. Never append
                // a full response to the old prefix.
                *self = Self::default();
                if headers.contains_key(header::CONTENT_RANGE) {
                    return Err(Failure::Stop(BAD_RANGE));
                }
                if length.is_some_and(|n| n > MAX_SIZE as u64) {
                    return Err(Failure::Stop(TOO_LARGE));
                }
                self.total = length.map(|n| n as usize);
            }
            StatusCode::PARTIAL_CONTENT => {
                let total = headers
                    .get(header::CONTENT_RANGE)
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| range_total(value, self.bytes.len(), length));
                if total.is_none()
                    || self.total.is_some() && self.total != total
                    || self
                        .etag
                        .as_ref()
                        .zip(etag)
                        .is_some_and(|(old, new)| old != new)
                {
                    *self = Self::default();
                    return Err(Failure::Stop(BAD_RANGE));
                }
                self.total = total;
            }
            _ => return Err(Failure::Stop("无法下载更新包，请查看版本说明或稍后重试")),
        }
        if let Some(tag) = etag {
            self.etag = Some(tag.clone());
        }
        Ok(())
    }
}

// An open-ended Range must start exactly at the retained byte count and
// provide the remainder of the same bounded archive.
fn range_total(value: &str, offset: usize, length: Option<u64>) -> Option<usize> {
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let total = total.parse::<usize>().ok()?;
    (offset > 0
        && offset < total
        && total <= MAX_SIZE
        && start.parse::<usize>().ok()? == offset
        && end.parse::<usize>().ok()? == total - 1
        && length.is_none_or(|n| n == (total - offset) as u64))
    .then_some(total)
}

fn decode(value: &str) -> Option<String> {
    String::from_utf8(STANDARD.decode(value).ok()?).ok()
}

fn verify(
    config: &Config,
    version: &str,
    signature: &str,
    data: &[u8],
) -> Result<(), &'static str> {
    // Match Tauri's verification path, including legacy Minisign compatibility.
    // The trusted comment can only be used after checking the global signature.
    let key = decode(&config.pubkey)
        .and_then(|v| PublicKey::decode(&v).ok())
        .ok_or("更新公钥配置异常，无法安装")?;
    let signature = decode(signature)
        .and_then(|v| Signature::decode(&v).ok())
        .ok_or(BAD_SIGNATURE)?;
    key.verify(data, &signature, true)
        .map_err(|_| BAD_SIGNATURE)?;
    if !matches_release(
        signature.trusted_comment(),
        version,
        config.require_signed_version,
    ) {
        return Err("更新包签名与目标版本不符，已停止安装");
    }
    Ok(())
}

fn matches_release(comment: &str, version: &str, require_signed_version: bool) -> bool {
    // Before the CLI included "version:", the signed filename carried the version.
    let mut signed_version = false;
    let mut signed_file = false;
    for field in comment.split('\t') {
        if let Some(value) = field.strip_prefix("version:") {
            if value.trim_start_matches('v') != version {
                return false;
            }
            signed_version = true;
        }
        if let Some(file) = field.strip_prefix("file:") {
            if file != archive_name(version) {
                return false;
            }
            signed_file = true;
        }
    }
    signed_version || (!require_signed_version && signed_file)
}
