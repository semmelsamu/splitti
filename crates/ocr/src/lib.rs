//! Receipt recognition: image in, positions out.
//!
//! The steps behind this interface (see docs/PLAN.md, "Texterkennung im Detail"):
//!
//! | module       | step                                                    |
//! | ------------ | ------------------------------------------------------- |
//! | `preprocess` | photo → clean working image                             |
//! | `segment`    | working image → text fragments with position and tilt   |
//! | `recognize`  | fragments → text (Tesseract, an external program)       |
//! | `lines`      | fragments → text lines                                  |
//! | `kaufland`   | text lines → positions, total, tax table, date          |
//!
//! The rest of the app uses [`recognize_receipt`] (or [`parse_kaufland_receipt`]
//! for text lines that are already there), so the engine or the rule set can be
//! replaced without touching anything else. Everything here is synchronous and
//! takes a second or two per photo: call it from a blocking task.

use std::path::Path;

use serde::Serialize;

mod kaufland;
mod lines;
mod preprocess;
mod recognize;
mod scale;
mod segment;
mod tesseract;
mod types;

pub use kaufland::{check_receipt, parse_kaufland_receipt, spread_discount};
pub use lines::assemble_lines;
pub use preprocess::{PreparedImage, image_dimensions, prepare_image};
pub use recognize::{Reading, pick_reading, read_fragments};
pub use segment::{Component, Fragment, Segmentation, find_components, group_fragments};
pub use tesseract::{OcrConfig, TesseractError, parse_tsv, recognize_images};
pub use types::{ItemKind, OcrLine, OcrWord, ParsedItem, ParsedReceipt, ReceiptChecks, TextFragment};

/// Why a photo could not be recognised.
#[derive(Debug, thiserror::Error)]
pub enum OcrError {
    /// The bytes are not an image this crate can decode (JPEG, PNG, WebP), or the image is damaged.
    #[error("the image could not be read: {0}")]
    UnreadableImage(String),
    /// Tesseract is missing, failed or took too long.
    #[error(transparent)]
    Tesseract(#[from] TesseractError),
    /// Reading the photo from disk or encoding the display image failed.
    #[error("input or output failed: {0}")]
    Io(#[from] std::io::Error),
}

/// What the recognition found on a photo.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recognition {
    /// Upright JPEG of the photo for storage and display.
    #[serde(skip)]
    pub image: Vec<u8>,
    pub receipt: ParsedReceipt,
    pub checks: ReceiptChecks,
    /// The text lines as read, for the report and for troubleshooting.
    pub lines: Vec<String>,
    /// False if nothing usable was found; the UI then opens an empty receipt with the image.
    pub usable: bool,
}

/// Runs the whole recognition on an encoded photo (JPEG, PNG or WebP).
///
/// A photo without a receipt is not an error: the result is then not `usable`
/// and has no positions.
pub fn recognize_receipt(image: &[u8], config: &OcrConfig) -> Result<Recognition, OcrError> {
    let prepared = prepare_image(image)?;
    let lines = read_lines(&prepared, config)?;
    let receipt = parse_kaufland_receipt(&lines);
    let checks = check_receipt(&receipt);
    let usable = !receipt.items.is_empty();
    Ok(Recognition {
        image: prepared.display,
        receipt,
        checks,
        lines,
        usable,
    })
}

/// Like [`recognize_receipt`], for a photo in a file.
pub fn recognize_receipt_file(path: impl AsRef<Path>, config: &OcrConfig) -> Result<Recognition, OcrError> {
    recognize_receipt(&std::fs::read(path)?, config)
}

fn read_lines(prepared: &PreparedImage, config: &OcrConfig) -> Result<Vec<String>, OcrError> {
    let components = find_components(&prepared.ink, prepared.width, prepared.height);
    let Segmentation {
        fragments,
        letter_height,
        slope,
    } = group_fragments(&components);
    if fragments.is_empty() {
        return Ok(Vec::new());
    }
    let texts = read_fragments(prepared, &fragments, config)?;
    Ok(assemble_lines(&texts, slope, letter_height)
        .into_iter()
        .map(|line| line.text)
        .collect())
}
