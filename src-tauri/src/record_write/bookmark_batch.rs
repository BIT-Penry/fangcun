use super::{insert_folder, validate_bookmark_url, NamedId, SaveError, FAILED, INVALID};
use serde::{Deserialize, Serialize};
use sqlx::{QueryBuilder, Sqlite, SqliteConnection, SqlitePool};
use std::collections::HashMap;

// Only the number of bind parameters per statement is bounded, not the import.
const CHUNK: usize = 400;

fn bind_list<'a>(
    prefix: &'static str,
    values: impl Iterator<Item = &'a str>,
) -> QueryBuilder<'a, Sqlite> {
    let mut query = QueryBuilder::new(prefix);
    let mut params = query.separated(",");
    for value in values {
        params.push_bind(value);
    }
    query.push(")");
    query
}

pub(super) async fn delete_folder(pool: &SqlitePool, id: &str) -> Result<usize, SaveError> {
    if id.is_empty() {
        return Err(INVALID);
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    // Folder and tag-link cascades are part of the deletion contract.
    if sqlx::query_scalar::<_, i64>("PRAGMA foreign_keys")
        .fetch_one(&mut *tx)
        .await?
        != 1
    {
        return Err(SaveError("资料库未启用关联保护，未删除文件夹"));
    }
    // ON DELETE SET NULL clears folder_id, so collect the affected IDs first.
    let ids: Vec<String> = sqlx::query_scalar(
        "WITH RECURSIVE descendants(id) AS (
             SELECT id FROM bookmark_folders WHERE id = ?
             UNION SELECT f.id FROM bookmark_folders f JOIN descendants d ON f.parent_id = d.id
         ) SELECT id FROM bookmarks WHERE folder_id IN (SELECT id FROM descendants)",
    )
    .bind(id)
    .fetch_all(&mut *tx)
    .await?;
    let removed = sqlx::query("DELETE FROM bookmark_folders WHERE id = ?")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    if removed.rows_affected() != 1 {
        return Err(SaveError("要删除的文件夹不存在"));
    }
    for batch in ids.chunks(CHUNK) {
        let removed = bind_list(
            "DELETE FROM bookmarks WHERE id IN (",
            batch.iter().map(String::as_str),
        )
        .build()
        .execute(&mut *tx)
        .await?;
        if removed.rows_affected() != batch.len() as u64 {
            return Err(SaveError("书签未能完整删除，文件夹已保留"));
        }
    }
    tx.commit().await?;
    Ok(ids.len())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct BookmarkImport {
    timestamp: String,
    strategy: Strategy,
    bookmarks: Vec<ImportedBookmark>,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Strategy {
    Skip,
    Fill,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ImportedBookmark {
    id: String,
    url: String,
    normalized_url: String,
    title: String,
    folders: Vec<NamedId>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ImportResult {
    imported_count: usize,
    updated_count: usize,
    skipped_count: usize,
    enrichment_targets: Vec<EnrichmentTarget>,
}

#[derive(Debug, Serialize)]
struct EnrichmentTarget {
    id: String,
    url: String,
}

type FolderIndex = HashMap<(Option<String>, String), String>;

async fn ensure_path(
    db: &mut SqliteConnection,
    index: &mut FolderIndex,
    path: Vec<NamedId>,
    timestamp: &str,
) -> Result<Option<String>, SaveError> {
    let mut parent = None;
    for folder in path {
        if folder.id.is_empty() || folder.name.trim().is_empty() {
            return Err(INVALID);
        }
        // Imports match names by Unicode lowercase within the same parent.
        let key = (parent.clone(), folder.name.to_lowercase());
        if let Some(id) = index.get(&key) {
            parent = Some(id.clone());
            continue;
        }
        let id = insert_folder(db, folder, parent.as_deref(), timestamp).await?;
        index.insert(key, id.clone());
        parent = Some(id);
    }
    Ok(parent)
}

pub(super) async fn import(
    pool: &SqlitePool,
    request: BookmarkImport,
) -> Result<ImportResult, SaveError> {
    let BookmarkImport {
        timestamp,
        strategy,
        bookmarks,
    } = request;
    if timestamp.trim().is_empty() {
        return Err(INVALID);
    }
    for row in &bookmarks {
        if row.id.is_empty() {
            return Err(INVALID);
        }
        validate_bookmark_url(&row.url, &row.normalized_url)?;
    }
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await?;
    let mut result = ImportResult::default();
    // Recheck the preview under the writer lock. Another save may have run since preview.
    let mut existing = HashMap::new();
    for batch in bookmarks.chunks(CHUNK) {
        let rows = bind_list(
            "SELECT normalized_url,id,description,favicon_url FROM bookmarks WHERE normalized_url IN (",
            batch.iter().map(|b| b.normalized_url.as_str()),
        )
        .build_query_as::<(String, String, String, Option<String>)>()
        .fetch_all(&mut *tx)
        .await?;
        for (url, id, description, icon) in rows {
            let needs_metadata =
                description.trim().is_empty() || icon.as_deref().unwrap_or("").is_empty();
            existing.insert(url, (id, needs_metadata));
        }
    }
    let mut folders: FolderIndex = sqlx::query_as::<_, (String, Option<String>, String)>(
        "SELECT id,parent_id,name FROM bookmark_folders",
    )
    .fetch_all(&mut *tx)
    .await?
    .into_iter()
    .map(|(id, parent, name)| ((parent, name.to_lowercase()), id))
    .collect();
    for row in bookmarks {
        let found = existing.get(&row.normalized_url);
        if found.is_some() && matches!(strategy, Strategy::Skip) {
            result.skipped_count += 1;
            continue;
        }
        let folder_id = ensure_path(&mut tx, &mut folders, row.folders, &timestamp).await?;
        let (saved, target) = if let Some((id, needs_metadata)) = found {
            let saved = sqlx::query(
                "UPDATE bookmarks SET title=CASE WHEN TRIM(title)='' THEN ?1 ELSE title END,
                 folder_id=COALESCE(folder_id, ?2), updated_at=?3 WHERE id=?4",
            )
            .bind(row.title)
            .bind(folder_id)
            .bind(&timestamp)
            .bind(id)
            .execute(&mut *tx)
            .await?;
            result.updated_count += 1;
            (saved, needs_metadata.then(|| id.clone()))
        } else {
            let saved = sqlx::query(
                "INSERT INTO bookmarks(id,url,normalized_url,title,description,favicon_url,folder_id,created_at,updated_at)
                 VALUES (?1,?2,?3,?4,'',NULL,?5,?6,?6)",
            )
            .bind(&row.id)
            .bind(&row.url)
            .bind(row.normalized_url)
            .bind(row.title)
            .bind(folder_id)
            .bind(&timestamp)
            .execute(&mut *tx)
            .await?;
            result.imported_count += 1;
            (saved, Some(row.id))
        };
        if saved.rows_affected() != 1 {
            return Err(SaveError(FAILED));
        }
        if let Some(id) = target {
            result
                .enrichment_targets
                .push(EnrichmentTarget { id, url: row.url });
        }
    }
    tx.commit().await?;
    Ok(result)
}
