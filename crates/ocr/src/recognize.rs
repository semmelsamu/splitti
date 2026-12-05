//! Step 3 of the text recognition: read the fragments.
//!
//! Every fragment is cut out of the working image along its own tilt and scaled
//! to a comfortable letter size. Tesseract gets each of these strips as a page
//! of its own in "single text line" mode. So it has no page layout to guess, and
//! it uses its own black-and-white threshold per strip. All strips go through one Tesseract run.

use std::path::{Path, PathBuf};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use fancy_regex::Regex;

use crate::preprocess::PreparedImage;
use crate::segment::{Component, Fragment, band_of};
use crate::tesseract::{OcrConfig, TesseractError, recognize_images};
use crate::types::TextFragment;

/// Height of the band of letters in a strip, in pixels. Tesseract likes capitals around 30 px.
const BAND_HEIGHT: f64 = 40.0;
/// White border around each strip, in pixels.
const BORDER: usize = 12;
/// Every fragment is read several times, each time with a different white point.
/// The white point is the share of the way from print to paper at which a pixel
/// counts as paper. A low value
/// erases the gray of creases, a high value keeps faint print. Which one reads
/// best differs from strip to strip, so the readings vote.
const WHITE_POINTS: [f64; 3] = [0.5, 0.65, 0.85];

/// Text that has the shape of what receipts print in their number columns.
static WELL_FORMED: LazyLock<[Regex; 3]> = LazyLock::new(|| {
    [
        r"^-?[0-9]{1,3},[0-9]{2}( [A-Z])?$",    // price, optionally with tax code
        r"^[0-9]{1,3} \* [0-9]{1,3},[0-9]{2}$", // quantity times unit price
        r"^[0-9]{1,2},[0-9]{3} kg$",            // weight
    ]
    .map(|pattern| Regex::new(pattern).expect("the pattern is a valid regular expression"))
});
const WELL_FORMED_BONUS: f64 = 50.0;

struct Strip {
    data: Vec<u8>,
    width: usize,
    height: usize,
}

/// Reads the text of every fragment. Fragments in which Tesseract finds nothing are left out.
pub fn read_fragments(
    image: &PreparedImage,
    fragments: &[Fragment],
    config: &OcrConfig,
) -> Result<Vec<TextFragment>, TesseractError> {
    // (index of the fragment, strip)
    let mut strips: Vec<(usize, Strip)> = Vec::new();
    for index in 0..fragments.len() {
        strips.extend(
            render_strips(image, index, fragments)
                .into_iter()
                .map(|strip| (index, strip)),
        );
    }
    if strips.is_empty() {
        return Ok(Vec::new());
    }

    let folder = WorkFolder::create(config.debug_dir.as_deref())?;
    let mut files = Vec::with_capacity(strips.len());
    for (number, (_, strip)) in strips.iter().enumerate() {
        let file = folder.path.join(format!("{number:04}.pgm"));
        std::fs::write(&file, to_pgm(strip))?;
        files.push(file);
    }
    let pages = recognize_images(&files, &folder.path.join("strips.txt"), config)?;

    let mut readings: Vec<Vec<Reading>> = vec![Vec::new(); fragments.len()];
    for ((index, _), mut words) in strips.iter().zip(pages) {
        if words.is_empty() {
            continue;
        }
        words.sort_by_key(|word| word.left);
        readings[*index].push(Reading {
            text: words
                .iter()
                .map(|word| word.text.as_str())
                .collect::<Vec<_>>()
                .join(" "),
            confidence: words.iter().map(|word| word.confidence).sum::<f64>() / words.len() as f64,
        });
    }

    Ok(fragments
        .iter()
        .zip(&readings)
        .filter_map(|(fragment, readings)| {
            let best = pick_reading(readings)?;
            Some(TextFragment {
                text: best.text,
                confidence: best.confidence,
                left: f64::from(fragment.left),
                right: f64::from(fragment.right),
                cx: fragment.cx,
                cy: fragment.cy,
            })
        })
        .collect())
}

/// The folder in which the strips wait for Tesseract. It is removed when the
/// run is over, unless it was asked for to look at the strips.
struct WorkFolder {
    path: PathBuf,
    keep: bool,
}

