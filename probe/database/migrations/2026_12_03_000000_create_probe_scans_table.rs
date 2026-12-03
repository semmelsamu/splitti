use laravel::db::AnyTransaction;

pub async fn migrate(tx: &mut AnyTransaction<'_>) -> laravel::Result<()> {
    tx.schema()
        .create("probe_scans", |table| {
            table.id();
            table.integer("bytes");
            table.integer("lines");
        })
        .await
}
