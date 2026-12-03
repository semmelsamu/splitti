//! Images on disk: receipt photos and group pictures. A scan first stores a draft image; saving
//! the receipt moves it to the group's image folder, where the group picture lives too.
//! Everything is below the data directory, in a folder per group, so one group can never reach
//! the images of another.

use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use image::codecs::jpeg::JpegEncoder;
use image::imageops::FilterType;
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage};
use laravel::prelude::*;
use laravel::task;

use crate::config::Splitti;
use crate::support::{ApiError, ApiResult};

/// Photos from a phone camera are a few megabytes.
pub const MAX_UPLOAD_BYTES: usize = 20 * 1024 * 1024;

/// Edge of a group picture in pixels: sharp enough for the settings on a phone screen.
pub const GROUP_IMAGE_SIZE: u32 = 512;

/// Width of the small version for lists: several times the tile, for sharp phone screens.
const SMALL_WIDTH: u32 = 160;

/// Drafts that never became a receipt are removed after this time.
const DRAFT_LIFETIME: Duration = Duration::from_secs(24 * 60 * 60);

pub fn unreadable_image() -> ApiError {
    ApiError::invalid("Das Bild konnte nicht gelesen werden. Bitte ein JPEG- oder PNG-Foto wählen.")
}

fn data_dir() -> PathBuf {
    let dir = PathBuf::from(&laravel::config().section::<Splitti>().data_dir);
    if dir.is_absolute() {
        dir
    } else {
        laravel::config().app.base_path.join(dir)
    }
}

/// The image a request carries as its body: not empty, not too large, and an image at all.
pub fn uploaded_image(request: &Request) -> ApiResult<Vec<u8>> {
    let image = request
        .content()
        .map(|content| content.as_ref().to_vec())
        .unwrap_or_default();
    if image.is_empty() {
        return Err(ApiError::invalid("Es wurde kein Bild hochgeladen."));
    }
    if image.len() > MAX_UPLOAD_BYTES {
        return Err(ApiError::new(
            413,
            "too_large",
            "Das Bild ist zu groß (höchstens 20 MB).",
        ));
    }
    if image::guess_format(&image).is_err() {
        return Err(unreadable_image());
    }

    Ok(image)
}

/// Decodes an image upright, as the camera held it.
pub fn decode_upright(bytes: &[u8]) -> ApiResult<DynamicImage> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| unreadable_image())?;
    let mut decoder = reader.into_decoder().map_err(|_| unreadable_image())?;
    let orientation = decoder
        .orientation()
        .unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut image = DynamicImage::from_decoder(decoder).map_err(|_| unreadable_image())?;
    image.apply_orientation(orientation);

    Ok(image)
}

/// Puts an image on white where it was transparent.
fn on_white(image: &DynamicImage) -> RgbImage {
    let rgba = image.to_rgba8();
    let mut flat = RgbImage::new(rgba.width(), rgba.height());
    for (x, y, pixel) in rgba.enumerate_pixels() {
        let alpha = u32::from(pixel[3]);
        let blend = |channel: u8| ((u32::from(channel) * alpha + 255 * (255 - alpha) + 127) / 255) as u8;
        flat.put_pixel(x, y, image::Rgb([blend(pixel[0]), blend(pixel[1]), blend(pixel[2])]));
    }

    flat
}

fn jpeg(image: &RgbImage, quality: u8) -> ApiResult<Vec<u8>> {
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, quality)
        .encode_image(image)
        .map_err(|_| unreadable_image())?;

    Ok(bytes)
}

/// Stores the picture of a group: upright, cut to a square around its middle, on white where it
/// was transparent. Returns the path to store in the database, relative to the data directory.
/// Every upload gets a new file name, so the address of the picture changes with it.
pub async fn save_group_image(group_id: i64, image: Vec<u8>) -> laravel::Result<String> {
    let bytes = task::spawn_blocking(move || -> ApiResult<Vec<u8>> {
        let square = decode_upright(&image)?.resize_to_fill(GROUP_IMAGE_SIZE, GROUP_IMAGE_SIZE, FilterType::Lanczos3);

        jpeg(&on_white(&square), 82)
    })
    .await??;

    let relative = format!("images/{group_id}/group-{}.jpg", laravel::str::uuid());
    write(&relative, &bytes)?;

    Ok(relative)
}

/// What the client knows a group picture by: a handle that changes with every upload.
pub fn group_image_version(image_path: Option<&str>) -> Option<String> {
    let name = Path::new(image_path?).file_stem()?.to_str()?;

    Some(name.trim_start_matches("group-").to_owned())
}