impl WorkFolder {
    fn create(debug_dir: Option<&Path>) -> std::io::Result<Self> {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let now = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
        let unique = format!(
            "{}-{}-{}",
            now.as_millis(),
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let path = match debug_dir {
            Some(dir) => dir.join(format!("strips-{unique}")),
            None => std::env::temp_dir().join(format!("splitti-ocr-{unique}")),
        };
        std::fs::create_dir_all(&path)?;
        Ok(Self {
            path,
            keep: debug_dir.is_some(),
        })
    }
}

impl Drop for WorkFolder {
    fn drop(&mut self) {
        if !self.keep {
            // A leftover folder in the temporary directory is harmless.
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }
}

/// One reading of a fragment.
#[derive(Debug, Clone, PartialEq)]
pub struct Reading {
    pub text: String,
    /// 0–100
    pub confidence: f64,
}

/// Chooses among several readings of the same fragment. Identical readings add
/// up their confidence. A reading with the shape of a price, a quantity or a
/// weight gets a bonus, because that is what the number columns contain.
pub fn pick_reading(readings: &[Reading]) -> Option<Reading> {
    struct Vote {
        text: String,
        score: f64,
        confidence: f64,
    }
    let mut votes: Vec<Vote> = Vec::new();
    for reading in readings {
        let text = reading.text.split_whitespace().collect::<Vec<_>>().join(" ");
        if text.is_empty() {
            continue;
        }
        let position = votes.iter().position(|vote| vote.text == text).unwrap_or_else(|| {
            let well_formed = WELL_FORMED.iter().any(|shape| shape.is_match(&text).unwrap_or(false));
            votes.push(Vote {
                text,
                score: if well_formed { WELL_FORMED_BONUS } else { 0.0 },
                confidence: 0.0,
            });
            votes.len() - 1
        });
        let vote = &mut votes[position];
        vote.score += reading.confidence;
        vote.confidence = vote.confidence.max(reading.confidence);
    }
    // The first of several equally good readings wins.
    let mut best: Option<Vote> = None;
    for vote in votes {
        if best.as_ref().is_none_or(|best| vote.score > best.score) {
            best = Some(vote);
        }
    }
    best.map(|vote| Reading {
        text: vote.text,
        confidence: vote.confidence,
    })
}

/// Binary PGM: the simplest grayscale file format, read by Tesseract directly.
fn to_pgm(strip: &Strip) -> Vec<u8> {
    let width = strip.width + 2 * BORDER;
    let height = strip.height + 2 * BORDER;
    let mut file = format!("P5\n{width} {height}\n255\n").into_bytes();
    let header = file.len();
    file.resize(header + width * height, 255);
    for (row, pixels) in strip.data.chunks_exact(strip.width).enumerate() {
        let start = header + (row + BORDER) * width + BORDER;
        file[start..start + strip.width].copy_from_slice(pixels);
    }
    file
}

/// Cuts one fragment out of the working image. The strip is sheared so that its
/// text line is level, then padded and scaled to the standard letter size. Its
/// contrast is stretched once per white point. Returns no strips if there is nothing dark in it.
fn render_strips(image: &PreparedImage, index: usize, all: &[Fragment]) -> Vec<Strip> {
    let fragment = &all[index];
    let (slope, cx) = (fragment.slope, fragment.cx);

    // Band of the letters after levelling the line.
    let (band_top, band_bottom) = band_of(fragment);
    let band = band_bottom - band_top;
    if band.is_nan() || band <= 0.0 {
        return Vec::new();
    }

    // Room for umlaut dots above, commas below and a minus sign in front.
    let pad_y = 0.35 * fragment.letter_height;
    let pad_x = 0.8 * fragment.letter_height;
    let scale = (BAND_HEIGHT / band).clamp(0.4, 3.0);

    let source_left = f64::from(fragment.left) - pad_x;
    let source_top = band_top - pad_y;
    let strip_width = (f64::from(fragment.right - fragment.left) + 2.0 * pad_x) * scale;
    let strip_width = strip_width.ceil() as usize;
    let strip_height = ((band + 2.0 * pad_y) * scale).ceil() as usize;
    let mut data = vec![0_u8; strip_width * strip_height];

    // Print of other fragments that reaches into the strip (the line above or
    // below) is left out. The fragment's own letters and marks always stay.
    let mut foreign = vec![false; strip_width * strip_height];
    // Marks the box of a letter, enlarged by `halo` source pixels, in the strip.
    let mut paint = |part: &Component, halo: f64, value: bool| {
        let shift = slope * (f64::from(part.left + part.right) / 2.0 - cx);
        let within = |n: f64, max: usize| n.clamp(0.0, max as f64) as usize;
        let u0 = within(
            ((f64::from(part.left) - halo - source_left) * scale).floor(),
            strip_width,
        );
        let u1 = within(
            ((f64::from(part.right) + halo - source_left) * scale).ceil(),
            strip_width,
        );
        let v0 = within(
            ((f64::from(part.top) - halo - shift - source_top) * scale).floor(),
            strip_height,
        );
        let v1 = within(
            ((f64::from(part.bottom) + halo - shift - source_top) * scale).ceil(),
            strip_height,
        );
        if u1 <= u0 {
            return;
        }
        for v in v0..v1 {
            foreign[v * strip_width + u0..v * strip_width + u1].fill(value);
        }
    };
    let reach = band + 2.0 * pad_y + slope.abs() * f64::from(fragment.right - fragment.left);
    for (other_index, other) in all.iter().enumerate() {
        if other_index == index {
            continue;
        }
        if f64::from(other.right) < source_left || f64::from(other.left) > f64::from(fragment.right) + pad_x {
            continue;
        }
        if f64::from(other.bottom) < f64::from(fragment.top) - reach
            || f64::from(other.top) > f64::from(fragment.bottom) + reach
        {
            continue;
        }
        for part in &other.letters {
            // Only ordinary letters whose center lies outside this fragment's band are
            // neighbors. Anything centerd inside the band may be a piece of this
            // fragment's own print that the grouping put elsewhere.
            let center =
                f64::from(part.top + part.bottom) / 2.0 - slope * (f64::from(part.left + part.right) / 2.0 - cx);
            if center > band_top && center < band_bottom {
                continue;
            }
            if f64::from(part.bottom - part.top) > 1.4 * other.letter_height {
                continue;
            }
            paint(part, 2.0, true);
        }
    }
    for part in fragment.letters.iter().chain(&fragment.marks) {
        paint(part, 3.0, false);
    }

    let mut histogram = [0_usize; 256];
    for v in 0..strip_height {
        for u in 0..strip_width {
            let at = v * strip_width + u;
            if foreign[at] {
                data[at] = 255;
                continue;
            }
            let x = source_left + u as f64 / scale;
            let y = source_top + v as f64 / scale + slope * (x - cx);
            let value = sample(image, x, y);
            data[at] = value;
            histogram[usize::from(value)] += 1;
        }
    }

    // Black point: the darkest half percent of the strip, so faint print becomes
    // as black as strong print.
    let target = data.len() as f64 * 0.005;
    let mut count = 0;
    let mut black = 0.0;
    for (value, &pixels) in histogram.iter().enumerate() {
        count += pixels;
        if count as f64 >= target {
            black = value as f64;
            break;
        }
    }
    if black > 0.7 * 255.0 {
        return Vec::new();
    }

    WHITE_POINTS
        .iter()
        .map(|white_point| {
            let range = (white_point * (255.0 - black)).max(1.0);
            let stretched = data
                .iter()
                .map(|&value| {
                    let level = (f64::from(value) - black) / range;
                    (255.0 * level.clamp(0.0, 1.0) + 0.5).floor() as u8
                })
                .collect();
            Strip {
                data: stretched,
                width: strip_width,
                height: strip_height,
            }
        })
        .collect()
}

/// Bilinear sample. Outside the image is paper.
fn sample(image: &PreparedImage, x: f64, y: f64) -> u8 {
    let x0 = x.floor();
    let y0 = y.floor();
    let fx = x - x0;
    let fy = y - y0;
    let at = |px: f64, py: f64| -> f64 {
        if px < 0.0 || py < 0.0 || px >= image.width as f64 || py >= image.height as f64 {
            255.0
        } else {
            f64::from(image.gray[py as usize * image.width + px as usize])
        }
    };
    let top = at(x0, y0) * (1.0 - fx) + at(x0 + 1.0, y0) * fx;
    let bottom = at(x0, y0 + 1.0) * (1.0 - fx) + at(x0 + 1.0, y0 + 1.0) * fx;
    (top * (1.0 - fy) + bottom * fy + 0.5).floor() as u8
}
