use laravel::prelude::*;

use crate::actions::{idempotency, images, scans};
use crate::http::context::GroupContext;

/// Uploads a receipt photo (the image itself is the request body). Answers with the recognized
/// items as a draft and a handle for the image. The server saves no receipt yet.
pub async fn store(Params(token): Params<String>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let key = idempotency::key(&request)?;
    // Is it an image at all? Checked before queueing, so the answer comes at once.
    let image = images::uploaded_image(&request)?;

    idempotency::once(context.group.id, "scan", StatusCode::OK, key, async || {
        let scan = scans::scan(context.group.id, image).await?;

        Ok(serde_json::to_value(scan)?)
    })
    .await
}

/// The image of a scan that is not saved yet, so the split screen can show it.
pub async fn show(Params((token, image_id)): Params<(String, String)>, request: Request) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;

    let image = images::read_draft(context.group.id, &image_id)?;

    Ok(image.with_headers([
        ("content-type", "image/jpeg"),
        ("cache-control", "private, max-age=3600"),
    ]))
}
