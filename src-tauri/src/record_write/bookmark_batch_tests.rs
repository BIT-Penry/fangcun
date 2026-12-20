use super::bookmark_batch::{delete_folder, import, BookmarkImport};
use super::tests::{count, isolated_pool};
use super::FAILED;
use serde_json::{json, Value};
use sqlx::SqlitePool;

fn request(size: usize, strategy: &str) -> Value {
    let bookmarks: Vec<Value> = (1..=size)
        .map(|i| {
            let parent = if i == 1 { "Étude" } else { "étude" };
            json!({
                "id": format!("id{i}"), "title": format!("项目{i}"),
                "url": format!("HTTPS://Example.org:443/{i}#notes"),
                "normalizedUrl": format!("https://example.org/{i}"),
                "folders": [
                    {"id": format!("root{i}"),"name": parent},
                    {"id": format!("sub{i}"),"name":"论文"}
                ]
            })
        })
        .collect();
    json!({ "strategy": strategy, "timestamp": "now", "bookmarks": bookmarks })
}

async fn run(pool: &SqlitePool, input: &Value) -> Result<Value, &'static str> {
    let result = import(pool, serde_json::from_value(input.clone()).unwrap())
        .await
        .map_err(|e| e.0)?;
    Ok(serde_json::to_value(result).unwrap())
}

async fn setup(pool: &SqlitePool, sql: &str) {
    sqlx::raw_sql(sql).execute(pool).await.unwrap();
}

#[tokio::test]
async fn branch_delete_restores_folders_records_and_links_then_retries() {
    let pool = isolated_pool().await;
    run(&pool, &request(3, "skip")).await.unwrap();
    setup(
        &pool,
        "
        INSERT INTO bookmark_folders VALUES ('other',NULL,'其他',0,'t','t');
        INSERT INTO bookmarks(id,url,normalized_url,title,folder_id,created_at,updated_at)
          VALUES ('keep','https://keep.org','https://keep.org/','其他','other','t','t');
        INSERT INTO bookmark_tags(id,name,created_at,updated_at) VALUES ('tag','论文','t','t');
        INSERT INTO bookmark_tag_links VALUES ('id1','tag'), ('keep','tag');
        UPDATE bookmarks SET pinned_at='pin' WHERE id='id1';
        CREATE TRIGGER fail_delete BEFORE DELETE ON bookmarks WHEN OLD.folder_id IS NULL
          BEGIN SELECT RAISE(ABORT,'after folder deletion'); END;
    ",
    )
    .await;
    assert_eq!(delete_folder(&pool, "root1").await.unwrap_err().0, FAILED);
    assert_eq!(count(&pool, "bookmark_folders").await, 3);
    assert_eq!(count(&pool, "bookmarks WHERE folder_id='sub1'").await, 3);
    assert_eq!(count(&pool, "bookmarks WHERE pinned_at='pin'").await, 1);
    assert_eq!(count(&pool, "bookmark_tag_links").await, 2);
    assert_eq!(count(&pool, "pragma_foreign_key_check").await, 0);
    setup(&pool, "DROP TRIGGER fail_delete").await;
    assert_eq!(delete_folder(&pool, "root1").await.unwrap(), 3);
    assert_eq!(count(&pool, "bookmark_folders").await, 1);
    assert_eq!(count(&pool, "bookmarks").await, 1);
    assert_eq!(
        count(&pool, "bookmark_tag_links WHERE bookmark_id='keep'").await,
        1
    );
    assert_eq!(count(&pool, "bookmark_tag_links").await, 1);
    assert_eq!(count(&pool, "pragma_foreign_key_check").await, 0);
    assert_eq!(
        delete_folder(&pool, "root1").await.unwrap_err().0,
        "要删除的文件夹不存在"
    );
}

