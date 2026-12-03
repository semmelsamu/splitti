//! Step 1 of the text recognition: turn a phone photo into a clean working image.
//!
//!   1. Apply the camera rotation stored in the image data.
//!   2. Bring the long side to about 2000 pixels.
//!   3. Find the paper and cut away table and background.
//!   4. Convert to greyscale and even out shadows and creases.
//!   5. Mark where there is print (the "ink mask" used to find the text lines).
//!
//! Steps 3 to 5 go beyond the minimum in the plan; they are what makes crumpled
//! receipts on a wooden table readable (see docs/DECISIONS.md).
//!
//! The numbers of this file were tuned on images scaled by libvips (the engine
//! of the earlier implementation), so `scale` reproduces its enlargement and
//! its blur to the bit where that is practical.

use std::io::Cursor;

use image::codecs::jpeg::JpegEncoder;
use image::metadata::Orientation;
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage, imageops};

use crate::OcrError;
use crate::scale::{blur, enlarge};

/// Target for the long side of the image, in pixels.
const LONG_SIDE: u32 = 2000;
/// The paper search works on a reduced image; this is the reduction factor.
const MASK_SCALE: usize = 8;
/// Rows of the reduced image, up and down, that vote on where the paper edge is.
const EDGE_WINDOW: usize = 6;
/// Cell size for the local brightness estimates, in pixels.
const SHADE_CELL: usize = 16;
/// Quality of the JPEG kept for storage and display.
const DISPLAY_QUALITY: u8 = 82;

/// A photo, made ready for the recognition.
#[derive(Debug, Clone)]
pub struct PreparedImage {
    /// Colour JPEG for storage and display: upright, long side at most 2000 px.
    pub display: Vec<u8>,
    /// Working image, cut to the paper: brightness relative to the paper around
    /// each pixel, 255 = paper, 0 = black. Shadows and creases are evened out.
    pub grey: Vec<u8>,
    /// 1 where there is print, 0 elsewhere. Same size as `grey`.
    pub ink: Vec<u8>,
    pub width: usize,
    pub height: usize,
}

/// Width and height of an encoded image as it will be shown, i.e. after the
/// camera rotation. Reads only the head of the file, so it is a cheap answer to
/// "is this an image at all?".
pub fn image_dimensions(input: &[u8]) -> Result<(u32, u32), OcrError> {
    let mut decoder = open(input)?;
    let (width, height) = decoder.dimensions();
    let swaps_sides = matches!(
        decoder.orientation().unwrap_or(Orientation::NoTransforms),
        Orientation::Rotate90 | Orientation::Rotate270 | Orientation::Rotate90FlipH | Orientation::Rotate270FlipH
    );
    Ok(if swaps_sides { (height, width) } else { (width, height) })
}

fn unreadable(error: impl std::fmt::Display) -> OcrError {
    OcrError::UnreadableImage(error.to_string())
}

fn open(input: &[u8]) -> Result<impl ImageDecoder + '_, OcrError> {
    ImageReader::new(Cursor::new(input))
        .with_guessed_format()
        .map_err(unreadable)?
        .into_decoder()
        .map_err(unreadable)
}

/// Decodes the photo, turns it upright and puts it on white.
fn decode_upright(input: &[u8]) -> Result<RgbImage, OcrError> {
    let mut decoder = open(input)?;
    let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
    let mut image = DynamicImage::from_decoder(decoder).map_err(unreadable)?;
    image.apply_orientation(orientation);
    if !image.color().has_alpha() {
        return Ok(image.into_rgb8());
    }
    let rgba = image.into_rgba8();
    let mut rgb = RgbImage::new(rgba.width(), rgba.height());
    for (target, source) in rgb.pixels_mut().zip(rgba.pixels()) {
        let alpha = u32::from(source[3]);
        for channel in 0..3 {
            target[channel] = ((u32::from(source[channel]) * alpha + 255 * (255 - alpha) + 127) / 255) as u8;
        }
    }
    Ok(rgb)
}

/// The size at which the long side is `LONG_SIDE`.
fn working_size(width: u32, height: u32) -> (u32, u32) {
    let round = |value: f64| ((value + 0.5).floor() as u32).max(1);
    if width > height {
        (
            LONG_SIDE,
            round(f64::from(height) * f64::from(LONG_SIDE) / f64::from(width)),
        )
    } else {
        (
            round(f64::from(width) * f64::from(LONG_SIDE) / f64::from(height)),
            LONG_SIDE,
        )
    }
}

