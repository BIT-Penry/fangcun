use super::*;
use crate::updates::{archive_url, is_app_binary, validate_source};
use std::path::Path;
use tokio::{
    io::{AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    task::JoinHandle,
};

// A six-byte archive fixture ("abcdef") signed by the Tauri CLI with a
// disposable test key. Neither a production key nor a signing key is needed.
const TEST_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDcwQTE3NjU4OEFGQTk3OEQKUldTTmwvcUtXSGFoY0lKMThORm03Z0Q2ZU1vaWZ6UzNia255U3ZucEhYOEVQbUVHZnkxZ1EraEcK";
const SIGNATURE: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVTTmwvcUtXSGFoY0VRZVRTYVlJU3lPbjJDdjJHaVQ0N1lBNFY4RDMwWERVRVpFLy9LZzByRksvc3ZzYjNqdldJdTRtU1AvTXIrTXh1aWoyalM0T29qMVY3cmdOK2lZckFBPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk3NjkxMjQ1CWZpbGU6RmFuZ2N1bl8xLjIuM19hYXJjaDY0LmFwcC50YXIuZ3oKZDdNeW5pbk9VeW9tVVZNWUFXcGF1dHA3MUhzSEdLREgrSEh5NzBFVWE2blkvb1BaYVRUNGNoNlZsckUrTERDbG1CUC94SXk0WjUxdUdVMi8xOGdBQ3c9PQo=";
const PART: &str = "200 OK\r\nContent-Length: 6\r\nETag: \"v1\"\r\n\r\nabc";
const REST: &str = "206 Partial Content\r\nContent-Range: bytes 3-5/6\r\nContent-Length: 3\r\nETag: \"v1\"\r\n\r\ndef";
const WHOLE: &str = "200 OK\r\nContent-Length: 6\r\n\r\nabcdef";

fn config() -> Config {
    serde_json::from_value(serde_json::json!({"pubkey": TEST_KEY})).unwrap()
}

fn client() -> Client {
    Client::builder()
        .no_proxy()
        .read_timeout(Duration::from_secs(2))
        .build()
        .unwrap()
}

fn archive(url: &Url) -> Archive<'_> {
    Archive {
        url,
        version: "1.2.3",
        signature: SIGNATURE,
    }
}

#[test]
fn recheck_retains_bytes_only_for_the_same_signed_release() {
    let url = archive_url("1.2.3").parse().unwrap();
    let (download, retained) = partial().for_release(archive(&url), archive(&url));
    assert_eq!(download.bytes, b"abc");
    assert_eq!(download.etag, partial().etag);
    assert_eq!(
        serde_json::to_value(retained).unwrap(),
        serde_json::json!({"downloaded": 3, "total": 6})
    );
    let (_, connecting) = Download::default().for_release(archive(&url), archive(&url));
    assert_eq!(
        serde_json::to_value(connecting).unwrap(),
        serde_json::json!({"downloaded": 0, "total": null})
    );
    for (version, signature) in [("1.2.3", "different"), ("1.2.4", SIGNATURE)] {
        let next = Archive {
            url: &url,
            version,
            signature,
        };
        let (download, retained) = partial().for_release(archive(&url), next);
        assert!(download.bytes.is_empty());
        assert!(download.total.is_none());
        assert!(download.etag.is_none());
        assert!(retained.is_none());
    }
}

async fn endpoint() -> (Url, TcpListener) {
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let url = format!("http://{}/test", listener.local_addr().unwrap())
        .parse()
        .unwrap();
    (url, listener)
}

async fn read_request(conn: &mut TcpStream) -> String {
    let mut request = Vec::new();
    while !request.ends_with(b"\r\n\r\n") {
        request.push(conn.read_u8().await.unwrap());
        assert!(request.len() <= 8192);
    }
    String::from_utf8(request).unwrap().to_ascii_lowercase()
}

