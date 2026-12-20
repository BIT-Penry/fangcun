use std::env;

fn check_channel() {
    println!("cargo:rerun-if-env-changed=VITE_FANGCUN_CHANNEL");
    println!("cargo:rerun-if-env-changed=TAURI_CONFIG");
    let mas = env::var_os("CARGO_FEATURE_MAS_PREFLIGHT").is_some();
    let frontend_mas = env::var("VITE_FANGCUN_CHANNEL").as_deref() == Ok("mas");
    let config: serde_json::Value = env::var("TAURI_CONFIG")
        .map(|value| serde_json::from_str(&value).expect("Invalid TAURI_CONFIG JSON"))
        .unwrap_or_default();
    let id = config["identifier"] == "com.fangcun.mas-preflight";
    let assets = config["build"]["frontendDist"] == "../output/mas-preflight/web";
    assert!(
        mas == frontend_mas && mas == id && mas == assets,
        "Mismatched frontend, Cargo or Tauri channel. Use node scripts/mas-preflight.mjs."
    );
    if mas {
        assert_eq!(env::var("CARGO_CFG_TARGET_OS").as_deref(), Ok("macos"));
        assert!(
            env::var_os("CARGO_FEATURE_STANDALONE").is_none(),
            "mas-preflight requires --no-default-features"
        );
        println!("cargo:rerun-if-changed=mas/Entitlements.plist");
        println!("cargo:rerun-if-changed=mas/Info.plist");
        let reference: serde_json::Value =
            serde_json::from_str(include_str!("tauri.mas-preflight.conf.json")).unwrap();
        for key in ["productName", "build", "app", "bundle", "plugins"] {
            assert!(config[key] == reference[key], "Unexpected preflight {key}");
        }
    }
}

fn main() {
    check_channel();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/image_tools.m");
        println!("cargo:rerun-if-changed=src/quit_guard.m");
        cc::Build::new()
            .file("src/image_tools.m")
            .file("src/quit_guard.m")
            .flag("-fobjc-arc")
            .compile("fangcun_image_tools");
        for framework in [
            "Foundation",
            "AppKit",
            "ImageIO",
            "CoreGraphics",
            "CoreImage",
            "Vision",
        ] {
            println!("cargo:rustc-link-lib=framework={framework}");
        }
    }
    tauri_build::build()
}