/// Runs step 1 on an encoded photo (JPEG, PNG or WebP).
pub fn prepare_image(input: &[u8]) -> Result<PreparedImage, OcrError> {
    let upright = decode_upright(input)?;
    let (source_width, source_height) = upright.dimensions();
    if source_width == 0 || source_height == 0 {
        return Err(unreadable("the image is empty"));
    }
    let long_side = source_width.max(source_height);
    let (width, height) = working_size(source_width, source_height);

    // The display image is never enlarged; the working image always has the full size.
    let (display, working) = match long_side.cmp(&LONG_SIDE) {
        std::cmp::Ordering::Greater => {
            let reduced = imageops::resize(&upright, width, height, imageops::FilterType::Lanczos3);
            (encode_jpeg(&reduced)?, reduced)
        }
        std::cmp::Ordering::Equal => (encode_jpeg(&upright)?, upright),
        std::cmp::Ordering::Less => {
            let display = encode_jpeg(&upright)?;
            let factor = f64::from(LONG_SIDE) / f64::from(long_side);
            let (source_width, source_height) = (source_width as usize, source_height as usize);
            let (width, height) = (width as usize, height as usize);
            let pixels = enlarge(
                upright.as_raw(),
                source_width,
                source_height,
                3,
                width,
                height,
                factor,
                factor,
            );
            let enlarged = RgbImage::from_raw(width as u32, height as u32, pixels)
                .ok_or_else(|| unreadable("the enlarged image has the wrong size"))?;
            (display, enlarged)
        }
    };
    let (width, height) = (width as usize, height as usize);
    let rgb = working.as_raw();

    let paper = find_paper(rgb, width, height);
    let area = paper.as_ref().map_or(
        Area {
            left: 0,
            top: 0,
            width,
            height,
        },
        |paper| paper.area,
    );

    // Greyscale cut-out; everything outside the paper becomes white.
    let mut cut = vec![0_u8; area.width * area.height];
    for y in 0..area.height {
        let source_y = area.top + y;
        for x in 0..area.width {
            let source_x = area.left + x;
            cut[y * area.width + x] = if paper.as_ref().is_some_and(|paper| !paper.contains(source_x, source_y)) {
                255
            } else {
                let i = (source_y * width + source_x) * 3;
                round(0.299 * f64::from(rgb[i]) + 0.587 * f64::from(rgb[i + 1]) + 0.114 * f64::from(rgb[i + 2]))
            };
        }
    }

    let (grey, ink) = even_out_shading(&cut, area.width, area.height);
    Ok(PreparedImage {
        display,
        grey,
        ink,
        width: area.width,
        height: area.height,
    })
}

fn encode_jpeg(image: &RgbImage) -> Result<Vec<u8>, OcrError> {
    let mut bytes = Vec::new();
    JpegEncoder::new_with_quality(&mut bytes, DISPLAY_QUALITY)
        .encode_image(image)
        .map_err(|error| OcrError::Io(std::io::Error::other(error)))?;
    Ok(bytes)
}

/// Rounds halves up and keeps the result in 0–255.
fn round(value: f64) -> u8 {
    (value + 0.5).floor().clamp(0.0, 255.0) as u8
}

#[derive(Debug, Clone, Copy)]
struct Area {
    left: usize,
    top: usize,
    width: usize,
    height: usize,
}

/// Where the receipt lies in the photo.
struct Paper {
    area: Area,
    /// Per row of the reduced image: first and last cell of the paper, if the row has any.
    rows: Vec<Option<(usize, usize)>>,
}

impl Paper {
    fn contains(&self, x: usize, y: usize) -> bool {
        match self.rows.get(y / MASK_SCALE) {
            Some(&Some((start, end))) => (start..=end).contains(&(x / MASK_SCALE)),
            _ => false,
        }
    }
}