async fn serve(replies: Vec<&'static str>) -> (Url, JoinHandle<Vec<String>>) {
    let (url, listener) = endpoint().await;
    let task = tokio::spawn(async move {
        let mut requests = Vec::new();
        for reply in replies {
            let (mut conn, _) = tokio::time::timeout(Duration::from_secs(8), listener.accept())
                .await
                .unwrap()
                .unwrap();
            requests.push(read_request(&mut conn).await);
            conn.write_all(format!("HTTP/1.1 {reply}").as_bytes())
                .await
                .unwrap();
            if reply == PART {
                // Let the client observe the retained prefix before EOF.
                tokio::time::sleep(Duration::from_millis(40)).await;
            }
        }
        requests
    });
    (url, task)
}

#[test]
fn only_approved_sources_and_newer_versions() {
    let version = semver::Version::new(1, 2, 2);
    let url = "https://github.com/BIT-Penry/fangcun/releases/download/v1.2.3/Fangcun_1.2.3_aarch64.app.tar.gz";
    assert!(validate_source(&version, "1.2.3", url).is_ok());
    assert!(validate_source(&version, "1.2.3", &format!("{url}?other")).is_err());
    assert!(validate_source(&version, "1.2.3", &url.replace("BIT-Penry", "other")).is_err());
    assert!(validate_source(&version, "1.2.2", &url.replace("1.2.3", "1.2.2")).is_err());
    assert!(validate_source(&version, "1.2.1", &url.replace("1.2.3", "1.2.1")).is_err());
    assert!(approved_host(
        &"https://release-assets.githubusercontent.com/path"
            .parse()
            .unwrap()
    ));
    for url in [
        "https://github.com.example.org",
        "http://github.com",
        "https://github.com:8080",
        "https://a@github.com",
    ] {
        assert!(!approved_host(&url.parse().unwrap()));
    }
}

#[test]
fn installation_requires_an_app_bundle() {
    assert!(is_app_binary(Path::new(
        "/Applications/方寸.app/Contents/MacOS/fangcun"
    )));
    for path in [
        "target/debug/fangcun",
        "/tmp/Contents/MacOS/fangcun",
        "/tmp/test.app/bin/fangcun",
    ] {
        assert!(!is_app_binary(Path::new(path)));
    }
}

#[tokio::test]
async fn signed_release_binding() {
    assert!(matches_release("version:v1.2.3", "1.2.3", true));
    assert!(!matches_release("version:1.2.4", "1.2.3", false));
    assert!(!matches_release(
        "version:1.2.3\tversion:1.2.1",
        "1.2.3",
        true
    ));
    let mut cfg = config();
    assert!(verify(&cfg, "1.2.3", SIGNATURE, b"abcdef").is_ok());
    assert_eq!(
        verify(&cfg, "1.2.3", SIGNATURE, b"ABCDEF"),
        Err(BAD_SIGNATURE)
    );
    assert_eq!(
        verify(&cfg, "1.2.3", "invalid", b"abcdef"),
        Err(BAD_SIGNATURE)
    );
    assert!(verify(&cfg, "1.2.4", SIGNATURE, b"abcdef").is_err());
    cfg.require_signed_version = true;
    assert!(verify(&cfg, "1.2.3", SIGNATURE, b"abcdef").is_err());

    // Release validation can also exercise a real, locally staged updater.
    if let Some(dir) = std::env::var_os("FANGCUN_VERIFY_RELEASE_DIR") {
        let (version, signature, bytes, config) = staged(Path::new(&dir));
        verify(&config, &version, &signature, &bytes).unwrap();
        println!("Verified Fangcun {version} updater ({} bytes)", bytes.len());
        // Network access is opt-in and limited to the official release URL.
        if std::env::var("FANGCUN_LIVE_RANGE_TEST").as_deref() == Ok("1") {
            let total = bytes.len();
            let offset = total - 1024;
            let mut download = Download {
                bytes: bytes[..offset].to_vec(),
                total: Some(total),
                ..Download::default()
            };
            let url = archive_url(&version).parse().unwrap();
            let pause = watch::Sender::default();
            download
                .run(
                    &release_client().unwrap(),
                    Archive {
                        url: &url,
                        version: &version,
                        signature: &signature,
                    },
                    config,
                    pause.subscribe(),
                    |event| {
                        if event.phase == "downloading" && event.downloaded < offset {
                            return Err("server ignored Range");
                        }
                        Ok(())
                    },
                )
                .await
                .unwrap();
            assert!(download.verified_bytes() == Some(bytes.as_slice()));
            println!("Resumed Fangcun {version} from byte {offset} via GitHub and verified the full archive");
        }
    }
}

