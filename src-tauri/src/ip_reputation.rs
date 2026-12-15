use serde::{Deserialize, Serialize};
use std::{net::IpAddr, time::Duration};

#[derive(Deserialize, Serialize)]
pub struct IpInfo {
    ip: IpAddr,
    country: Option<String>,
    city: Option<String>,
    org: Option<String>,
    asn: Option<String>,
}

#[derive(Deserialize, Serialize)]
pub struct Report {
    ip_info: IpInfo,
    reputation: Option<String>,
    score: Option<f64>,
    verdict: Option<String>,
    is_vpn: Option<bool>,
    is_proxy: Option<bool>,
    is_hosting: Option<bool>,
    is_relay: Option<bool>,
    is_tor: Option<bool>,
    request_id: Option<String>,
    probe_pending: Option<bool>,
}

const INVALID: &str = "IPLogs 返回的数据不完整，请稍后重试";

#[tauri::command]
pub async fn check_ip_reputation() -> Result<Report, String> {
    // Only ask about the caller. Fast mode uses stored data, without active tests.
    let mut response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .user_agent(concat!("Fangcun/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "无法初始化 IP 查询")?
        .post("https://iplogs.com/v1/check")
        .json(&serde_json::json!({"mode":"fast"}))
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "查询超时，请稍后重试"
            } else {
                "无法连接 IPLogs，请检查网络"
            }
        })?;
    if response.status() == reqwest::StatusCode::TOO_MANY_REQUESTS {
        return Err("查询频率已达上限，请稍后再试".into());
    }
    if !response.status().is_success() {
        return Err(format!(
            "IPLogs 暂时不可用（{}）",
            response.status().as_u16()
        ));
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| INVALID)? {
        if data.len() + chunk.len() > 128 * 1024 {
            return Err(INVALID.into());
        }
        data.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&data).map_err(|_| INVALID.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_partial_reports_without_inventing_a_rating() {
        let report: Report = serde_json::from_str(
            r#"{"ip_info":{"ip":"2001:db8::1"},"probe_pending":true,"score":0}"#,
        )
        .unwrap();
        assert!(report.reputation.is_none());
        assert!(serde_json::from_str::<Report>(
            r#"{"ip_info":{"ip":"invalid"},"reputation":"allowlist"}"#
        )
        .is_err());
    }

    #[test]
    fn distinguishes_proxy_evidence_from_reputation() {
        let report: Report = serde_json::from_str(
            r#"{"ip_info":{"ip":"192.0.2.1"},"score":0.85,"verdict":"vpn_detected",
                "reputation":"greylist","is_vpn":true,"is_proxy":false,"is_hosting":true}"#,
        )
        .unwrap();
        assert_eq!(report.score, Some(0.85));
        assert_eq!(report.verdict.as_deref(), Some("vpn_detected"));
        assert_eq!(report.reputation.as_deref(), Some("greylist"));
        assert_eq!(report.is_hosting, Some(true));
        assert_eq!(report.is_proxy, Some(false));
        assert_eq!(report.is_relay, None);
    }

    #[test]
    fn only_returns_display_fields() {
        let report: Report = serde_json::from_str(r#"{"ip_info":{"ip":"192.0.2.1","asn":"AS64496","prefix":"192.0.2.0/24"},"reputation":"greylist","signals":[],"request_id":"example"}"#).unwrap();
        let value = serde_json::to_value(report).unwrap();
        assert_eq!(value["reputation"], "greylist");
        assert_eq!(value["request_id"], "example");
        assert!(value.get("signals").is_none());
        assert!(value["ip_info"].get("prefix").is_none());
    }
}