/// Finds the receipt: the largest bright, colourless area of the photo.
/// White paper is bright in all three colour channels and they are close together;
/// a wooden table is strong in red and weak in blue, a dark cloth is weak in all.
/// "Whiteness" is therefore the smallest channel minus the spread of the channels.
/// Returns `None` if no plausible paper is found; then the whole image is used.
fn find_paper(rgb: &[u8], width: usize, height: usize) -> Option<Paper> {
    let w = width / MASK_SCALE;
    let h = height / MASK_SCALE;
    if w < 8 || h < 8 {
        return None;
    }

    // Reduced image of the whiteness (average per cell).
    let mut small = vec![0_u8; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut sum = 0_i32;
            for dy in 0..MASK_SCALE {
                let row = ((y * MASK_SCALE + dy) * width + x * MASK_SCALE) * 3;
                for pixel in rgb[row..row + MASK_SCALE * 3].as_chunks::<3>().0 {
                    let min = i32::from(pixel[0].min(pixel[1]).min(pixel[2]));
                    let max = i32::from(pixel[0].max(pixel[1]).max(pixel[2]));
                    sum += (2 * min - max).max(0);
                }
            }
            small[y * w + x] = round(f64::from(sum) / (MASK_SCALE * MASK_SCALE) as f64);
        }
    }

    let threshold = otsu_threshold(&small);
    let white: Vec<bool> = small.iter().map(|&value| value > threshold).collect();

    // Shrinking the white area by one cell cuts thin bridges to other bright things
    // on the table; the paper itself is grown back afterwards.
    let core = largest_component(&erode(&white, w, h), w, h)?;
    let component = dilate(&core, w, h);

    // Per row, the paper spans from its leftmost to its rightmost white cell; this
    // fills the holes that text and dark creases leave in the white area.
    let mut row_span: Vec<Option<(usize, usize)>> = vec![None; h];
    let (mut min_x, mut max_x, mut min_y, mut max_y) = (w, 0, h, 0);
    let mut cells = 0_usize;
    for y in 0..h {
        for x in 0..w {
            if !component[y * w + x] {
                continue;
            }
            cells += 1;
            row_span[y] = Some((row_span[y].map_or(x, |(start, _)| start), x));
            min_x = min_x.min(x);
            max_x = max_x.max(x);
            min_y = min_y.min(y);
            max_y = max_y.max(y);
        }
    }
    if cells == 0 {
        return None;
    }

    let box_cells = (max_x - min_x + 1) * (max_y - min_y + 1);
    let covers_enough = cells as f64 >= 0.08 * (w * h) as f64;
    let is_compact = cells as f64 >= 0.45 * box_cells as f64;
    if !covers_enough || !is_compact {
        return None;
    }

    let area = Area {
        left: min_x * MASK_SCALE,
        top: min_y * MASK_SCALE,
        width: (max_x - min_x + 1) * MASK_SCALE,
        height: (max_y - min_y + 1) * MASK_SCALE,
    };

    // A dark crease that reaches the paper edge dents the white area. The edge of
    // each row is therefore taken from the rows around it (about 50 px up and
    // down), ignoring the quarter of them that reaches least far.
    let rows = (0..h)
        .map(|y| {
            if y < min_y || y > max_y {
                return None;
            }
            let from = y.saturating_sub(EDGE_WINDOW).max(min_y);
            let to = (y + EDGE_WINDOW).min(max_y);
            let (mut starts, mut ends): (Vec<usize>, Vec<usize>) =
                row_span[from..=to].iter().flatten().copied().unzip();
            if starts.is_empty() {
                return None;
            }
            starts.sort_unstable();
            ends.sort_unstable();
            let start = starts[(starts.len() as f64 * 0.25).floor() as usize];
            let end = ends[(ends.len() as f64 * 0.75).ceil() as usize - 1];
            Some((start, end))
        })
        .collect();

    Some(Paper { area, rows })
}

/// A cell stays set only if all eight neighbours are set too.
fn erode(mask: &[bool], w: usize, h: usize) -> Vec<bool> {
    let mut result = vec![false; w * h];
    for y in 1..h - 1 {
        for x in 1..w - 1 {
            result[y * w + x] = (y - 1..=y + 1).all(|ny| (x - 1..=x + 1).all(|nx| mask[ny * w + nx]));
        }
    }
    result
}

/// A cell becomes set if it or one of its eight neighbours is set.
fn dilate(mask: &[bool], w: usize, h: usize) -> Vec<bool> {
    let mut result = vec![false; w * h];
    for y in 0..h {
        for x in 0..w {
            if !mask[y * w + x] {
                continue;
            }
            for ny in y.saturating_sub(1)..(y + 2).min(h) {
                for nx in x.saturating_sub(1)..(x + 2).min(w) {
                    result[ny * w + nx] = true;
                }
            }
        }
    }
    result
}

/// Otsu's method: the threshold that separates two brightness groups best.
fn otsu_threshold(values: &[u8]) -> u8 {
    let mut histogram = [0_f64; 256];
    for &value in values {
        histogram[usize::from(value)] += 1.0;
    }

    let total = values.len() as f64;
    let sum_all: f64 = histogram
        .iter()
        .enumerate()
        .map(|(value, count)| value as f64 * count)
        .sum();

    let mut sum_below = 0.0;
    let mut count_below = 0.0;
    let mut best = 0;
    let mut best_variance = -1.0;
    for (threshold, &count) in histogram.iter().enumerate() {
        count_below += count;
        if count_below == 0.0 {
            continue;
        }
        let count_above = total - count_below;
        if count_above == 0.0 {
            break;
        }
        sum_below += threshold as f64 * count;
        let mean_below = sum_below / count_below;
        let mean_above = (sum_all - sum_below) / count_above;
        let variance = count_below * count_above * (mean_below - mean_above).powi(2);
        if variance > best_variance {
            best_variance = variance;
            best = threshold;
        }
    }
    best as u8
}

