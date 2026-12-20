use tauri::ipc::{InvokeBody, Request};

const MAX_IMAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_QR_BYTES: usize = 2048;

#[cfg(any(windows, test))]
mod windows_ocr;

#[cfg(any(windows, test))]
fn can_pick_ocr_image(label: &str, body: &InvokeBody) -> bool {
    label == "main"
        && matches!(body, InvokeBody::Json(value)
            if value.is_null() || value.as_object().is_some_and(|map| map.is_empty()))
}

// The webview can request a picker, but it cannot supply a path or CLI options.
#[cfg(windows)]
#[tauri::command]
pub async fn pick_powertoys_ocr(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<Option<String>, String> {
    if !can_pick_ocr_image(window.label(), request.body()) {
        return Err("请从方寸主窗口选择本机图片".into());
    }
    tauri::async_runtime::spawn_blocking(move || windows_ocr::pick(&window))
        .await
        .map_err(|_| "本机文字识别中断，请重试或粘贴文字校对")?
}

#[tauri::command]
pub async fn recognize_text(request: Request<'_>) -> Result<String, String> {
    read_image(request, false).await
}

#[tauri::command]
pub async fn read_qr_code(request: Request<'_>) -> Result<String, String> {
    read_image(request, true).await
}

async fn read_image(request: Request<'_>, qr: bool) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("请提供有效的图片".into());
    };
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err("图片不能为空，且不能超过 16 MB".into());
    }
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || native::read(&bytes, qr))
        .await
        .map_err(|_| "图片识别失败，请重试")?
}

#[tauri::command]
pub async fn generate_qr_code(text: String) -> Result<String, String> {
    if text.trim().is_empty() || text.len() > MAX_QR_BYTES {
        return Err("二维码内容不能为空，且不能超过 2048 个 UTF-8 字节".into());
    }
    tauri::async_runtime::spawn_blocking(move || native::generate(&text))
        .await
        .map_err(|_| "二维码生成失败，请重试")?
}

#[cfg(target_os = "macos")]
mod native {
    use base64::{engine::general_purpose::STANDARD, Engine};
    use core_foundation::{
        base::TCFType,
        data::{CFData, CFDataRef},
    };

    extern "C" {
        fn fangcun_read_image(image: CFDataRef, qr: bool, success: *mut bool) -> CFDataRef;
        fn fangcun_generate_qr(payload: CFDataRef) -> CFDataRef;
    }

    pub fn read(bytes: &[u8], qr: bool) -> Result<String, String> {
        let input = CFData::from_buffer(bytes);
        let mut success = false;
        // SAFETY: The bridge borrows the input and flag for this call only. Non-null
        // results transfer a retained CFData containing UTF-8 text or a user-facing error.
        let result = unsafe {
            let data = fangcun_read_image(input.as_concrete_TypeRef(), qr, &mut success);
            if data.is_null() {
                return Err("图片识别失败，请换一张图片重试".into());
            }
            CFData::wrap_under_create_rule(data)
        };
        let text = String::from_utf8(result.bytes().to_vec()).map_err(|_| "无法解析识别结果")?;
        if success {
            Ok(text)
        } else {
            Err(text)
        }
    }

    pub fn generate(text: &str) -> Result<String, String> {
        let input = CFData::from_buffer(text.as_bytes());
        // SAFETY: The bridge returns a retained PNG buffer or null, borrowing input only here.
        let png = unsafe {
            let data = fangcun_generate_qr(input.as_concrete_TypeRef());
            if data.is_null() {
                return Err("二维码生成失败，请尝试缩短内容".into());
            }
            CFData::wrap_under_create_rule(data)
        };
        Ok(format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png.bytes())
        ))
    }
}

#[cfg(not(target_os = "macos"))]
mod native {
    pub fn read(_: &[u8], _: bool) -> Result<String, String> {
        Err("本机图片识别仅支持 macOS".into())
    }

    pub fn generate(_: &str) -> Result<String, String> {
        Err("本机二维码生成仅支持 macOS".into())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn windows_ocr_only_opens_a_picker_from_main_without_supplied_paths_or_actions() {
        use super::{can_pick_ocr_image, InvokeBody};
        use serde_json::json;

        let empty = InvokeBody::Json(json!({}));
        assert!(can_pick_ocr_image("main", &empty));
        assert!(!can_pick_ocr_image("translation", &empty));
        assert!(!can_pick_ocr_image("main", &InvokeBody::Raw(vec![])));
        for data in [
            json!({"path": "photo.jpg"}),
            json!({"action": "paste-with-ai"}),
            json!("image"),
        ] {
            assert!(!can_pick_ocr_image("main", &InvokeBody::Json(data)));
        }
    }

    #[tokio::test]
    async fn qr_input_limit_is_in_utf8_bytes() {
        assert!(super::generate_qr_code(" \n".into()).await.is_err());
        assert!(super::generate_qr_code("方".repeat(683)).await.is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn invalid_image_does_not_return_success() {
        for qr in [false, true] {
            assert!(super::native::read(b"not-an-image", qr).is_err());
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn recognizes_bilingual_text_without_reporting_a_qr_code() {
        let image = include_bytes!("../tests/fixtures/ocr-zh-en.png");
        let result = super::native::read(image, false).unwrap();
        let compact: String = result.split_whitespace().collect();
        assert!(compact.contains("方寸"));
        assert!(compact.to_lowercase().contains("local"));
        assert!(super::native::read(image, true).is_err());
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_the_generated_png_with_unicode_payload() {
        use base64::{engine::general_purpose::STANDARD, Engine};
        let payload = "方寸 FangCun\nhttps://example.com/?v=42";
        let url = super::native::generate(payload).unwrap();
        let png = STANDARD
            .decode(url.strip_prefix("data:image/png;base64,").unwrap())
            .unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        assert_eq!(super::native::read(&png, true).unwrap(), payload);
    }
}
