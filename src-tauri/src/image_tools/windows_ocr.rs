//! Optional, user-initiated PowerToys Advanced Paste integration.
use super::MAX_IMAGE_BYTES;
use std::path::Path;
use std::process::{Command, Stdio};

#[cfg(windows)]
pub(super) use platform::pick;

const MAX_TEXT_BYTES: usize = 1024 * 1024;
const IMAGE_ERROR: &str = "请选择有效的 PNG 或 JPEG 图片";
const SIZE_ERROR: &str = "图片不能为空，且不能超过 16 MB";
const OUTPUT_ERROR: &str = "无法读取识别结果，请重试或粘贴文字校对";
const TOO_LONG: &str = "识别结果超过 1 MB，请分区域识别";

// Only normal, absolute DOS paths. UNC, device paths, alternate streams and
// drive-relative paths must be excluded before any filesystem access.
fn local_path(path: &Path) -> bool {
    let Some(s) = path.to_str() else { return false };
    let bytes = s.as_bytes();
    bytes.len() > 3
        && bytes[0].is_ascii_alphabetic()
        && &bytes[1..3] == b":\\"
        && !s[3..].contains([':', '/', '\0'])
        && s[3..]
            .split('\\')
            .all(|part| !part.is_empty() && !part.ends_with(['.', ' ']))
}

// Read only the encoded dimensions. PowerToys does the actual decoding.
fn jpeg_dimensions(bytes: &[u8]) -> Option<(u32, u32)> {
    let mut rest = bytes.strip_prefix(b"\xff\xd8")?;
    loop {
        rest = rest.strip_prefix(&[0xff])?;
        while rest.first() == Some(&0xff) {
            rest = &rest[1..];
        }
        let (&marker, segment) = rest.split_first()?;
        if matches!(marker, 0x00 | 0xd8..=0xda) {
            return None;
        }
        let len = u16::from_be_bytes(segment.get(..2)?.try_into().ok()?) as usize;
        if len < 2 || len > segment.len() {
            return None;
        }
        if matches!(marker, 0xc0..=0xc3 | 0xc5..=0xc7 | 0xc9..=0xcb | 0xcd..=0xcf) {
            let header = segment.get(..len)?;
            let height = u16::from_be_bytes(header.get(3..5)?.try_into().ok()?);
            let width = u16::from_be_bytes(header.get(5..7)?.try_into().ok()?);
            return Some((width.into(), height.into()));
        }
        rest = &segment[len..];
    }
}

fn check_image(path: &Path, bytes: &[u8]) -> Result<(), &'static str> {
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return Err(SIZE_ERROR);
    }
    let ext = path
        .extension()
        .and_then(|s| s.to_str())
        .ok_or(IMAGE_ERROR)?;
    let (width, height) = if ext.eq_ignore_ascii_case("png")
        && bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
        && bytes.len() >= 33
    {
        (
            u32::from_be_bytes(bytes[16..20].try_into().unwrap()),
            u32::from_be_bytes(bytes[20..24].try_into().unwrap()),
        )
    } else if ext.eq_ignore_ascii_case("jpg") || ext.eq_ignore_ascii_case("jpeg") {
        jpeg_dimensions(bytes).ok_or(IMAGE_ERROR)?
    } else {
        return Err(IMAGE_ERROR);
    };
    if width == 0 || height == 0 {
        return Err(IMAGE_ERROR);
    }
    if width > 10_000 || height > 10_000 || width * height > 40_000_000 {
        return Err("图片过大，请将单边缩至 10000 像素以内，总像素不超过 4000 万");
    }
    Ok(())
}

fn transform(exe: &Path, image: &Path) -> Command {
    // Both defaults are the clipboard. Do not omit --input or --stdout.
    let mut command = Command::new(exe);
    command
        .args(["transform", "--action", "image-to-text", "--input"])
        .arg(image)
        .arg("--stdout")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    command
}