/// Keeps the largest 4-connected group of set cells; the first one wins among equals.
fn largest_component(mask: &[bool], w: usize, h: usize) -> Option<Vec<bool>> {
    let mut labels = vec![0_u32; w * h];
    let mut stack: Vec<usize> = Vec::new();
    let mut best_label = 0;
    let mut best_size = 0_usize;
    let mut next_label = 0;

    for start in 0..mask.len() {
        if !mask[start] || labels[start] != 0 {
            continue;
        }
        next_label += 1;
        let mut size = 0;
        stack.push(start);
        labels[start] = next_label;
        while let Some(cell) = stack.pop() {
            size += 1;
            let x = cell % w;
            let y = cell / w;
            let neighbours = [
                (x > 0).then(|| cell - 1),
                (x < w - 1).then(|| cell + 1),
                (y > 0).then(|| cell - w),
                (y < h - 1).then(|| cell + w),
            ];
            for next in neighbours.into_iter().flatten() {
                if mask[next] && labels[next] == 0 {
                    labels[next] = next_label;
                    stack.push(next);
                }
            }
        }
        if size > best_size {
            best_size = size;
            best_label = next_label;
        }
    }

    (best_label != 0).then(|| labels.iter().map(|&label| label == best_label).collect())
}

/// Evens out shadows and creases and marks the print.
///
/// Every pixel is divided by the brightness of the paper around it: the brightest
/// value per cell (text is darker than paper), widened and blurred. In the result
/// 255 is paper; creases stay close to it, print is much darker. How dark the
/// print is varies (shadow, glare, fading), so the threshold for "this is print"
/// follows the darkest value in the neighbourhood.
fn even_out_shading(cut: &[u8], width: usize, height: usize) -> (Vec<u8>, Vec<u8>) {
    let w = width.div_ceil(SHADE_CELL);
    let h = height.div_ceil(SHADE_CELL);

    let mut cell_max = vec![0_u8; w * h];
    for y in 0..height {
        let cells = &mut cell_max[(y / SHADE_CELL) * w..][..w];
        for (x, &value) in cut[y * width..][..width].iter().enumerate() {
            let cell = &mut cells[x / SHADE_CELL];
            *cell = (*cell).max(value);
        }
    }

    // A cell that lies entirely inside a fat letter has no paper in it; take the
    // brightest of the neighbouring cells as well.
    let paper = upscale(&windowed(&cell_max, w, h, 1, u8::max), w, h, width, height);

    let mut grey = vec![0_u8; width * height];
    let mut cell_min = vec![255_u8; w * h];
    for y in 0..height {
        let cells = &mut cell_min[(y / SHADE_CELL) * w..][..w];
        for x in 0..width {
            let i = y * width + x;
            let value = round(f64::from(cut[i]) * 255.0 / f64::from(paper[i].max(1)));
            grey[i] = value;
            let cell = &mut cells[x / SHADE_CELL];
            *cell = (*cell).min(value);
        }
    }
    let darkest = upscale(&windowed(&cell_min, w, h, 2, u8::min), w, h, width, height);

    // Print: clearly darker than the paper and close to the darkest value around.
    // The bounds keep plain creases (lighter than 65 % of the paper) out, and
    // keep faint print (up to 45 %) in even next to very black print.
    let ink = grey
        .iter()
        .zip(&darkest)
        .map(|(&value, &dark)| {
            let limit = (f64::from(dark) / 255.0 + 0.22).clamp(0.45, 0.65);
            u8::from(f64::from(value) < limit * 255.0)
        })
        .collect();
    (grey, ink)
}

/// Replaces every cell by the max or min of the cells within `radius` around it.
fn windowed(cells: &[u8], w: usize, h: usize, radius: usize, pick: fn(u8, u8) -> u8) -> Vec<u8> {
    let mut result = vec![0_u8; w * h];
    for y in 0..h {
        for x in 0..w {
            let mut value = cells[y * w + x];
            for ny in y.saturating_sub(radius)..(y + radius + 1).min(h) {
                for nx in x.saturating_sub(radius)..(x + radius + 1).min(w) {
                    value = pick(value, cells[ny * w + nx]);
                }
            }
            result[y * w + x] = value;
        }
    }
    result
}

/// Scales a cell grid up to the full image and takes the steps out of it.
fn upscale(cells: &[u8], w: usize, h: usize, width: usize, height: usize) -> Vec<u8> {
    let enlarged = enlarge(
        cells,
        w,
        h,
        1,
        width,
        height,
        width as f64 / w as f64,
        height as f64 / h as f64,
    );
    blur(&enlarged, width, height)
}
