fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/image_tools.m");
        cc::Build::new()
            .file("src/image_tools.m")
            .flag("-fobjc-arc")
            .compile("fangcun_image_tools");
        for framework in [
            "Foundation",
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