/// A small version of a receipt image, so that a list does not load full photos.
pub async fn small(image: Vec<u8>) -> laravel::Result<Vec<u8>> {
    let bytes = task::spawn_blocking(move || -> ApiResult<Vec<u8>> {
        let image = decode_upright(&image)?;
        let image = if image.width() > SMALL_WIDTH {
            let height = (u64::from(image.height()) * u64::from(SMALL_WIDTH) / u64::from(image.width())).max(1);
            image.resize_exact(SMALL_WIDTH, height as u32, FilterType::Triangle)
        } else {
            image
        };

        jpeg(&image.to_rgb8(), 70)
    })
    .await??;

    Ok(bytes)
}

/// The absolute path of a stored image, if it stays below the data directory.
fn resolve(relative: &str) -> ApiResult<PathBuf> {
    let safe = !relative.is_empty()
        && Path::new(relative)
            .components()
            .all(|part| matches!(part, std::path::Component::Normal(_)));
    if !safe {
        return Err(ApiError::new(404, "not_found", "Dieses Bild gibt es nicht."));
    }

    Ok(data_dir().join(relative))
}

/// Writes an image to a path relative to the data directory.
pub fn write(relative: &str, bytes: &[u8]) -> laravel::Result<()> {
    let file = resolve(relative)?;
    if let Some(folder) = file.parent() {
        std::fs::create_dir_all(folder)?;
    }
    std::fs::write(file, bytes)?;

    Ok(())
}

/// A stored image: the photo of a receipt or the picture of a group. The path comes from the
/// database, never from the request.
pub fn read_stored(relative: &str) -> ApiResult<Vec<u8>> {
    std::fs::read(resolve(relative)?).map_err(|_| ApiError::new(404, "not_found", "Dieses Bild gibt es nicht."))
}

/// Deletes a stored image that nothing refers to any more. A missing file is fine.
pub fn remove_stored(relative: &str) {
    if let Ok(file) = resolve(relative) {
        let _ = std::fs::remove_file(file);
    }
}

fn is_image_id(image_id: &str) -> bool {
    let bytes = image_id.as_bytes();

    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            _ => byte.is_ascii_digit() || (b'a'..=b'f').contains(byte),
        })
}

fn draft_path(group_id: i64, image_id: &str) -> ApiResult<String> {
    // The id is a UUID made here; anything else never touches the file system.
    if !is_image_id(image_id) {
        return Err(ApiError::new(404, "not_found", "Dieses Zettelbild gibt es nicht."));
    }

    Ok(format!("drafts/{group_id}/{image_id}.jpg"))
}

/// Stores the JPEG of a scan as a draft and returns its handle.
pub fn save_draft(group_id: i64, jpeg: &[u8]) -> laravel::Result<String> {
    let image_id = laravel::str::uuid().to_string();
    write(&draft_path(group_id, &image_id)?, jpeg)?;

    Ok(image_id)
}

pub fn read_draft(group_id: i64, image_id: &str) -> ApiResult<Vec<u8>> {
    let file = resolve(&draft_path(group_id, image_id)?)?;

    std::fs::read(file).map_err(|_| ApiError::new(404, "not_found", "Dieses Zettelbild gibt es nicht mehr."))
}

/// Turns a draft image into the image of a saved receipt.
/// Returns the path to store in the database, relative to the data directory.
pub fn adopt_draft(group_id: i64, image_id: &str) -> laravel::Result<String> {
    let source = resolve(&draft_path(group_id, image_id)?)?;
    if !source.exists() {
        return Err(ApiError::new(
            404,
            "not_found",
            "Das Zettelbild ist nicht mehr da. Bitte scanne den Zettel noch einmal.",
        )
        .into());
    }

    let relative = format!("images/{group_id}/{image_id}.jpg");
    let target = resolve(&relative)?;
    if let Some(folder) = target.parent() {
        std::fs::create_dir_all(folder)?;
    }
    std::fs::rename(source, target)?;

    Ok(relative)
}

/// Removes draft images of all groups that are older than a day.
pub fn remove_old_drafts() {
    let Ok(groups) = std::fs::read_dir(data_dir().join("drafts")) else {
        return;
    };

    let now = SystemTime::now();
    for group in groups.flatten() {
        let Ok(files) = std::fs::read_dir(group.path()) else {
            continue;
        };
        for file in files.flatten() {
            let age = file
                .metadata()
                .and_then(|metadata| metadata.modified())
                .ok()
                .and_then(|modified| now.duration_since(modified).ok());
            if age.is_some_and(|age| age > DRAFT_LIFETIME) {
                let _ = std::fs::remove_file(file.path());
            }
        }
    }
}
