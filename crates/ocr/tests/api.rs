//! What the server relies on besides the recognition itself: telling an
//! unreadable upload from a failing Tesseract, and the camera rotation.

use std::path::{Path, PathBuf};

use splitti_ocr::{OcrConfig, OcrError, TesseractError, image_dimensions, prepare_image, recognize_receipt};

fn repo() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn config() -> OcrConfig {
    OcrConfig::new(repo().join("tessdata"))
}

#[test]
fn reports_bytes_that_are_no_image_as_unreadable() {
    for bytes in [
        &b""[..],
        b"not an image at all",
        b"\x89PNG\r\n\x1a\n and then nothing useful",
    ] {
        assert!(matches!(
            recognize_receipt(bytes, &config()),
            Err(OcrError::UnreadableImage(_))
        ));
        assert!(matches!(image_dimensions(bytes), Err(OcrError::UnreadableImage(_))));
    }
}

#[test]
fn reports_a_missing_tesseract_as_such_and_not_as_a_bad_image() {
    let photo = std::fs::read(repo().join("tests/fixtures/receipts/kaufland-a.png")).expect("the photo is there");
    let mut config = config();
    config.tesseract_bin = PathBuf::from("/nonexistent/tesseract");
    let result = recognize_receipt(&photo, &config);
    assert!(
        matches!(result, Err(OcrError::Tesseract(TesseractError::NotStarted(_)))),
        "{result:?}"
    );
}

#[test]
fn reports_a_failing_tesseract_with_what_it_said() {
    let photo = std::fs::read(repo().join("tests/fixtures/receipts/kaufland-a.png")).expect("the photo is there");
    let config = OcrConfig::new("/nonexistent/tessdata");
    match recognize_receipt(&photo, &config) {
        Err(OcrError::Tesseract(TesseractError::Failed { stderr, .. })) => assert!(!stderr.is_empty()),
        other => panic!("expected a failed Tesseract run, got {other:?}"),
    }
}

/// `sideways.jpg` shows black above white, 20 × 40, but is stored lying on its
/// side with the camera's note to turn it (EXIF orientation 6).
#[test]
fn turns_a_photo_upright_as_the_camera_noted() {
    let sideways = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/data/sideways.jpg"))
        .expect("the picture is there");
    assert_eq!(image_dimensions(&sideways).expect("the picture is readable"), (20, 40));

    let prepared = prepare_image(&sideways).expect("the picture is readable");
    let display = image::load_from_memory(&prepared.display)
        .expect("the display image is a JPEG")
        .into_luma8();
    assert_eq!(display.dimensions(), (20, 40));
    assert!(display.get_pixel(10, 5)[0] < 40, "the upper half is black");
    assert!(display.get_pixel(10, 35)[0] > 215, "the lower half is white");
    // The stored image needs no turning any more.
    assert_eq!(
        image_dimensions(&prepared.display).expect("the display image is readable"),
        (20, 40)
    );
    // The working image is 1000 × 2000; of that, the white lower half is taken for the paper.
    assert_eq!((prepared.width, prepared.height), (1000, 1000));
}

#[test]
fn reduces_a_large_photo_to_2000_pixels_for_storage() {
    let large = image::RgbImage::from_pixel(3000, 1500, image::Rgb([250, 250, 250]));
    let mut png = std::io::Cursor::new(Vec::new());
    large
        .write_to(&mut png, image::ImageFormat::Png)
        .expect("the image is encoded");
    let prepared = prepare_image(png.get_ref()).expect("the image is readable");
    assert_eq!(
        image_dimensions(&prepared.display).expect("the display image is readable"),
        (2000, 1000)
    );
}