#[tokio::test]
async fn empty_branch_delete_requires_foreign_key_cascades() {
    let pool = isolated_pool().await;
    setup(&pool, "
        INSERT INTO bookmark_folders VALUES ('root',NULL,'研究',0,'t','t'),('child','root','论文',0,'t','t');
        PRAGMA foreign_keys = OFF;
    ").await;
    assert!(delete_folder(&pool, "root").await.is_err());
    assert_eq!(count(&pool, "bookmark_folders").await, 2);
    setup(&pool, "PRAGMA foreign_keys = ON").await;
    assert_eq!(delete_folder(&pool, "root").await.unwrap(), 0);
    assert_eq!(count(&pool, "bookmark_folders").await, 0);
}

#[tokio::test]
async fn failed_third_import_rolls_back_both_strategies_even_when_compensating_deletes_are_blocked()
{
    for strategy in ["skip", "fill"] {
        let pool = isolated_pool().await;
        let input = request(3, strategy);
        let fill = strategy == "fill";
        if fill {
            setup(&pool,"
                INSERT INTO bookmarks(id,url,normalized_url,title,pinned_at,created_at,updated_at)
                  VALUES ('original','https://example.org/1','https://example.org/1','  ','pin','t','old');
                INSERT INTO bookmark_tags(id,name,created_at,updated_at) VALUES ('tag','论文','t','t');
                INSERT INTO bookmark_tag_links VALUES ('original','tag');
            ").await;
        }
        setup(
            &pool,
            "
            CREATE TRIGGER fail_import BEFORE INSERT ON bookmarks WHEN NEW.title='项目3'
              BEGIN SELECT RAISE(ABORT,'failed third row'); END;
            CREATE TRIGGER block_delete BEFORE DELETE ON bookmarks
              BEGIN SELECT RAISE(ABORT,'compensation failed'); END;
        ",
        )
        .await;
        assert_eq!(run(&pool, &input).await, Err(FAILED));
        assert_eq!(count(&pool, "bookmarks").await, i64::from(fill));
        assert_eq!(count(&pool, "bookmark_folders").await, 0);
        if fill {
            assert_eq!(count(&pool, "bookmarks WHERE id='original' AND title='  ' AND folder_id IS NULL AND updated_at='old' AND pinned_at='pin'").await,1);
            assert_eq!(
                count(&pool, "bookmark_tag_links WHERE bookmark_id='original'").await,
                1
            );
        }
        setup(&pool, "DROP TRIGGER fail_import").await;
        let result = run(&pool, &input).await.unwrap();
        assert_eq!(result["importedCount"], if fill { 2 } else { 3 });
        assert_eq!(result["updatedCount"], i64::from(fill));
        assert_eq!(result["skippedCount"], 0);
        assert_eq!(result["enrichmentTargets"].as_array().unwrap().len(), 3);
        assert_eq!(
            result["enrichmentTargets"][0],
            json!({
                "id": if fill {"original"} else {"id1"}, "url":"HTTPS://Example.org:443/1#notes"
            })
        );
        assert_eq!(count(&pool, "bookmark_folders").await, 2);
        assert_eq!(
            count(
                &pool,
                "bookmark_folders WHERE id='sub1' AND parent_id='root1'"
            )
            .await,
            1
        );
        assert_eq!(
            count(
                &pool,
                "bookmarks WHERE folder_id='sub1' AND updated_at='now'"
            )
            .await,
            3
        );
        if fill {
            assert_eq!(count(&pool, "bookmarks WHERE id='original' AND title='项目1' AND pinned_at='pin' AND url='https://example.org/1'").await,1);
            assert_eq!(
                count(&pool, "bookmark_tag_links WHERE bookmark_id='original'").await,
                1
            );
        }
        assert_eq!(count(&pool, "pragma_foreign_key_check").await, 0);
    }
}

#[tokio::test]
async fn skip_creates_no_folders_and_fill_keeps_complete_metadata_and_location() {
    let pool = isolated_pool().await;
    setup(&pool, "
        INSERT INTO bookmark_folders VALUES ('old',NULL,'已有目录',0,'t','t');
        INSERT INTO bookmarks(id,url,normalized_url,title,description,favicon_url,folder_id,created_at,updated_at)
          VALUES ('old','https://example.org/1','https://example.org/1','已有标题','简介','icon','old','t','old');
    ").await;
    let skipped = run(&pool, &request(1, "skip")).await.unwrap();
    assert_eq!(
        skipped,
        json!({"importedCount":0,"updatedCount":0,"skippedCount":1,"enrichmentTargets":[]})
    );
    assert_eq!(count(&pool, "bookmark_folders").await, 1);
    assert_eq!(count(&pool, "bookmarks WHERE updated_at='old'").await, 1);
    let filled = run(&pool, &request(1, "fill")).await.unwrap();
    assert_eq!(
        filled,
        json!({"importedCount":0,"updatedCount":1,"skippedCount":0,"enrichmentTargets":[]})
    );
    assert_eq!(count(&pool,"bookmarks WHERE title='已有标题' AND description='简介' AND favicon_url='icon' AND folder_id='old' AND updated_at='now'").await,1);
}

#[tokio::test]
async fn large_batches_cross_bind_limits_and_commit_only_once() {
    let pool = isolated_pool().await;
    let input = request(1200, "skip");
    setup(
        &pool,
        "
        CREATE TRIGGER fail_last_row BEFORE INSERT ON bookmarks WHEN NEW.id='id1200'
          BEGIN SELECT RAISE(ABORT,'last row'); END;
    ",
    )
    .await;
    assert_eq!(run(&pool, &input).await, Err(FAILED));
    assert_eq!(count(&pool, "bookmarks").await, 0);
    assert_eq!(count(&pool, "bookmark_folders").await, 0);
    setup(&pool, "DROP TRIGGER fail_last_row").await;
    let imported = run(&pool, &input).await.unwrap();
    assert_eq!(imported["importedCount"], 1200);
    assert_eq!(
        imported["enrichmentTargets"].as_array().unwrap().len(),
        1200
    );
    assert_eq!(run(&pool, &input).await.unwrap()["skippedCount"], 1200);
    assert_eq!(count(&pool, "bookmark_folders").await, 2);
    setup(&pool,"
        CREATE TRIGGER fail_last_batch BEFORE DELETE ON bookmarks WHEN (SELECT COUNT(*) FROM bookmarks)<400
          BEGIN SELECT RAISE(ABORT,'last batch'); END;
    ").await;
    assert_eq!(delete_folder(&pool, "root1").await.unwrap_err().0, FAILED);
    assert_eq!(count(&pool, "bookmarks WHERE folder_id='sub1'").await, 1200);
    setup(&pool, "DROP TRIGGER fail_last_batch").await;
    assert_eq!(delete_folder(&pool, "root1").await.unwrap(), 1200);
    assert_eq!(count(&pool, "bookmarks").await, 0);
    assert_eq!(count(&pool, "bookmark_folders").await, 0);
}

#[tokio::test]
async fn rejects_unknown_fields_and_invalid_urls_without_writing() {
    let mut input = request(3, "skip");
    input["sql"] = json!("not an input");
    assert!(serde_json::from_value::<BookmarkImport>(input).is_err());
    let pool = isolated_pool().await;
    let mut invalid = request(3, "skip");
    invalid["bookmarks"][2]["normalizedUrl"] = json!("https://other.org/");
    assert!(run(&pool, &invalid).await.is_err());
    assert_eq!(count(&pool, "bookmarks").await, 0);
    assert_eq!(count(&pool, "bookmark_folders").await, 0);
}

#[test]
fn accepts_webview_url_normalization_without_changing_query_or_encoded_delimiters() {
    for (raw, normalized) in [
        (
            "https://例子.测试/资料#笔记",
            "https://xn--fsqu00a.xn--0zwm56d/%E8%B5%84%E6%96%99",
        ),
        (
            "https://example.org/a%2Fb^c?q=^#notes",
            "https://example.org/a%2Fb%5Ec?q=^",
        ),
        (
            "http://localhost:9999/资料",
            "http://localhost:9999/%E8%B5%84%E6%96%99",
        ),
    ] {
        super::validate_bookmark_url(raw, normalized).unwrap();
    }
    assert!(
        super::validate_bookmark_url("https://example.org/a%2Fb", "https://example.org/a/b")
            .is_err()
    );
}
