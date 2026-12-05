use std::io::Cursor;

use app::actions::images::{GROUP_IMAGE_SIZE, group_image_version, read_stored, remove_stored, save_group_image};
use app::support::ApiError;
use image::{ImageFormat, Rgb, RgbImage, Rgba, RgbaImage};
use laravel::testing::prelude::*;

/// A picture with a red left half and a blue right half.
fn red_blue(width: u32, height: u32) -> RgbImage {
    RgbImage::from_fn(width, height, |x, _| {
        if x < width / 2 {
            Rgb([255, 0, 0])
        } else {
            Rgb([0, 0, 255])
        }
    })
}

fn png(image: &RgbImage) -> Vec<u8> {
    let mut bytes = Vec::new();
    image.write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png).unwrap();
    bytes
}

/// A JPEG whose EXIF data says how the camera was held.
fn jpeg_with_orientation(image: &RgbImage, orientation: u8) -> Vec<u8> {
    let mut jpeg = Vec::new();
    image.write_to(&mut Cursor::new(&mut jpeg), ImageFormat::Jpeg).unwrap();

    let mut exif = b"Exif\0\0II*\0\x08\0\0\0\x01\0\x12\x01\x03\0\x01\0\0\0".to_vec();
    exif.extend([orientation, 0, 0, 0, 0, 0, 0, 0]);
    let length = (exif.len() + 2) as u16;

    let mut bytes = jpeg[..2].to_vec();
    bytes.extend([0xff, 0xe1]);
    bytes.extend(length.to_be_bytes());
    bytes.extend(exif);
    bytes.extend(&jpeg[2..]);
    bytes
}

fn stored_picture(path: &str) -> RgbImage {
    image::load_from_memory(&read_stored(path).unwrap()).unwrap().to_rgb8()
}

#[laravel::test]
async fn stores_a_square_jpeg_in_the_image_folder_of_the_group(_app: Application) -> laravel::Result<()> {
    let stored = save_group_image(7, png(&red_blue(900, 600))).await?;

    let name = stored
        .strip_prefix("images/7/group-")
        .and_then(|rest| rest.strip_suffix(".jpg"));
    assert!(name.is_some_and(|handle| handle.len() == 36), "{stored}");
    assert_eq!(image::guess_format(&read_stored(&stored)?)?, ImageFormat::Jpeg);
    let picture = stored_picture(&stored);
    assert_eq!(
        (picture.width(), picture.height()),
        (GROUP_IMAGE_SIZE, GROUP_IMAGE_SIZE)
    );

    Ok(())
}

#[laravel::test]
async fn cuts_the_square_out_of_the_middle(_app: Application) -> laravel::Result<()> {
    // Wide picture, red left half and blue right half: the cut keeps as much of both.
    let picture = stored_picture(&save_group_image(7, png(&red_blue(900, 600))).await?);

    let (left, right) = (picture.get_pixel(60, 256), picture.get_pixel(450, 256));
    assert!(left[0] > 200 && left[2] < 60, "{left:?}");
    assert!(right[2] > 200 && right[0] < 60, "{right:?}");

    Ok(())
}

#[laravel::test]
async fn brings_a_small_picture_to_the_same_size(_app: Application) -> laravel::Result<()> {
    let picture = stored_picture(&save_group_image(7, png(&red_blue(60, 40))).await?);

    assert_eq!(
        (picture.width(), picture.height()),
        (GROUP_IMAGE_SIZE, GROUP_IMAGE_SIZE)
    );

    Ok(())
}

#[laravel::test]
async fn turns_the_picture_upright_as_the_camera_held_it(_app: Application) -> laravel::Result<()> {
    // Stored lying on its side: red on the left. Orientation 6 says "turn 90° clockwise",
    // which brings red to the top.
    let lying = jpeg_with_orientation(&red_blue(600, 600), 6);
    let picture = stored_picture(&save_group_image(7, lying).await?);

    let (top, bottom) = (picture.get_pixel(256, 60), picture.get_pixel(256, 450));
    assert!(top[0] > 200 && top[2] < 60, "{top:?}");
    assert!(bottom[2] > 200 && bottom[0] < 60, "{bottom:?}");

    Ok(())
}

#[laravel::test]
async fn puts_a_transparent_picture_on_white(_app: Application) -> laravel::Result<()> {
    let transparent = RgbaImage::from_pixel(300, 300, Rgba([0, 0, 0, 0]));
    let mut bytes = Vec::new();
    transparent
        .write_to(&mut Cursor::new(&mut bytes), ImageFormat::Png)
        .unwrap();

    let picture = stored_picture(&save_group_image(7, bytes).await?);

    assert!(picture.get_pixel(256, 256).0.iter().all(|value| *value > 245));

    Ok(())
}

#[laravel::test]
async fn rejects_a_file_that_is_no_picture_with_a_message(_app: Application) {
    let error = save_group_image(7, b"not a picture".to_vec()).await.unwrap_err();

    let error = error.downcast_ref::<ApiError>().expect("an ApiError");
    assert_eq!(error.status, 400);
    assert_eq!(
        error.message,
        "Splitti cannot read this picture. Please choose a JPEG or PNG picture."
    );
}

#[laravel::test]
async fn gives_every_upload_a_new_handle(_app: Application) -> laravel::Result<()> {
    let picture = png(&red_blue(200, 200));
    let first = save_group_image(7, picture.clone()).await?;
    let second = save_group_image(7, picture).await?;

    let handle = group_image_version(Some(&first)).expect("a handle");
    assert_eq!(handle.len(), 36);
    assert_ne!(Some(handle), group_image_version(Some(&second)));
    assert_eq!(group_image_version(None), None);

    Ok(())
}

#[laravel::test]
async fn removes_a_replaced_picture_and_nothing_outside_the_data_folder(_app: Application) -> laravel::Result<()> {
    let stored = save_group_image(7, png(&red_blue(200, 200))).await?;
    remove_stored(&stored);
    assert_eq!(
        read_stored(&stored).unwrap_err().message,
        "This picture does not exist."
    );
    // Removing it again is fine.
    remove_stored(&stored);

    let outside = std::env::temp_dir().join(format!("splitti-outside-{}.txt", std::process::id()));
    std::fs::write(&outside, "bleibt")?;
    remove_stored(&format!("../../../../../../../..{}", outside.display()));
    remove_stored(&outside.display().to_string());
    assert_eq!(std::fs::read_to_string(&outside)?, "bleibt");
    std::fs::remove_file(outside)?;

    Ok(())
}
