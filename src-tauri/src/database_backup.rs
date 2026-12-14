use libsqlite3_sys as sqlite;
use sqlx::sqlite::{SqliteConnectOptions, SqliteOwnedBuf};
use sqlx::{ConnectOptions, Connection, SqliteConnection};
use std::fs::File;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::ipc::{InvokeBody, Request};
use tauri::{Manager, State, WebviewWindow};
use tauri_plugin_sql::{DbInstances, DbPool};

const MIGRATIONS: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");
const INVALID: &str = "备份数据库损坏或缺少方寸数据表，当前资料未被替换";
const INCOMPATIBLE: &str = "备份的数据库版本或迁移记录不兼容，请使用匹配的方寸版本恢复";
const RESTORE_FAILED: &str = "恢复失败，请检查可用空间并关闭其他方寸窗口后重试";
const LEGACY_FAILED: &str = "旧版数据库检查或备份失败，已停止升级，请检查数据目录和可用空间";

#[tauri::command]
pub async fn backup_legacy_database(window: WebviewWindow) -> Result<Option<String>, String> {
    if window.label() != "main" {
        return Err("请在主窗口打开数据库".into());
    }
    // tauri-plugin-sql resolves sqlite:fangcun.db under app_config_dir.
    let dir = window.path().app_config_dir().map_err(|_| LEGACY_FAILED)?;
    backup_legacy(&dir).await.map_err(String::from)
}

async fn backup_legacy(dir: &Path) -> Result<Option<String>, &'static str> {
    let path = dir.join("fangcun.db");
    if !path.try_exists().map_err(|_| LEGACY_FAILED)? {
        return Ok(None);
    }
    let mut db = SqliteConnectOptions::new()
        .filename(&path)
        .read_only(true)
        .connect()
        .await
        .map_err(|_| LEGACY_FAILED)?;
    let legacy: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name IN ('daily_entries','todos'))",
    )
    .fetch_one(&mut db)
    .await
    .map_err(|_| LEGACY_FAILED)?;
    if !legacy {
        return Ok(None);
    }

    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| LEGACY_FAILED)?
        .as_nanos();
    let name = format!("fangcun-before-migration-12-{timestamp}.db");
    let target = dir.join(&name);
    let file = File::create_new(&target).map_err(|_| LEGACY_FAILED)?;
    // Include uncheckpointed WAL data and flush the complete copy before allowing migration 12.
    let snapshot = sqlx::query("VACUUM INTO ?")
        .bind(target.to_str().ok_or(LEGACY_FAILED)?)
        .execute(&mut db)
        .await;
    if snapshot.is_err() || file.sync_all().is_err() {
        let _ = std::fs::remove_file(target);
        return Err(LEGACY_FAILED);
    }
    Ok(Some(name))
}

async fn columns(db: &mut SqliteConnection) -> Result<Vec<(String, String, String)>, &'static str> {
    sqlx::query_as(
        "SELECT m.name, p.name, p.type FROM sqlite_schema m JOIN pragma_table_info(m.name) p
         WHERE m.type = 'table' AND m.name NOT LIKE 'sqlite_%'",
    )
    .fetch_all(db)
    .await
    .map_err(|_| INVALID)
}

