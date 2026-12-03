use laravel::db;
use laravel::http::UploadedFile;
use laravel::prelude::*;
use laravel::process::Process;
use serde_json::{Value, json};

#[laravel::input]
#[validate(anyone)]
pub struct NewProbeScan {
    #[validate(required, image, max_kilobytes(15360))]
    image: UploadedFile,
}

pub async fn index() -> laravel::Result<Json<Value>> {
    let count = db::query!("SELECT COUNT(*) FROM probe_scans")
        .scalar::<i64>()
        .await?
        .unwrap_or(0);

    Ok(Json(json!({ "count": count })))
}

pub async fn store(Valid(input): Valid<NewProbeScan>) -> laravel::Result<Json<Value>> {
    let size = input.image.size() as i64;
    let path = input.image.path().to_string_lossy().into_owned();
    let tessdata = std::env::var("TESSDATA_DIR").unwrap_or_else(|_| "tessdata".into());

    let result = Process::new([
        "tesseract",
        path.as_str(),
        "stdout",
        "--tessdata-dir",
        tessdata.as_str(),
        "-l",
        "deu",
        "--psm",
        "6",
    ])
    .timeout(2.minutes())
    .run()
    .await?;

    let text = result.output().into_owned();
    let lines = text.lines().filter(|line| !line.trim().is_empty()).count() as i64;

    db::query!("INSERT INTO probe_scans (bytes, lines) VALUES ({size}, {lines})")
        .insert()
        .await?;

    Ok(Json(json!({
        "bytes": size,
        "lines": lines,
        "successful": result.successful(),
        "text": text,
    })))
}
