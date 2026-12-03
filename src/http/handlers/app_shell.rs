use laravel::http::File;
use laravel::prelude::*;

use crate::support::ApiError;

pub async fn show(request: Request) -> laravel::Result<File> {
    if request.path().starts_with("/api/") {
        return Err(ApiError::unknown_endpoint().into());
    }

    Ok(File::new("public/index.html"))
}