fn result_text(code: Option<i32>, bytes: Vec<u8>) -> Result<String, &'static str> {
    match code {
        Some(0) => {}
        Some(2) => return Err("PowerToys 版本不兼容，请更新后重试或粘贴文字校对"),
        _ => return Err("PowerToys 未能识别文字，请检查图片和系统 OCR 语言包，或粘贴文字校对"),
    }
    if bytes.len() > MAX_TEXT_BYTES {
        return Err(TOO_LONG);
    }
    let output = String::from_utf8(bytes).map_err(|_| OUTPUT_ERROR)?;
    let text = output
        .trim_start_matches('\u{feff}')
        .trim_end_matches(['\r', '\n']);
    if text.trim().is_empty() {
        return Err("未识别到文字，请换一张清晰的图片或粘贴文字校对");
    }
    if text.contains('\0') {
        return Err(OUTPUT_ERROR);
    }
    Ok(text.replace("\r\n", "\n"))
}

#[cfg(windows)]
mod platform {
    use super::*;
    use std::{
        fs::{self, File, OpenOptions},
        io::{self, Read},
        mem::size_of,
        os::windows::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt},
            io::AsRawHandle,
            process::CommandExt,
        },
        path::PathBuf,
        process::Child,
        ptr::null_mut,
        sync::Mutex,
        time::{Duration, Instant},
    };
    use tauri_plugin_dialog::{DialogExt, FilePath};
    use windows_sys::{
        core::GUID,
        Win32::{
            Foundation::{ERROR_BROKEN_PIPE, HANDLE, INVALID_HANDLE_VALUE},
            Security::{
                Cryptography::{
                    szOID_COMMON_NAME, szOID_ORGANIZATION_NAME, CertGetNameStringW,
                    CERT_NAME_ATTR_TYPE,
                },
                WinTrust::*,
            },
            Storage::FileSystem::{
                GetDriveTypeW, FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS,
                FILE_ATTRIBUTE_RECALL_ON_OPEN, FILE_ATTRIBUTE_REPARSE_POINT,
                FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
            },
            System::{
                Com::CoTaskMemFree,
                Pipes::PeekNamedPipe,
                Threading::CREATE_NO_WINDOW,
                WindowsProgramming::{DRIVE_FIXED, DRIVE_REMOVABLE},
            },
            UI::Shell::{
                FOLDERID_LocalAppData, FOLDERID_ProgramFiles, SHGetKnownFolderPath,
                KF_FLAG_DONT_VERIFY,
            },
        },
    };

    const CLI: &str = r"PowerToys\WinUI3Apps\PowerToys.AdvancedPaste.Cli.exe";
    const NOT_LOCAL: &str = "请选择已下载到本机的普通图片，不支持网络路径、链接或在线文件";
    const SIGNATURE_ERROR: &str = "无法离线确认 PowerToys 的微软签名，已停止识别，请粘贴文字校对";
    const MISSING: &str = "未找到兼容的 PowerToys，请使用官方 0.102 或更高版本，或粘贴文字校对";
    static BUSY: Mutex<()> = Mutex::new(());

    pub fn pick(window: &tauri::WebviewWindow) -> Result<Option<String>, String> {
        let _guard = BUSY
            .try_lock()
            .map_err(|_| "已有图片正在选择或识别，请稍候")?;
        let Some(selected) = window
            .dialog()
            .file()
            .set_parent(window)
            .set_title("选择本机图片，用 PowerToys 识别文字")
            .add_filter("PNG 或 JPEG 图片", &["png", "jpg", "jpeg"])
            .blocking_pick_file()
        else {
            return Ok(None);
        };
        let FilePath::Path(image) = selected else {
            return Err(NOT_LOCAL.into());
        };
        // Keep read-only, non-delete-sharing handles through process exit. The
        // CLI receives the exact original path, never a copy or a webview URL.
        let input = open_local(&image).map_err(|e| match e.kind() {
            io::ErrorKind::InvalidInput => NOT_LOCAL,
            _ => "无法读取所选图片，请检查文件是否可用，或粘贴文字校对",
        })?;
        let size = input
            .metadata()
            .map_err(|_| "无法读取图片大小，请重新选择")?
            .len();
        if size == 0 || size > MAX_IMAGE_BYTES as u64 {
            return Err(SIZE_ERROR.into());
        }
        let mut data = Vec::with_capacity(size as usize);
        (&input)
            .take((MAX_IMAGE_BYTES + 1) as u64)
            .read_to_end(&mut data)
            .map_err(|_| "无法读取图片，请重新选择或粘贴文字校对")?;
        check_image(&image, &data)?;
        drop(data);
        let (exe, _files) = engine()?;
        Ok(Some(recognize(&exe, &image)?))
    }

    fn open_local(path: &Path) -> io::Result<File> {
        let invalid = || io::Error::from(io::ErrorKind::InvalidInput);
        if !local_path(path) {
            return Err(invalid());
        }
        let drive = path.as_os_str().as_encoded_bytes()[0];
        let root = [drive as u16, b':' as u16, b'\\' as u16, 0];
        // SAFETY: root is an absolute, NUL-terminated drive root.
        if !matches!(
            unsafe { GetDriveTypeW(root.as_ptr()) },
            DRIVE_FIXED | DRIVE_REMOVABLE
        ) {
            return Err(invalid());
        }
        const EXCLUDED: u32 = FILE_ATTRIBUTE_REPARSE_POINT
            | FILE_ATTRIBUTE_OFFLINE
            | FILE_ATTRIBUTE_RECALL_ON_OPEN
            | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS;
        // Reject directory junctions before inspecting their children.
        for component in path.ancestors().collect::<Vec<_>>().into_iter().rev() {
            if fs::symlink_metadata(component)?.file_attributes() & EXCLUDED != 0 {
                return Err(invalid());
            }
        }
        let file = OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(path)?;
        let meta = file.metadata()?;
        if !meta.is_file() || meta.file_attributes() & EXCLUDED != 0 {
            return Err(invalid());
        }
        Ok(file)
    }

    fn folder(id: &GUID) -> Option<PathBuf> {
        let mut out = null_mut();
        // SAFETY: Shell allocates the wide string. Free it even on failure.
        unsafe {
            let hr = SHGetKnownFolderPath(id, KF_FLAG_DONT_VERIFY as u32, null_mut(), &mut out);
            if out.is_null() {
                return None;
            }
            let path = if hr >= 0 {
                windows::core::PWSTR(out)
                    .to_string()
                    .ok()
                    .map(PathBuf::from)
            } else {
                None
            };
            CoTaskMemFree(out.cast());
            path
        }
    }

    fn engine() -> Result<(PathBuf, [File; 2]), &'static str> {
        let machine = folder(&FOLDERID_ProgramFiles);
        let user = folder(&FOLDERID_LocalAppData);
        let programs = user.as_ref().map(|root| root.join("Programs"));
        let mut error = MISSING;
        for root in [machine, user, programs].into_iter().flatten() {
            // Resolve the installed apphost directly, never PATH or a CLI shim.
            let exe = root.join(CLI);
            let dll = exe.with_extension("dll");
            let binary = match open_local(&exe) {
                Ok(file) => file,
                Err(e) if e.kind() == io::ErrorKind::NotFound => continue,
                Err(_) => {
                    error = SIGNATURE_ERROR;
                    continue;
                }
            };
            error = SIGNATURE_ERROR;
            let Ok(assembly) = open_local(&dll) else {
                continue;
            };
            if microsoft_signed(&exe, &binary) && microsoft_signed(&dll, &assembly) {
                return Ok((exe, [binary, assembly]));
            }
        }
        Err(error)
    }

    fn microsoft_signed(path: &Path, file: &File) -> bool {
        let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
        let mut subject = WINTRUST_FILE_INFO {
            cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
            pcwszFilePath: name.as_ptr(),
            hFile: file.as_raw_handle(),
            ..Default::default()
        };
        let mut data = WINTRUST_DATA {
            cbStruct: size_of::<WINTRUST_DATA>() as u32,
            dwUIChoice: WTD_UI_NONE,
            fdwRevocationChecks: WTD_REVOKE_NONE,
            dwUnionChoice: WTD_CHOICE_FILE,
            Anonymous: WINTRUST_DATA_0 {
                pFile: &mut subject,
            },
            dwStateAction: WTD_STATEACTION_VERIFY,
            dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL,
            ..Default::default()
        };
        let mut policy = WINTRUST_ACTION_GENERIC_VERIFY_V2;
        // SAFETY: name, handle and structures remain live for verification,
        // inspection of this verified signer's leaf and the matching CLOSE.
        unsafe {
            let trusted = WinVerifyTrust(INVALID_HANDLE_VALUE, &mut policy, (&raw mut data).cast())
                == 0
                && !data.hWVTStateData.is_null()
                && microsoft_leaf(data.hWVTStateData);
            data.dwStateAction = WTD_STATEACTION_CLOSE;
            WinVerifyTrust(INVALID_HANDLE_VALUE, &mut policy, (&raw mut data).cast());
            trusted
        }
    }

    // SAFETY: state must be a successful WinVerifyTrust state not yet closed.
    unsafe fn microsoft_leaf(state: HANDLE) -> bool {
        let provider = WTHelperProvDataFromStateData(state);
        if provider.is_null() {
            return false;
        }
        let signer = WTHelperGetProvSignerFromChain(provider, 0, 0, 0);
        if signer.is_null() || (*signer).dwError != 0 || (*signer).csCertChain == 0 {
            return false;
        }
        let leaf = WTHelperGetProvCertFromChain(signer, 0);
        if leaf.is_null() || (*leaf).pCert.is_null() {
            return false;
        }
        [szOID_COMMON_NAME, szOID_ORGANIZATION_NAME]
            .into_iter()
            .all(|oid| {
                let mut text = [0u16; 128];
                let len = CertGetNameStringW(
                    (*leaf).pCert,
                    CERT_NAME_ATTR_TYPE,
                    0,
                    oid.cast(),
                    text.as_mut_ptr(),
                    text.len() as u32,
                ) as usize;
                len > 1
                    && len <= text.len()
                    && text[..len - 1]
                        .iter()
                        .copied()
                        .eq("Microsoft Corporation".encode_utf16())
            })
    }

    fn recognize(exe: &Path, image: &Path) -> Result<String, &'static str> {
        let mut child = transform(exe, image)
            .current_dir(exe.parent().ok_or(MISSING)?)
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|_| "无法启动 PowerToys，请检查安装或粘贴文字校对")?;
        let output = collect(&mut child, Duration::from_secs(30));
        if output.is_err() && child.kill().is_ok() {
            let _ = child.wait();
        }
        output
    }

    fn collect(child: &mut Child, timeout: Duration) -> Result<String, &'static str> {
        let deadline = Instant::now() + timeout;
        let mut pipe = child.stdout.take().ok_or(OUTPUT_ERROR)?;
        let mut bytes = Vec::new();
        loop {
            if Instant::now() >= deadline {
                return Err("本机识别超时，请缩小图片后重试或粘贴文字校对");
            }
            let status = child.try_wait().map_err(|_| OUTPUT_ERROR)?;
            let mut available = 0;
            // SAFETY: this is our own pipe with one reader. Only read bytes
            // already available, so neither a full pipe nor a hang can block us.
            let ok = unsafe {
                PeekNamedPipe(
                    pipe.as_raw_handle(),
                    null_mut(),
                    0,
                    null_mut(),
                    &mut available,
                    null_mut(),
                )
            };
            if ok == 0
                && io::Error::last_os_error().raw_os_error() != Some(ERROR_BROKEN_PIPE as i32)
            {
                return Err(OUTPUT_ERROR);
            }
            if available != 0 {
                let start = bytes.len();
                if available as usize > MAX_TEXT_BYTES - start {
                    return Err(TOO_LONG);
                }
                bytes.resize(start + available as usize, 0);
                pipe.read_exact(&mut bytes[start..])
                    .map_err(|_| OUTPUT_ERROR)?;
            } else if let Some(exit) = status {
                return result_text(exit.code(), bytes);
            } else {
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn rejects_unsigned_files_and_does_not_allow_replacement_during_validation() {
            let directory = tempfile::tempdir().unwrap();
            let path = directory.path().join("PowerToys.AdvancedPaste.Cli.exe");
            fs::write(&path, b"not a signed image").unwrap();
            let file = open_local(&path).unwrap();
            assert!(!microsoft_signed(&path, &file));
            assert!(fs::write(&path, b"changed").is_err());
            assert!(fs::remove_file(&path).is_err());
        }

        #[test]
        fn reads_a_real_windows_child_pipe_and_observes_deadline() {
            // Only the test harness runs here. No PowerToys launch or UI.
            let spawn = || {
                Command::new(std::env::current_exe().unwrap())
                    .arg("--list")
                    .stdout(Stdio::piped())
                    .spawn()
                    .unwrap()
            };
            let mut child = spawn();
            let text = collect(&mut child, Duration::from_secs(15)).unwrap();
            assert!(text.contains("reads_a_real_windows_child_pipe"));
            let mut child = spawn();
            assert!(collect(&mut child, Duration::ZERO)
                .unwrap_err()
                .contains("超时"));
            let _ = child.kill();
            child.wait().unwrap();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_absolute_dos_paths_before_touching_the_filesystem() {
        assert!(local_path(Path::new(r"C:\用户\文档 1\图片.png")));
        for path in [
            r"\\server\share\photo.png",
            r"\\?\C:\file.png",
            r"\\.\C:\file.jpg",
            r"\\?\UNC\server\share\file.png",
            r"C:file.png",
            r"D:\..\photo.jpg",
            r"C:\file:other.png",
            "https://example.com/1.png",
            "file:///C:/photo.png",
        ] {
            assert!(!local_path(Path::new(path)));
        }
    }

    #[test]
    fn validates_real_png_and_checks_dimensions_and_extension() {
        let png = include_bytes!("../../tests/fixtures/ocr-zh-en.png");
        let path = Path::new("试验.PNG");
        assert_eq!(check_image(path, png), Ok(()));
        assert!(check_image(Path::new("not-jpeg.jpg"), png).is_err());
        assert!(check_image(path, &png[..22]).is_err());
        assert!(check_image(path, &vec![0; MAX_IMAGE_BYTES + 1])
            .unwrap_err()
            .contains("16 MB"));
        for (w, h) in [
            (0_u32, 100_u32),
            (100, 0),
            (10_001, 1),
            (8_000, 6_000),
            (u32::MAX, u32::MAX),
        ] {
            let mut header = png[..33].to_vec();
            header[16..20].copy_from_slice(&w.to_be_bytes());
            header[20..24].copy_from_slice(&h.to_be_bytes());
            assert!(check_image(path, &header).is_err());
        }
    }

    #[test]
    fn checks_jpeg_segment_lengths_before_dimensions() {
        let header =
            b"\xff\xd8\xff\xe1\x00\x04AB\xff\xc2\x00\x0b\x08\x00\x0a\x00\x10\x01\x01\x11\x00";
        assert_eq!(jpeg_dimensions(header), Some((16, 10)));
        for name in ["x.JPG", "x.jpeg"] {
            assert!(check_image(Path::new(name), header).is_ok());
        }
        for end in 0..header.len() {
            assert_eq!(jpeg_dimensions(&header[..end]), None);
        }
        assert_eq!(jpeg_dimensions(b"\xff\xd8\xff\xe1\x00\x00"), None);
        assert_eq!(jpeg_dimensions(b"\xff\xd8\xff\xe1\xff\xff"), None);
    }

    #[test]
    fn always_uses_the_exact_file_as_one_argument_with_local_ocr_and_stdout() {
        let exe =
            Path::new(r"C:\Program Files\PowerToys\WinUI3Apps\PowerToys.AdvancedPaste.Cli.exe");
        let image = r"D:\图片\test & --clipboard.png";
        let command = transform(exe, Path::new(image));
        assert_eq!(command.get_program(), exe.as_os_str());
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            [
                "transform",
                "--action",
                "image-to-text",
                "--input",
                image,
                "--stdout",
            ]
        );
    }

    #[test]
    fn only_successful_bounded_utf8_text_is_returned() {
        assert_eq!(
            result_text(Some(0), "\u{feff}方寸\r\n  OCR\r\n".as_bytes().to_vec()).unwrap(),
            "方寸\n  OCR"
        );
        for code in [None, Some(1), Some(2)] {
            assert!(!result_text(code, b"private".to_vec())
                .unwrap_err()
                .contains("private"));
        }
        for bytes in [
            vec![0xff],
            b" \r\n".to_vec(),
            b"ab\0cd".to_vec(),
            vec![b'A'; MAX_TEXT_BYTES + 1],
        ] {
            assert!(result_text(Some(0), bytes).is_err());
        }
    }
}
