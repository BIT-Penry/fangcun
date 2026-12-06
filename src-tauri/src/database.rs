use tauri_plugin_sql::{Migration, MigrationKind};

pub fn sql_plugin() -> tauri_plugin_sql::Builder {
    tauri_plugin_sql::Builder::default().add_migrations(
        "sqlite:fangcun.db",
        vec![
            Migration {
                version: 1,
                description: "create settings table",
                sql: include_str!("../migrations/0001_settings.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 2,
                description: "create bookmark tables",
                sql: include_str!("../migrations/0002_bookmarks.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 3,
                description: "add bookmark metadata",
                sql: include_str!("../migrations/0003_bookmark_metadata.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 4,
                description: "create prompt tables",
                sql: include_str!("../migrations/0004_prompts.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 5,
                description: "create journal tables",
                sql: include_str!("../migrations/0005_journal.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 6,
                description: "add journal mood and todo details",
                sql: include_str!("../migrations/0006_journal_details.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 7,
                description: "create skill library tables",
                sql: include_str!("../migrations/0007_skills.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 8,
                description: "default imported skills to universal markdown",
                sql: include_str!("../migrations/0008_skill_compatibility.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 9,
                description: "create vocabulary notebook",
                sql: include_str!("../migrations/0009_vocabulary.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 10,
                description: "add vocabulary books",
                sql: include_str!("../migrations/0010_vocabulary_books.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 11,
                description: "preserve words when deleting a vocabulary book",
                sql: include_str!("../migrations/0011_vocabulary_book_delete.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 12,
                description: "drop journal tables",
                sql: include_str!("../migrations/0012_drop_journal.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 13,
                description: "create news cache and daily status tables",
                sql: include_str!("../migrations/0013_news_status.sql"),
                kind: MigrationKind::Up,
            },
            Migration {
                version: 14,
                description: "add pinned_at to bookmarks",
                sql: include_str!("../migrations/0014_bookmark_pins.sql"),
                kind: MigrationKind::Up,
            },
        ],
    )
}
