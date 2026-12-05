use laravel::http::middleware::LimitBody;
use laravel::prelude::*;

use crate::http::context::scan_timeout;
use crate::http::handlers::{
    changes, group_images, groups, members, payments, receipt_images, receipt_restores, receipts, scans, settlement,
};
use crate::support::ApiError;

/// An image is the request body itself. The handler checks the 20 MB the app allows and says so in English.
fn image_upload() -> LimitBody {
    LimitBody::megabytes(64)
}

pub fn routes(route: &mut Router) {
    route.post("/groups", groups::store);

    route.prefix("/groups/{token}").group(|route| {
        route.get("/", groups::show);
        route.patch("/", groups::update);

        route.get("/image", group_images::show);
        route.put("/image", group_images::update).middleware(image_upload());
        route.delete("/image", group_images::destroy);

        route.post("/members", members::store);
        route.patch("/members/{id}", members::update);

        route
            .post("/scan", scans::store)
            .middleware(image_upload())
            .middleware(scan_timeout());
        route.get("/scan/{image_id}", scans::show);

        route.get("/receipts", receipts::index);
        route.post("/receipts", receipts::store);
        route.get("/receipts/{id}", receipts::show);
        route.put("/receipts/{id}", receipts::update);
        route.delete("/receipts/{id}", receipts::destroy);
        route.post("/receipts/{id}/restore", receipt_restores::store);
        route.get("/receipts/{id}/image", receipt_images::show);

        route.get("/settlement", settlement::show);
        route.post("/payments", payments::store);
        route.delete("/payments/{id}", payments::destroy);
        route.get("/changes", changes::index);
    });

    route.fallback(async || -> laravel::Result<()> { Err(ApiError::unknown_endpoint().into()) });
}