fn staged(dir: &Path) -> (String, String, Vec<u8>, Config) {
    let app: serde_json::Value =
        serde_json::from_str(include_str!("../../../tauri.conf.json")).unwrap();
    let config: Config = serde_json::from_value(app["plugins"]["updater"].clone()).unwrap();
    let manifest: serde_json::Value =
        serde_json::from_slice(&std::fs::read(dir.join("latest.json")).unwrap()).unwrap();
    let version = manifest["version"].as_str().unwrap();
    let platform = &manifest["platforms"]["darwin-aarch64"];
    validate_source(
        &semver::Version::new(0, 0, 0),
        version,
        platform["url"].as_str().unwrap(),
    )
    .unwrap();
    let bytes = std::fs::read(dir.join(archive_name(version))).unwrap();
    (
        version.to_owned(),
        platform["signature"].as_str().unwrap().to_owned(),
        bytes,
        config,
    )
}

#[test]
fn strict_content_range() {
    assert_eq!(range_total("bytes 3-5/6", 3, Some(3)), Some(6));
    assert_eq!(range_total("bytes 3-5/6", 3, Some(4)), None);
    for invalid in [
        "bytes 0-5/6",
        "bytes 3-6/6",
        "bytes 3-4/6",
        "bytes 3-4/*",
        "bytes 3-3/0",
        "bytes 3-134217728/134217729",
        "bytes 3-18446744073709551615/0",
    ] {
        assert_eq!(range_total(invalid, 3, None), None);
    }
}

#[tokio::test]
async fn interrupted_transfer_resumes_and_verifies() {
    let (url, server) = serve(vec![PART, REST]).await;
    let (pause, receiver) = watch::channel(());
    let mut download = Download::default();
    let mut events = Vec::new();
    download
        .run(&client(), archive(&url), config(), receiver, |event| {
            events.push(serde_json::to_value(event).unwrap());
            Ok(())
        })
        .await
        .unwrap();
    drop(pause);
    let requests = server.await.unwrap();
    assert!(requests[1].contains("range: bytes=3-\r\n"));
    assert!(requests[1].contains("if-range: \"v1\"\r\n"));
    assert_eq!(download.verified_bytes(), Some(b"abcdef".as_slice()));
    let retry = events.iter().find(|e| e["phase"] == "retrying").unwrap();
    assert_eq!(retry["downloaded"], 3);
    assert_eq!(retry["total"], 6);
    assert_eq!(retry["maxAttempts"], 3);
    assert!(retry["bytesPerSecond"].is_number());
    assert!(events.iter().all(|e| e["version"] == "1.2.3"));
    let last = events.last().unwrap();
    assert_eq!(last["phase"], "verifying");
    assert_eq!(last["attempt"], 2);
    assert_eq!(last["downloaded"], 6);
}

#[tokio::test]
async fn pause_during_backoff_then_manual_resume() {
    let (url, server) = serve(vec![PART, REST]).await;
    let pause = watch::Sender::default();
    let mut download = Download::default();
    let mut retained = 0;
    let result = download
        .run(
            &client(),
            archive(&url),
            config(),
            pause.subscribe(),
            |event| {
                match event.phase {
                    "retrying" => pause.send_replace(()),
                    "paused" => retained = event.downloaded,
                    _ => (),
                };
                Ok(())
            },
        )
        .await;
    assert_eq!(result, Err(PAUSED));
    assert_eq!(retained, 3);
    assert!(download.verified_bytes().is_none());
    download
        .run(
            &client(),
            archive(&url),
            config(),
            pause.subscribe(),
            |_| Ok(()),
        )
        .await
        .unwrap();
    assert!(server.await.unwrap()[1].contains("range: bytes=3-"));
    assert!(download.verified_bytes().is_some());
}

fn partial() -> Download {
    Download {
        bytes: b"abc".to_vec(),
        total: Some(6),
        etag: Some("\"v1\"".parse().unwrap()),
        verified: false,
    }
}

