use laravel::db::AnyTransaction;

// Money is whole cents. Timestamps are ISO-8601 text in UTC, calendar dates `YYYY-MM-DD` text.
// Deleting sets a timestamp. The rows stay.
const TABLES: [&str; 14] = [
    "CREATE TABLE groups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        token TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL,
        image_path TEXT
    )",
    "CREATE TABLE members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups (id),
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
    )",
    "CREATE INDEX members_group_idx ON members (group_id)",
    "CREATE TABLE receipts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups (id),
        paid_by INTEGER NOT NULL REFERENCES members (id),
        date TEXT NOT NULL,
        merchant TEXT NOT NULL,
        detected_total_cents INTEGER,
        image_path TEXT,
        source TEXT NOT NULL CHECK (source IN ('scan', 'manual')),
        created_by INTEGER REFERENCES members (id),
        created_at TEXT NOT NULL,
        deleted_at TEXT
    )",
    "CREATE INDEX receipts_group_idx ON receipts (group_id)",
    "CREATE TABLE items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        receipt_id INTEGER NOT NULL REFERENCES receipts (id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('item', 'deposit', 'discount')),
        position INTEGER NOT NULL,
        needs_review INTEGER NOT NULL DEFAULT 0
    )",
    "CREATE INDEX items_receipt_idx ON items (receipt_id)",
    "CREATE TABLE shares (
        item_id INTEGER NOT NULL REFERENCES items (id) ON DELETE CASCADE,
        member_id INTEGER NOT NULL REFERENCES members (id),
        PRIMARY KEY (item_id, member_id)
    )",
    "CREATE TABLE payments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups (id),
        from_member INTEGER NOT NULL REFERENCES members (id),
        to_member INTEGER NOT NULL REFERENCES members (id),
        amount_cents INTEGER NOT NULL,
        date TEXT NOT NULL,
        created_by INTEGER REFERENCES members (id),
        created_at TEXT NOT NULL,
        deleted_at TEXT
    )",
    "CREATE INDEX payments_group_idx ON payments (group_id)",
    "CREATE TABLE changes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups (id),
        member_id INTEGER REFERENCES members (id),
        at TEXT NOT NULL,
        entity TEXT NOT NULL CHECK (entity IN ('group', 'member', 'receipt', 'payment')),
        entity_id INTEGER NOT NULL,
        action TEXT NOT NULL,
        summary TEXT NOT NULL
    )",
    "CREATE INDEX changes_group_idx ON changes (group_id, id)",
    // What the server answered to a request that carried an Idempotency-Key, so a repetition changes nothing.
    "CREATE TABLE idempotency_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        group_id INTEGER NOT NULL REFERENCES groups (id),
        key TEXT NOT NULL,
        endpoint TEXT NOT NULL,
        status INTEGER NOT NULL,
        response TEXT NOT NULL,
        created_at TEXT NOT NULL
    )",
    "CREATE UNIQUE INDEX idempotency_keys_unique ON idempotency_keys (group_id, endpoint, key)",
];

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    for table in TABLES {
        tx.query(table).statement().await?;
    }

    Ok(())
}
