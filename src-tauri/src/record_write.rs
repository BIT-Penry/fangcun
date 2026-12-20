use reqwest::Url;
use serde::{Deserialize, Serialize};
use sqlx::{types::Json, SqliteConnection, SqlitePool};
use tauri::{State, WebviewWindow};
use tauri_plugin_sql::{DbInstances, DbPool};
use tokio::sync::RwLockReadGuard;

mod bookmark_batch;
use bookmark_batch::{BookmarkImport, ImportResult};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct RecordWrite {
    id: String,
    mode: Mode,
    timestamp: String,
    tags: Vec<NamedId>,
    data: Record,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Create,
    Update,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NamedId {
    id: String,
    name: String,
}

#[derive(Deserialize, Serialize)]
struct Resource {
    path: String,
    kind: String,
    size: u64,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Record {
    Bookmark {
        url: String,
        normalized_url: String,
        title: String,
        description: String,
        favicon_url: Option<String>,
        folders: Vec<NamedId>,
    },
    Prompt {
        title: String,
        content: String,
        notes: String,
        is_favorite: bool,
    },
    Skill {
        name: String,
        description: String,
        content: String,
        notes: String,
        source_name: String,
        package_type: String,
        package_data: Option<Vec<u8>>,
        cover_data_url: Option<String>,
        is_favorite: bool,
        compatibility: Vec<String>,
        resources: Vec<Resource>,
    },
}

const FAILED: &str = "资料未能保存，请检查可用空间并重试";
const BUSY: &str = "资料库正忙，请稍后重试";
const INVALID: SaveError = SaveError("资料内容不完整，请检查后重试");

#[derive(Debug)]
struct SaveError(&'static str);

impl From<sqlx::Error> for SaveError {
    fn from(error: sqlx::Error) -> Self {
        if matches!(error, sqlx::Error::PoolTimedOut) {
            return Self(BUSY);
        }
        if let Some(db) = error.as_database_error() {
            if db.is_unique_violation() && db.message().contains("bookmarks.normalized_url") {
                return Self("duplicate-bookmark");
            }
            // Extended SQLite result codes keep the primary result in the low byte.
            if let Some(code) = db.code().and_then(|code| code.parse::<i32>().ok()) {
                if matches!(
                    code & 0xff,
                    libsqlite3_sys::SQLITE_BUSY | libsqlite3_sys::SQLITE_LOCKED
                ) {
                    return Self(BUSY);
                }
            }
        }
        Self(FAILED)
    }
}

async fn main_pool<'a>(
    window: &WebviewWindow,
    instances: &'a DbInstances,
) -> Result<RwLockReadGuard<'a, SqlitePool>, &'static str> {
    if window.label() != "main" {
        return Err("请在方寸主窗口保存资料");
    }
    // Keep the plugin read lock until commit. A restore takes the write lock.
    RwLockReadGuard::try_map(instances.0.read().await, |pools| {
        match pools.get("sqlite:fangcun.db") {
            Some(DbPool::Sqlite(pool)) => Some(pool),
            _ => None,
        }
    })
    .map_err(|_| "资料库尚未打开，请重新打开方寸")
}

#[tauri::command]
pub(crate) async fn write_record(
    window: WebviewWindow,
    instances: State<'_, DbInstances>,
    request: RecordWrite,
) -> Result<(), &'static str> {
    let pool = main_pool(&window, &instances).await?;
    save(&pool, request).await.map_err(|error| error.0)
}

#[tauri::command]
pub(crate) async fn delete_bookmark_folder(
    window: WebviewWindow,
    instances: State<'_, DbInstances>,
    id: String,
) -> Result<usize, &'static str> {
    let pool = main_pool(&window, &instances).await?;
    bookmark_batch::delete_folder(&pool, &id)
        .await
        .map_err(|error| error.0)
}

#[tauri::command]
pub(crate) async fn import_bookmarks(
    window: WebviewWindow,
    instances: State<'_, DbInstances>,
    request: BookmarkImport,
) -> Result<ImportResult, &'static str> {
    let pool = main_pool(&window, &instances).await?;
    bookmark_batch::import(&pool, request)
        .await
        .map_err(|error| error.0)
}

