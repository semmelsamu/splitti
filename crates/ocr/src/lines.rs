//! Step 4 of the text recognition: fragments become text lines, name on the left
//! and price on the right. Pure logic, testable without Tesseract.

use crate::types::{OcrLine, TextFragment};

/// Puts fragments that sit on the same printed line into one row.
///
/// `slope` is the prevailing tilt of the lines (dy/dx). Following that tilt back
/// to x = 0 gives every fragment a "row position"; fragments of one line share
/// it, neighbouring lines differ by a full line pitch.
///
/// `letter_height` is the median letter height in pixels, the unit for "close enough".
pub fn assemble_lines(fragments: &[TextFragment], slope: f64, letter_height: f64) -> Vec<OcrLine> {
    struct Row<'a> {
        fragments: Vec<&'a TextFragment>,
        sum: f64,
    }

    let tolerance = 0.55 * letter_height;
    let mut positioned: Vec<(&TextFragment, f64)> = fragments
        .iter()
        .map(|fragment| (fragment, fragment.cy - slope * fragment.cx))
        .collect();
    positioned.sort_by(|a, b| a.1.total_cmp(&b.1));

    let mut rows: Vec<Row> = Vec::new();
    for (fragment, row) in positioned {
        // The nearest existing row that has room for this fragment.
        let mut best: Option<usize> = None;
        let mut best_distance = tolerance;
        for index in (rows.len().saturating_sub(3)..rows.len()).rev() {
            let candidate = &rows[index];
            let distance = (row - candidate.sum / candidate.fragments.len() as f64).abs();
            if distance <= best_distance && !candidate.fragments.iter().any(|other| overlaps(other, fragment)) {
                best = Some(index);
                best_distance = distance;
            }
        }
        match best {
            Some(index) => {
                rows[index].fragments.push(fragment);
                rows[index].sum += row;
            }
            None => rows.push(Row {
                fragments: vec![fragment],
                sum: row,
            }),
        }
    }

    rows.into_iter()
        .map(|mut row| {
            row.fragments.sort_by(|a, b| a.left.total_cmp(&b.left));
            let mut text = String::new();
            for (index, fragment) in row.fragments.iter().enumerate() {
                // A word that was split where the print is faint is glued back together:
                // the gap between two letters is far smaller than a blank.
                let glued = index > 0 && fragment.left - row.fragments[index - 1].right < 0.45 * letter_height;
                if index > 0 && !glued {
                    text.push(' ');
                }
                text.push_str(&fragment.text);
            }
            OcrLine {
                text,
                fragments: row.fragments.into_iter().cloned().collect(),
            }
        })
        .collect()
}

/// Two fragments that share horizontal space cannot be on the same line.
fn overlaps(a: &TextFragment, b: &TextFragment) -> bool {
    let shared = a.right.min(b.right) - a.left.max(b.left);
    shared > 0.2 * (a.right - a.left).min(b.right - b.left)
}
