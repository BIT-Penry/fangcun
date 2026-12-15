use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::ptr::{null, null_mut};
use tempfile::NamedTempFile;
use windows_sys::Win32::Foundation::LocalFree;
use windows_sys::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};

const SAVE_ERROR: &str = "无法保存加密的 AI 配置，请检查应用目录和磁盘空间";
const READ_ERROR: &str = "无法读取 AI 配置，请检查文件和当前 Windows 用户";

fn path(account: &str) -> Result<PathBuf, String> {
    // LocalAppData stays on this machine, outside the SQLite backup directory.
    dirs::data_local_dir()
        .map(|dir| {
            dir.join(super::KEYCHAIN_SERVICE)
                .join(format!("{account}.dpapi"))
        })
        .ok_or_else(|| "无法定位本机应用目录".into())
}

fn crypt(bytes: &[u8], protect: bool) -> Result<Vec<u8>, String> {
    let error = if protect {
        "无法用当前 Windows 用户加密 AI 配置"
    } else {
        READ_ERROR
    };
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len().try_into().map_err(|_| error)?,
        pbData: bytes.as_ptr().cast_mut(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // SAFETY: DPAPI borrows the input for this call and allocates the output with LocalAlloc.
    // No machine-wide flag: protection is scoped to the current user.
    unsafe {
        let ok = if protect {
            CryptProtectData(
                &input,
                null(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                null_mut(),
                null(),
                null(),
                null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 || output.pbData.is_null() {
            return Err(error.into());
        }
        let buffer = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = buffer.to_vec();
        if !protect {
            buffer.fill(0);
        }
        LocalFree(output.pbData.cast());
        Ok(result)
    }
}

fn read(path: &Path) -> Result<Option<String>, String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(READ_ERROR.into()),
    };
    String::from_utf8(crypt(&bytes, false)?)
        .map(Some)
        .map_err(|_| READ_ERROR.into())
}

fn write(path: &Path, value: &str) -> Result<(), String> {
    let encrypted = crypt(value.as_bytes(), true)?;
    let dir = path.parent().ok_or(SAVE_ERROR)?;
    fs::create_dir_all(dir).map_err(|_| SAVE_ERROR)?;
    // Keep the previous collection until the entire encrypted replacement is ready.
    let mut file = NamedTempFile::new_in(dir).map_err(|_| SAVE_ERROR)?;
    file.write_all(&encrypted).map_err(|_| SAVE_ERROR)?;
    file.as_file().sync_all().map_err(|_| SAVE_ERROR)?;
    file.persist(path).map_err(|_| SAVE_ERROR)?;
    Ok(())
}

fn remove(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(()),
        Err(_) => Err("无法删除加密的 AI 配置".into()),
    }
}

pub(super) fn read_password(account: &str) -> Result<Option<String>, String> {
    read(&path(account)?)
}

pub(super) fn write_password(account: &str, value: &str) -> Result<(), String> {
    write(&path(account)?, value)
}

pub(super) fn delete_password(account: &str) -> Result<(), String> {
    remove(&path(account)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encrypted_profiles_survive_replacement_and_delete() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("方寸").join("profiles.dpapi");
        assert!(read(&path).unwrap().is_none());
        let marker = "test-data-only".repeat(210);
        let entry = serde_json::json!({"provider":"custom","displayName":"示例","model":"test",
            "baseUrl":"https://example.invalid","apiKey":marker});
        let value = serde_json::json!({"active":"a","services":{"a":entry,"b":entry}}).to_string();
        write(&path, &value).unwrap();
        let bytes = fs::read(&path).unwrap();
        assert!(!bytes
            .windows(marker.len())
            .any(|chunk| chunk == marker.as_bytes()));
        let raw = read(&path).unwrap().unwrap();
        let profiles = super::super::decode_profiles(&raw).unwrap();
        assert_eq!(profiles.services.len(), 2);
        assert!(profiles.selected(None).unwrap().api_key == marker);
        assert!(!serde_json::to_string(&profiles.settings(true))
            .unwrap()
            .contains(&marker));
        write(&path, "replacement").unwrap();
        assert_eq!(read(&path).unwrap().as_deref(), Some("replacement"));
        fs::write(&path, b"invalid DPAPI data").unwrap();
        assert!(read(&path).is_err());
        remove(&path).unwrap();
        remove(&path).unwrap();
        assert!(read(&path).unwrap().is_none());
    }
}