async fn prepare_backup(bytes: &[u8]) -> Result<SqliteConnection, &'static str> {
    let mut db = SqliteConnection::connect("sqlite::memory:")
        .await
        .map_err(|_| INVALID)?;
    let copy = SqliteOwnedBuf::try_from(bytes).map_err(|_| INVALID)?;
    db.deserialize(None, copy, false)
        .await
        .map_err(|_| INVALID)?;
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&mut db)
        .await
        .map_err(|_| INVALID)?;
    if integrity != "ok" {
        return Err(INVALID);
    }
    let versions: Vec<i64> =
        sqlx::query_scalar("SELECT version FROM _sqlx_migrations ORDER BY version")
            .fetch_all(&mut db)
            .await
            .map_err(|_| INVALID)?;
    if versions.is_empty()
        || !MIGRATIONS
            .iter()
            .take(versions.len())
            .map(|m| m.version)
            .eq(versions)
    {
        return Err(INCOMPATIBLE);
    }
    // The plugin consumes its migration list on first load. Validate checksums and migrate
    // the private copy now, before a webview reload can expose an older schema.
    MIGRATIONS
        .run_direct(&mut db)
        .await
        .map_err(|_| INCOMPATIBLE)?;
    // A migration record alone cannot prove all tables and columns survived.
    let mut fresh = SqliteConnection::connect("sqlite::memory:")
        .await
        .map_err(|_| INVALID)?;
    MIGRATIONS
        .run_direct(&mut fresh)
        .await
        .map_err(|_| INVALID)?;
    let actual = columns(&mut db).await?;
    if columns(&mut fresh)
        .await?
        .iter()
        .any(|field| !actual.contains(field))
    {
        return Err(INVALID);
    }
    if sqlx::query("PRAGMA foreign_key_check")
        .fetch_optional(&mut db)
        .await
        .map_err(|_| INVALID)?
        .is_some()
    {
        return Err(INVALID);
    }
    Ok(db)
}