fn validate_bookmark_url(url: &str, normalized: &str) -> Result<(), SaveError> {
    let mut canonical = Url::parse(url).map_err(|_| INVALID)?;
    canonical.set_fragment(None);
    // Some WebViews escape a caret in the path while this version of url leaves it literal.
    // Match either serialization without decoding delimiters or rewriting query parameters.
    if canonical.as_str() != normalized && canonical.path().contains('^') {
        canonical.set_path(&canonical.path().replace('^', "%5E"));
    }
    if !matches!(canonical.scheme(), "http" | "https") || canonical.as_str() != normalized {
        return Err(SaveError("请检查网页地址"));
    }
    Ok(())
}

async fn insert_folder(
    db: &mut SqliteConnection,
    folder: NamedId,
    parent: Option<&str>,
    timestamp: &str,
) -> Result<String, SaveError> {
    let created = sqlx::query(
        "INSERT INTO bookmark_folders(id,parent_id,name,sort_order,created_at,updated_at)
         VALUES (?1,?2,?3,0,?4,?4)",
    )
    .bind(&folder.id)
    .bind(parent)
    .bind(folder.name)
    .bind(timestamp)
    .execute(db)
    .await?;
    if created.rows_affected() != 1 {
        return Err(SaveError(FAILED));
    }
    Ok(folder.id)
}

async fn resolve_folders(
    db: &mut SqliteConnection,
    folders: Vec<NamedId>,
    timestamp: &str,
) -> Result<Option<String>, SaveError> {
    let mut parent: Option<String> = None;
    for folder in folders {
        if folder.name.trim().is_empty() || folder.id.is_empty() {
            return Err(INVALID);
        }
        let existing = sqlx::query_scalar::<_, String>(
            "SELECT id FROM bookmark_folders WHERE name = ? COLLATE NOCASE AND parent_id IS ? LIMIT 1",
        )
        .bind(&folder.name)
        .bind(&parent)
        .fetch_optional(&mut *db)
        .await?;
        if let Some(id) = existing {
            parent = Some(id);
        } else {
            parent = Some(insert_folder(db, folder, parent.as_deref(), timestamp).await?);
        }
    }
    Ok(parent)
}

