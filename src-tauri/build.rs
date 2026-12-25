use std::{env, fs, path::PathBuf, process::Command};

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

fn run_capture(program: &str, args: &[&str]) -> String {
    let output = Command::new(program)
        .args(args)
        .output()
        .unwrap_or_else(|err| panic!("Failed to invoke {program}: {err}"));
    assert!(
        output.status.success(),
        "{program} {:?} failed: {}",
        args,
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout)
        .unwrap_or_else(|err| panic!("{program} output was not valid UTF-8: {err}"))
        .trim()
        .to_string()
}

fn compile_apple_translation_swift() {
    println!("cargo:rerun-if-changed=src/apple_translation.swift");
    let arch = env::var("CARGO_CFG_TARGET_ARCH").expect("Missing CARGO_CFG_TARGET_ARCH");
    let swift_target = match arch.as_str() {
        "aarch64" => "arm64-apple-macosx11.0",
        "x86_64" => "x86_64-apple-macosx11.0",
        other => panic!("Unsupported macOS target architecture for Swift bridge: {other}"),
    };

    let out_dir = PathBuf::from(env::var("OUT_DIR").expect("Missing OUT_DIR"));
    let obj_path = out_dir.join("apple_translation.o");
    let archive_path = out_dir.join("libfangcun_apple_translation.a");
    let _ = fs::remove_file(&obj_path);
    let _ = fs::remove_file(&archive_path);

    let sdk_path = run_capture("xcrun", &["--show-sdk-path"]);
    let swiftc_path = run_capture("xcrun", &["--find", "swiftc"]);
    let toolchain_swift_lib = PathBuf::from(&swiftc_path)
        .parent() // .../usr/bin
        .and_then(|p| p.parent()) // .../usr
        .map(|p| p.join("lib/swift/macosx"));

    let mut swiftc = Command::new(&swiftc_path);
    swiftc
        .arg("-parse-as-library")
        .arg("-emit-object")
        .arg("-target")
        .arg(swift_target)
        .arg("-sdk")
        .arg(&sdk_path)
        .arg("-file-compilation-dir")
        .arg("/src/fangcun/src-tauri");

    if env::var("PROFILE").as_deref() == Ok("release") {
        swiftc.arg("-O");
    } else {
        swiftc.arg("-Onone");
    }

    if let Ok(home) = env::var("HOME") {
        if !home.is_empty() {
            swiftc.arg("-file-prefix-map").arg(format!("{home}=/build"));
        }
    }
    if let Ok(manifest_dir) = env::var("CARGO_MANIFEST_DIR") {
        if !manifest_dir.is_empty() {
            swiftc
                .arg("-file-prefix-map")
                .arg(format!("{manifest_dir}=/src/fangcun/src-tauri"));
        }
    }

    let status = swiftc
        .arg("src/apple_translation.swift")
        .arg("-o")
        .arg(&obj_path)
        .status()
        .expect("Failed to execute swiftc for src/apple_translation.swift");
    assert!(status.success(), "swiftc failed to compile src/apple_translation.swift");

    let ar_status = Command::new("ar")
        .arg("rcs")
        .arg(&archive_path)
        .arg(&obj_path)
        .status()
        .expect("Failed to execute ar for libfangcun_apple_translation.a");
    assert!(
        ar_status.success(),
        "ar failed to archive libfangcun_apple_translation.a"
    );

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=fangcun_apple_translation");

    let sdk_swift_lib = PathBuf::from(&sdk_path).join("usr/lib/swift");
    println!("cargo:rustc-link-search=native={}", sdk_swift_lib.display());
    if let Some(ref tc_lib) = toolchain_swift_lib {
        if tc_lib.is_dir() {
            println!("cargo:rustc-link-search=native={}", tc_lib.display());
            for compat in [
                "libswiftCompatibility56.a",
                "libswiftCompatibilityConcurrency.a",
                "libswiftCompatibilityPacks.a",
            ] {
                let compat_path = tc_lib.join(compat);
                if compat_path.is_file() {
                    println!(
                        "cargo:rustc-link-arg=-Wl,-force_load,{}",
                        compat_path.display()
                    );
                }
            }
        }
    }

    // Resolve Swift concurrency and standard dylibs exclusively from the system dyld cache path.
    println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    for framework in ["Translation", "SwiftUI", "Combine", "_Translation_SwiftUI"] {
        println!("cargo:rustc-link-arg=-Wl,-weak_framework,{framework}");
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
        compile_apple_translation_swift();
    }
    tauri_build::build()
}