#[tokio::test]
async fn full_response_resets_partial_instead_of_appending() {
    let (url, server) = serve(vec![WHOLE]).await;
    let mut download = partial();
    let pause = watch::Sender::default();
    download
        .run(
            &client(),
            archive(&url),
            config(),
            pause.subscribe(),
            |_| Ok(()),
        )
        .await
        .unwrap();
    assert!(server.await.unwrap()[0].contains("range: bytes=3-"));
    assert_eq!(download.verified_bytes(), Some(b"abcdef".as_slice()));
}

#[tokio::test]
async fn unsatisfied_range_retries_from_zero() {
    let (url, server) = serve(vec![
        "416 Range Not Satisfiable\r\nContent-Range: bytes */6\r\n\r\n",
        WHOLE,
    ])
    .await;
    let pause = watch::Sender::default();
    let mut download = partial();
    download
        .run(
            &client(),
            archive(&url),
            config(),
            pause.subscribe(),
            |_| Ok(()),
        )
        .await
        .unwrap();
    let requests = server.await.unwrap();
    assert!(requests[0].contains("range: bytes=3-"));
    assert!(!requests[1].contains("range:"));
    assert!(download.verified_bytes().is_some());
}

#[tokio::test]
async fn terminal_errors_never_expose_installable_bytes() {
    let cases = [
        (
            "200 OK\r\nContent-Length: 6\r\n\r\nABCDEF",
            BAD_SIGNATURE,
            0,
        ),
        ("200 OK\r\nContent-Length: 134217729\r\n\r\n", TOO_LARGE, 0),
        (
            "206 Partial Content\r\nContent-Range: bytes 2-5/6\r\n\r\ncdef",
            BAD_RANGE,
            0,
        ),
        (
            "206 Partial Content\r\nContent-Range: bytes 3-5/6\r\nETag: \"v2\"\r\n\r\ndef",
            BAD_RANGE,
            0,
        ),
        (
            "429 Too Many Requests\r\nRetry-After: 30\r\n\r\n",
            RATE_LIMIT,
            3,
        ),
    ];
    let pause = watch::Sender::default();
    for (reply, reason, saved) in cases {
        let (url, server) = serve(vec![reply]).await;
        let mut download = partial();
        let mut failure = None;
        let result = download
            .run(
                &client(),
                archive(&url),
                config(),
                pause.subscribe(),
                |event| {
                    if event.phase == "failed" {
                        failure = Some((event.message, event.downloaded));
                    }
                    Ok(())
                },
            )
            .await;
        assert_eq!(result, Err(reason));
        assert_eq!(failure, Some((Some(reason), saved)));
        assert_eq!(server.await.unwrap().len(), 1);
        assert!(download.verified_bytes().is_none());
    }
}

#[tokio::test]
async fn retry_budget_is_bounded() {
    let (url, server) = serve(vec!["503 Service Unavailable\r\n\r\n"; 3]).await;
    let mut download = partial();
    let pause = watch::Sender::default();
    let mut attempts = 0;
    let result = download
        .run(
            &client(),
            archive(&url),
            config(),
            pause.subscribe(),
            |event| {
                if event.phase == "connecting" {
                    attempts += 1;
                }
                Ok(())
            },
        )
        .await;
    assert!(result.is_err());
    assert_eq!(attempts, 3);
    assert_eq!(server.await.unwrap().len(), 3);
    assert!(download.verified_bytes().is_none());
    assert_eq!(download.bytes, b"abc");
}