async fn save(pool: &SqlitePool, request: RecordWrite) -> Result<(), SaveError> {
    let RecordWrite {
        id,
        mode,
        timestamp,
        tags,
        data,
    } = request;
    if id.trim().is_empty() || timestamp.trim().is_empty() {
        return Err(INVALID);
    }
    // Serialize folder lookup + creation as well as the record and its labels.
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let (table, missing, result) = match data {
        Record::Bookmark {
            url,
            normalized_url,
            title,
            description,
            favicon_url,
            folders,
        } => {
            validate_bookmark_url(&url, &normalized_url)?;
            let folder = resolve_folders(&mut tx, folders, &timestamp).await?;
            let query = match mode {
                Mode::Create => "INSERT INTO bookmarks(id,url,normalized_url,title,description,favicon_url,folder_id,created_at,updated_at)
                                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?8)",
                Mode::Update => "UPDATE bookmarks SET url=?2,normalized_url=?3,title=?4,description=?5,
                                 favicon_url=?6,folder_id=?7,updated_at=?8 WHERE id=?1",
            };
            let result = sqlx::query(query)
                .bind(&id)
                .bind(url)
                .bind(normalized_url)
                .bind(title)
                .bind(description)
                .bind(favicon_url)
                .bind(folder)
                .bind(&timestamp)
                .execute(&mut *tx)
                .await?;
            ("bookmark", "要编辑的书签不存在", result)
        }
        Record::Prompt {
            title,
            content,
            notes,
            is_favorite,
        } => {
            if content.trim().is_empty() {
                return Err(SaveError("提示词正文不能为空"));
            }
            let query = match mode {
                Mode::Create => "INSERT INTO prompts(id,title,content,notes,is_favorite,created_at,updated_at)
                                 VALUES (?1,?2,?3,?4,?5,?6,?6)",
                Mode::Update => "UPDATE prompts SET title=?2,content=?3,notes=?4,is_favorite=?5,updated_at=?6 WHERE id=?1",
            };
            let result = sqlx::query(query)
                .bind(&id)
                .bind(title)
                .bind(content)
                .bind(notes)
                .bind(is_favorite)
                .bind(&timestamp)
                .execute(&mut *tx)
                .await?;
            ("prompt", "要编辑的提示词不存在", result)
        }
        Record::Skill {
            name,
            description,
            content,
            notes,
            source_name,
            package_type,
            package_data,
            cover_data_url,
            is_favorite,
            compatibility,
            resources,
        } => {
            if name.trim().is_empty()
                || content.trim().is_empty()
                || !matches!(package_type.as_str(), "markdown" | "zip")
            {
                return Err(INVALID);
            }
            let query = match mode {
                Mode::Create => "INSERT INTO skills(id,name,description,content,notes,source_name,package_type,package_data,
                                 cover_data_url,is_favorite,compatibility_json,resources_json,created_at,updated_at)
                                 VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?13)",
                Mode::Update => "UPDATE skills SET name=?2,description=?3,content=?4,notes=?5,source_name=?6,
                                 package_type=?7,package_data=?8,cover_data_url=?9,is_favorite=?10,
                                 compatibility_json=?11,resources_json=?12,updated_at=?13 WHERE id=?1",
            };
            let result = sqlx::query(query)
                .bind(&id)
                .bind(name)
                .bind(description)
                .bind(content)
                .bind(notes)
                .bind(source_name)
                .bind(package_type)
                .bind(package_data)
                .bind(cover_data_url)
                .bind(is_favorite)
                .bind(Json(compatibility))
                .bind(Json(resources))
                .bind(&timestamp)
                .execute(&mut *tx)
                .await?;
            ("skill", "要编辑的 Skill 不存在", result)
        }
    };
    if result.rows_affected() != 1 {
        return Err(SaveError(missing));
    }

    // Table prefixes come exclusively from the three match arms above.
    sqlx::query(&format!("DELETE FROM {table}_tag_links WHERE {table}_id=?"))
        .bind(&id)
        .execute(&mut *tx)
        .await?;
    let insert = format!(
        "INSERT INTO {table}_tags(id,name,created_at,updated_at)
                          VALUES (?1,?2,?3,?3) ON CONFLICT(name) DO NOTHING"
    );
    let link = format!(
        "INSERT INTO {table}_tag_links({table}_id,tag_id)
                        SELECT ?,id FROM {table}_tags WHERE name=? COLLATE NOCASE"
    );
    for tag in tags {
        if tag.id.is_empty() || tag.name.trim().is_empty() {
            return Err(INVALID);
        }
        sqlx::query(&insert)
            .bind(tag.id)
            .bind(&tag.name)
            .bind(&timestamp)
            .execute(&mut *tx)
            .await?;
        let saved = sqlx::query(&link)
            .bind(&id)
            .bind(tag.name)
            .execute(&mut *tx)
            .await?;
        if saved.rows_affected() != 1 {
            return Err(SaveError("标签未能保存，请重试"));
        }
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod bookmark_batch_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use sqlx::sqlite::SqlitePoolOptions;

    pub(super) async fn isolated_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        pool
    }

    fn payload(kind: &str, mode: &str, title: &str) -> Value {
        let data = match kind {
            "bookmark" => json!({
                "kind": kind, "url": "HTTPS://Example.com:443#intro", "normalizedUrl": "https://example.com/",
                "title": title, "description": "简介", "faviconUrl": null,
                "folders": [{"id":"parent","name":"研究"}, {"id":title,"name":title}]
            }),
            "prompt" => json!({
                "kind": kind, "title": title, "content": "A\nB", "notes": "备注", "isFavorite": true
            }),
            "skill" => json!({
                "kind": kind, "name": title, "description": "简介", "content": "# Skill",
                "notes": "备注", "sourceName": "original.zip", "packageType": "zip",
                "packageData": [0, 128, 255], "coverDataUrl": null, "isFavorite": true,
                "compatibility": ["Codex"], "resources": [{"path":"test","size":3,"kind":"asset"}]
            }),
            _ => unreachable!(),
        };
        json!({
            "mode": mode, "id": "entry", "timestamp": "2026-12-19T12:00:00.000Z",
            "tags": [{"id":"old","name":"原标签"}], "data":data
        })
    }

    async fn write(pool: &SqlitePool, payload: &Value) -> Result<(), &'static str> {
        save(pool, serde_json::from_value(payload.clone()).unwrap())
            .await
            .map_err(|err| err.0)
    }

    pub(super) async fn count(pool: &SqlitePool, table: &str) -> i64 {
        sqlx::query_scalar(&format!("SELECT count(*) FROM {table}"))
            .fetch_one(pool)
            .await
            .unwrap()
    }

    #[tokio::test]
    async fn second_link_failure_rolls_back_creation_and_edit_for_all_libraries() {
        for (kind, field) in [
            ("bookmark", "title"),
            ("prompt", "title"),
            ("skill", "name"),
        ] {
            let pool = isolated_pool().await;
            sqlx::query(&format!(
                "CREATE TRIGGER reject_second BEFORE INSERT ON {kind}_tag_links
                 WHEN NEW.tag_id='second' BEGIN SELECT RAISE(ABORT,'test failure'); END"
            ))
            .execute(&pool)
            .await
            .unwrap();
            let mut incoming = payload(kind, "create", "after");
            incoming["tags"] =
                json!([{"id":"first","name":"临时"}, {"id":"second","name":"新标签"}]);
            assert_eq!(write(&pool, &incoming).await, Err(FAILED));
            assert_eq!(count(&pool, &format!("{kind}s")).await, 0);
            assert_eq!(count(&pool, &format!("{kind}_tags")).await, 0);
            assert_eq!(count(&pool, "bookmark_folders").await, 0);

            write(&pool, &payload(kind, "create", "before"))
                .await
                .unwrap();
            incoming["mode"] = json!("update");
            incoming["timestamp"] = json!("2026-12-20T12:00:00.000Z");
            if kind == "skill" {
                incoming["data"]["packageData"] = json!([42]);
            }
            assert_eq!(write(&pool, &incoming).await, Err(FAILED));
            let query = format!(
                "SELECT r.{field},t.name,r.updated_at FROM {kind}s r
                 JOIN {kind}_tag_links l ON l.{kind}_id=r.id
                 JOIN {kind}_tags t ON l.tag_id=t.id ORDER BY t.id"
            );
            let rows: Vec<(String, String, String)> =
                sqlx::query_as(&query).fetch_all(&pool).await.unwrap();
            assert_eq!(
                rows,
                [(
                    "before".into(),
                    "原标签".into(),
                    "2026-12-19T12:00:00.000Z".into()
                )]
            );
            assert_eq!(count(&pool, &format!("{kind}_tags")).await, 1);
            if kind == "bookmark" {
                let path: (String, String) = sqlx::query_as(
                    "SELECT child.name,parent.name FROM bookmarks b
                     JOIN bookmark_folders child ON b.folder_id=child.id
                     JOIN bookmark_folders parent ON child.parent_id=parent.id",
                )
                .fetch_one(&pool)
                .await
                .unwrap();
                assert_eq!(path, ("before".into(), "研究".into()));
                assert_eq!(count(&pool, "bookmark_folders").await, 2);
            } else if kind == "skill" {
                let blob: Vec<u8> = sqlx::query_scalar("SELECT package_data FROM skills")
                    .fetch_one(&pool)
                    .await
                    .unwrap();
                assert_eq!(blob, [0, 128, 255]);
            }

            sqlx::query("DROP TRIGGER reject_second")
                .execute(&pool)
                .await
                .unwrap();
            write(&pool, &incoming).await.unwrap();
            let rows: Vec<(String, String, String)> =
                sqlx::query_as(&query).fetch_all(&pool).await.unwrap();
            assert_eq!(
                rows,
                [
                    (
                        "after".into(),
                        "临时".into(),
                        "2026-12-20T12:00:00.000Z".into()
                    ),
                    (
                        "after".into(),
                        "新标签".into(),
                        "2026-12-20T12:00:00.000Z".into()
                    ),
                ]
            );
            assert_eq!(count(&pool, &format!("{kind}s")).await, 1);
            assert_eq!(count(&pool, "pragma_foreign_key_check").await, 0);
            incoming["tags"] = json!([]);
            write(&pool, &incoming).await.unwrap();
            assert_eq!(count(&pool, &format!("{kind}_tag_links")).await, 0);
        }
    }

    #[tokio::test]
    async fn missing_updates_do_not_create_records_folders_or_tags() {
        let pool = isolated_pool().await;
        for (kind, error) in [
            ("bookmark", "要编辑的书签不存在"),
            ("prompt", "要编辑的提示词不存在"),
            ("skill", "要编辑的 Skill 不存在"),
        ] {
            assert_eq!(
                write(&pool, &payload(kind, "update", "new")).await,
                Err(error)
            );
            assert_eq!(count(&pool, &format!("{kind}s")).await, 0);
            assert_eq!(count(&pool, &format!("{kind}_tags")).await, 0);
        }
        assert_eq!(count(&pool, "bookmark_folders").await, 0);
    }

    #[tokio::test]
    async fn busy_pool_leaves_the_record_intact_and_allows_retry() {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .acquire_timeout(std::time::Duration::from_millis(500))
            .connect("sqlite::memory:")
            .await
            .unwrap();
        sqlx::migrate!("./migrations").run(&pool).await.unwrap();
        write(&pool, &payload("prompt", "create", "before"))
            .await
            .unwrap();
        let mut locked = pool.begin().await.unwrap();
        let edit = payload("prompt", "update", "after");
        assert_eq!(write(&pool, &edit).await, Err(BUSY));
        let title: String = sqlx::query_scalar("SELECT title FROM prompts")
            .fetch_one(&mut *locked)
            .await
            .unwrap();
        assert_eq!(title, "before");
        locked.rollback().await.unwrap();
        write(&pool, &edit).await.unwrap();
        let title: String = sqlx::query_scalar("SELECT title FROM prompts")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(title, "after");
    }

    #[tokio::test]
    async fn duplicate_urls_keep_original_folder_pin_and_tag_identity() {
        let pool = isolated_pool().await;
        let mut item = payload("bookmark", "create", "Docs");
        item["tags"][0]["name"] = json!("API");
        write(&pool, &item).await.unwrap();
        sqlx::query("UPDATE bookmarks SET pinned_at='pin'")
            .execute(&pool)
            .await
            .unwrap();
        let mut duplicate = payload("bookmark", "create", "Extra");
        duplicate["id"] = json!("duplicate");
        assert_eq!(write(&pool, &duplicate).await, Err("duplicate-bookmark"));
        item["mode"] = json!("update");
        item["data"]["folders"][1] = json!({"id":"replacement", "name":"docs"});
        item["tags"] = json!([{"id":"new-tag","name":"api"}]);
        write(&pool, &item).await.unwrap();
        assert_eq!(count(&pool, "bookmark_folders").await, 2);
        assert_eq!(count(&pool, "bookmark_tags").await, 1);
        let found: (String, String, String) = sqlx::query_as(
            "SELECT b.folder_id,b.pinned_at,l.tag_id FROM bookmarks b JOIN bookmark_tag_links l ON l.bookmark_id=b.id"
        ).fetch_one(&pool).await.unwrap();
        assert_eq!(found, ("Docs".into(), "pin".into(), "old".into()));
    }

    #[tokio::test]
    async fn keeps_structured_skill_metadata_and_rejects_bad_values_before_mutation() {
        let pool = isolated_pool().await;
        let mut skill = payload("skill", "create", "Research");
        write(&pool, &skill).await.unwrap();
        let (compat, resources, favorite): (String, String, bool) =
            sqlx::query_as("SELECT compatibility_json,resources_json,is_favorite FROM skills")
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&compat).unwrap(),
            skill["data"]["compatibility"]
        );
        assert_eq!(
            serde_json::from_str::<Value>(&resources).unwrap(),
            skill["data"]["resources"]
        );
        assert!(favorite);
        skill["data"]["packageData"] = json!([256]);
        assert!(serde_json::from_value::<RecordWrite>(skill).is_err());
        let mut bad = payload("prompt", "create", "text");
        bad["data"]["content"] = json!("   ");
        assert_eq!(write(&pool, &bad).await, Err("提示词正文不能为空"));
        assert_eq!(count(&pool, "prompts").await, 0);
        bad["query"] = json!("unexpected field");
        assert!(serde_json::from_value::<RecordWrite>(bad).is_err());
        let mut bookmark = payload("bookmark", "create", "text");
        bookmark["data"]["normalizedUrl"] = json!("https://different.example/");
        assert_eq!(write(&pool, &bookmark).await, Err("请检查网页地址"));
        assert_eq!(count(&pool, "bookmark_folders").await, 0);
    }
}