async fn restore_into(
    source: &mut SqliteConnection,
    live: &mut SqliteConnection,
) -> Result<(), &'static str> {
    let mut source = source.lock_handle().await.map_err(|_| RESTORE_FAILED)?;
    let mut live = live.lock_handle().await.map_err(|_| RESTORE_FAILED)?;
    // SAFETY: both SQLx handles are exclusively locked until finish. SQLite owns WAL
    // coordination and rolls back an incomplete backup, so no files are removed by hand.
    unsafe {
        let backup = sqlite::sqlite3_backup_init(
            live.as_raw_handle().as_ptr(),
            c"main".as_ptr(),
            source.as_raw_handle().as_ptr(),
            c"main".as_ptr(),
        );
        if backup.is_null() {
            return Err(RESTORE_FAILED);
        }
        let result = sqlite::sqlite3_backup_step(backup, -1);
        let finish = sqlite::sqlite3_backup_finish(backup);
        if result != sqlite::SQLITE_DONE || finish != sqlite::SQLITE_OK {
            return Err(RESTORE_FAILED);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn restore_database(
    window: WebviewWindow,
    request: Request<'_>,
    instances: State<'_, DbInstances>,
) -> Result<(), String> {
    if window.label() != "main" {
        return Err("请在主窗口恢复数据库".into());
    }
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(INVALID.into());
    };
    let mut source = prepare_backup(bytes).await?;
    // Plugin queries take a read lock. Wait for them to finish before restoring.
    let pools = instances.0.write().await;
    let Some(DbPool::Sqlite(pool)) = pools.get("sqlite:fangcun.db") else {
        return Err(RESTORE_FAILED.into());
    };
    let mut live = pool.acquire().await.map_err(|_| RESTORE_FAILED)?;
    restore_into(&mut source, &mut live)
        .await
        .map_err(String::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::migrate::Migrate;
    use sqlx::sqlite::SqliteJournalMode;

    #[tokio::test]
    async fn legacy_snapshot_keeps_journal_and_restores_a_migrated_copy_over_wal() {
        let dir = std::env::temp_dir().join(format!("fangcun-db-test-{}", std::process::id()));
        std::fs::create_dir(&dir).unwrap();
        assert_eq!(backup_legacy(&dir).await, Ok(None));
        let options = SqliteConnectOptions::new()
            .filename(dir.join("fangcun.db"))
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal);
        let mut live = options.connect().await.unwrap();
        live.ensure_migrations_table().await.unwrap();
        for migration in MIGRATIONS.iter().take(8) {
            live.apply(migration).await.unwrap();
        }
        sqlx::query("INSERT INTO settings VALUES ('theme', 'dark')")
            .execute(&mut live)
            .await
            .unwrap();
        sqlx::query("INSERT INTO daily_entries (id,entry_date,content,created_at,updated_at) VALUES ('a','2026-01-01','diary','x','x')")
            .execute(&mut live).await.unwrap();
        sqlx::query("INSERT INTO todos (id,todo_date,content,created_at,updated_at) VALUES ('b','2026-01-01','todo','x','x')")
            .execute(&mut live).await.unwrap();
        let name = backup_legacy(&dir).await.unwrap().unwrap();
        let snapshot = dir.join(name);
        let mut incoming = prepare_backup(&std::fs::read(&snapshot).unwrap())
            .await
            .unwrap();
        MIGRATIONS.run(&mut live).await.unwrap();
        assert_eq!(backup_legacy(&dir).await, Ok(None));
        sqlx::query("UPDATE settings SET value='light'")
            .execute(&mut live)
            .await
            .unwrap();
        restore_into(&mut incoming, &mut live).await.unwrap();
        live.close().await.unwrap();
        let mut reopened = options.connect().await.unwrap();
        let theme: String = sqlx::query_scalar("SELECT value FROM settings WHERE key='theme'")
            .fetch_one(&mut reopened)
            .await
            .unwrap();
        assert_eq!(theme, "dark");
        sqlx::query("SELECT pinned_at FROM bookmarks")
            .execute(&mut reopened)
            .await
            .unwrap();
        reopened.close().await.unwrap();
        let mut original = SqliteConnectOptions::new()
            .filename(snapshot)
            .read_only(true)
            .connect()
            .await
            .unwrap();
        let saved: (String, String) =
            sqlx::query_as("SELECT daily_entries.content,todos.content FROM daily_entries,todos")
                .fetch_one(&mut original)
                .await
                .unwrap();
        assert_eq!(saved, ("diary".into(), "todo".into()));
        original.close().await.unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn rejects_corrupt_unknown_incompatible_and_incomplete_databases() {
        let mut truncated = vec![0; 512];
        truncated[..16].copy_from_slice(b"SQLite format 3\0");
        assert_eq!(prepare_backup(&truncated).await.unwrap_err(), INVALID);
        let mut db = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        db.ensure_migrations_table().await.unwrap();
        assert_eq!(
            prepare_backup(&db.serialize(None).await.unwrap())
                .await
                .unwrap_err(),
            INCOMPATIBLE
        );
        MIGRATIONS.run(&mut db).await.unwrap();
        sqlx::query("PRAGMA foreign_keys = OFF")
            .execute(&mut db)
            .await
            .unwrap();
        for (change, error) in [
            (
                "UPDATE _sqlx_migrations SET version=999 WHERE version=1",
                INCOMPATIBLE,
            ),
            (
                "UPDATE _sqlx_migrations SET checksum=x'ff' WHERE version=1",
                INCOMPATIBLE,
            ),
            ("DROP TABLE prompts", INVALID),
            ("ALTER TABLE skills DROP COLUMN description", INVALID),
            (
                "INSERT INTO prompt_tag_links VALUES ('unknown','missing')",
                INVALID,
            ),
        ] {
            let mut tx = db.begin().await.unwrap();
            sqlx::query(change).execute(&mut *tx).await.unwrap();
            let bytes = tx.serialize(None).await.unwrap();
            tx.rollback().await.unwrap();
            assert_eq!(prepare_backup(&bytes).await.unwrap_err(), error);
        }
    }

    #[tokio::test]
    async fn failed_restore_keeps_existing_database_open_and_unchanged() {
        let mut live = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        MIGRATIONS.run(&mut live).await.unwrap();
        sqlx::query("INSERT INTO settings VALUES ('theme','dark')")
            .execute(&mut live)
            .await
            .unwrap();
        let mut incoming = SqliteConnection::connect("sqlite::memory:").await.unwrap();
        MIGRATIONS.run(&mut incoming).await.unwrap();
        let mut busy = live.begin_with("BEGIN IMMEDIATE").await.unwrap();
        assert_eq!(
            restore_into(&mut incoming, &mut busy).await,
            Err(RESTORE_FAILED)
        );
        busy.rollback().await.unwrap();
        let value: String = sqlx::query_scalar("SELECT value FROM settings WHERE key='theme'")
            .fetch_one(&mut live)
            .await
            .unwrap();
        assert_eq!(value, "dark");
    }
}