// The normal suite runs a scaled 1 s comparison. Set FANGCUN_SLOW_UPDATE_REPLAY_DIR
// to a staged release directory for the original 180 s timeout at 25 kB/s.
#[tokio::test]
async fn sustained_transfer_exceeds_total_deadline() {
    let dir = std::env::var_os("FANGCUN_SLOW_UPDATE_REPLAY_DIR");
    let (chunk, gap, deadline) = if dir.is_some() {
        (25_000, Duration::from_secs(1), Duration::from_secs(180))
    } else {
        (1, Duration::from_millis(200), Duration::from_millis(500))
    };
    let (version, signature, bytes, config) = match dir {
        Some(dir) => staged(Path::new(&dir)),
        None => (
            "1.2.3".to_owned(),
            SIGNATURE.to_owned(),
            b"abcdef".to_vec(),
            config(),
        ),
    };
    let size = bytes.len();
    let (url, listener) = endpoint().await;
    let server = tokio::spawn(async move {
        let (mut old, _) = listener.accept().await.unwrap();
        let (mut new, _) = listener.accept().await.unwrap();
        for conn in [&mut old, &mut new] {
            read_request(conn).await;
            conn.write_all(format!("HTTP/1.1 200 OK\r\nContent-Length: {size}\r\n\r\n").as_bytes())
                .await
                .unwrap();
        }
        let mut tick = tokio::time::interval(gap);
        let mut clients = vec![old, new];
        for data in bytes.chunks(chunk) {
            tick.tick().await;
            let mut active = Vec::new();
            for mut client in clients {
                if client.write_all(data).await.is_ok() {
                    active.push(client);
                }
            }
            assert!(!active.is_empty());
            clients = active;
        }
    });
    let start = Instant::now();
    let baseline = async {
        let mut response = Client::builder()
            .no_proxy()
            .timeout(deadline)
            .build()
            .unwrap()
            .get(url.clone())
            .send()
            .await
            .unwrap();
        let mut transferred = 0;
        loop {
            match response.chunk().await {
                Ok(Some(bytes)) => transferred += bytes.len(),
                Ok(None) => panic!("the old deadline should interrupt this transfer"),
                Err(error) => {
                    assert!(error.is_timeout());
                    assert!(transferred > 0 && transferred < size);
                    println!(
                        "Previous total timeout after {:?}, {transferred}/{size} bytes",
                        start.elapsed()
                    );
                    break;
                }
            }
        }
    };
    let mut current = Download::default();
    let pause = watch::Sender::default();
    let client = transfer_client(Client::builder().no_proxy()).unwrap();
    let updated = current.run(
        &client,
        Archive {
            url: &url,
            version: &version,
            signature: &signature,
        },
        config,
        pause.subscribe(),
        |e| {
            assert_eq!(e.attempt, 1);
            Ok(())
        },
    );
    let ((), result) = tokio::join!(baseline, updated);
    result.unwrap();
    server.await.unwrap();
    assert_eq!(current.verified_bytes().unwrap().len(), size);
    assert!(start.elapsed() > deadline);
    println!(
        "Current updater completed + verified {version} in {:?}, {size}/{size} bytes",
        start.elapsed()
    );
}

#[tokio::test]
async fn idle_body_times_out_with_recoverable_bytes() {
    let (url, listener) = endpoint().await;
    let server = tokio::spawn(async move {
        let (mut conn, _) = listener.accept().await.unwrap();
        read_request(&mut conn).await;
        conn.write_all(format!("HTTP/1.1 {PART}").as_bytes())
            .await
            .unwrap();
        tokio::time::sleep(Duration::from_secs(3)).await;
    });
    let client = Client::builder()
        .no_proxy()
        .read_timeout(Duration::from_millis(500))
        .build()
        .unwrap();
    let mut download = Download::default();
    let outcome = download
        .receive(&client, &url, "1.2.3", 1, &mut |_| Ok(()))
        .await;
    server.abort();
    assert_eq!(outcome, Err(Failure::Retry(TIMEOUT)));
    assert_eq!(download.bytes, b"abc");
    assert!(download.verified_bytes().is_none());
}

#[tokio::test]
async fn initially_unknown_size_is_reported_honestly() {
    let (url, server) = serve(vec![
        "200 OK\r\nTransfer-Encoding: chunked\r\n\r\n6\r\nabcdef\r\n0\r\n\r\n",
    ])
    .await;
    let pause = watch::Sender::default();
    let mut download = Download::default();
    let mut seen = Vec::new();
    download
        .run(
            &client(),
            archive(&url),
            config(),
            pause.subscribe(),
            |event| {
                seen.push((event.phase, event.total));
                Ok(())
            },
        )
        .await
        .unwrap();
    assert_eq!(server.await.unwrap().len(), 1);
    assert!(seen.contains(&("downloading", None)));
    assert!(seen.contains(&("verifying", Some(6))));
    assert!(download.verified_bytes().is_some());
}
