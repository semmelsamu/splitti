use laravel::prelude::*;

use crate::actions::{images, receipts};
use crate::http::context::{GroupContext, id_param};

#[laravel::query]
pub struct Size {
    size: Option<String>,
}

/// The photo of the receipt. With `?size=small` a small version of it, for lists.
pub async fn show(
    Params((token, id)): Params<(String, String)>,
    Query(query): Query<Size>,
    request: Request,
) -> laravel::Result<Response> {
    let context = GroupContext::load(&request, &token).await?;
    let path = receipts::image_path(&context.group, id_param(&id)?).await?;

    let image = images::read_stored(&path)?;
    let body = match query.size.as_deref() {
        Some("small") => images::small(image).await?,
        _ => image,
    };

    // The image of a receipt never changes.
    Ok(body.with_headers([
        ("content-type", "image/jpeg"),
        ("cache-control", "private, max-age=31536000, immutable"),
    ]))
}
