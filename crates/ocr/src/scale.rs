//! Enlarging and blurring of 8-bit images, done the way libvips does it.
//!
//! The thresholds of the preprocessing were tuned on images that went through
//! libvips. The same arithmetic here gives the same pixels: bicubic
//! interpolation (Catmull-Rom) with fixed-point weights for 64 positions
//! between two pixels, and a small integer Gaussian mask.

use std::sync::LazyLock;

/// Positions between two pixels for which weights are tabulated.
const POSITIONS: usize = 64;
/// The weights are integers scaled by 2^12.
const WEIGHT_SHIFT: u32 = 12;
const WEIGHT_ONE: f64 = (1 << WEIGHT_SHIFT) as f64;
const HALF: i32 = 1 << (WEIGHT_SHIFT - 1);

/// Catmull-Rom weights of the four pixels around a position, for every tabulated position.
static WEIGHTS: LazyLock<[[i32; 4]; POSITIONS + 1]> = LazyLock::new(|| {
    let mut table = [[0; 4]; POSITIONS + 1];
    for (position, weights) in table.iter_mut().enumerate() {
        let x = position as f64 / POSITIONS as f64;
        let exact = [
            -0.5 * x * (1.0 - x) * (1.0 - x),
            (1.5 * x - 2.5) * x * x + 1.0,
            ((-1.5 * x + 2.0) * x + 0.5) * x,
            -0.5 * x * x * (1.0 - x),
        ];
        for (weight, value) in weights.iter_mut().zip(exact) {
            // Truncated, not rounded.
            *weight = (value * WEIGHT_ONE) as i32;
        }
    }
    table
});

/// Where one output pixel takes its value from. It names the pixel left of (above)
/// the position, and the index of the tabulated position between it and the next.
#[derive(Clone, Copy)]
struct Tap {
    pixel: isize,
    position: usize,
}

/// The taps of all output pixels along one axis. Output pixel `i` shows the
/// source at `i / factor - 0.5`.
fn taps(target: usize, factor: f64) -> Vec<Tap> {
    (0..target)
        .map(|index| {
            let at = index as f64 / factor - 0.5;
            let pixel = at.floor();
            // Rounded to the nearest tabulated position, as libvips does it.
            let doubled = ((at - pixel) * (2 * POSITIONS) as f64) as usize;
            Tap {
                pixel: pixel as isize,
                position: (doubled + 1) >> 1,
            }
        })
        .collect()
}

/// Enlarges an image with `channels` interleaved 8-bit channels by bicubic
/// interpolation. Pixels beyond the edge repeat the edge.
#[expect(
    clippy::too_many_arguments,
    reason = "an image and two sizes are simply that many numbers"
)]
pub(crate) fn enlarge(
    source: &[u8],
    source_width: usize,
    source_height: usize,
    channels: usize,
    width: usize,
    height: usize,
    horizontal_factor: f64,
    vertical_factor: f64,
) -> Vec<u8> {
    debug_assert_eq!(source.len(), source_width * source_height * channels);
    let weights = &*WEIGHTS;
    let clamp = |index: isize, size: usize| index.clamp(0, size as isize - 1) as usize;

    // Horizontal pass: every source row at the target width, not yet clipped.
    let columns = taps(width, horizontal_factor);
    let row_length = width * channels;
    let mut rows = vec![0_i32; source_height * row_length];
    for (y, target_row) in rows.chunks_exact_mut(row_length).enumerate() {
        let source_row = &source[y * source_width * channels..][..source_width * channels];
        for (x, tap) in columns.iter().enumerate() {
            let weight = weights[tap.position];
            let at = [-1, 0, 1, 2].map(|offset| clamp(tap.pixel + offset, source_width) * channels);
            for channel in 0..channels {
                let sum: i32 = (0..4).map(|k| weight[k] * i32::from(source_row[at[k] + channel])).sum();
                target_row[x * channels + channel] = (sum + HALF) >> WEIGHT_SHIFT;
            }
        }
    }

    // Vertical pass.
    let mut result = vec![0_u8; height * row_length];
    for (tap, target_row) in taps(height, vertical_factor)
        .iter()
        .zip(result.chunks_exact_mut(row_length))
    {
        let weight = weights[tap.position];
        let at = [-1, 0, 1, 2].map(|offset| clamp(tap.pixel + offset, source_height) * row_length);
        for (x, value) in target_row.iter_mut().enumerate() {
            let sum: i32 = (0..4).map(|k| weight[k] * rows[at[k] + x]).sum();
            *value = ((sum + HALF) >> WEIGHT_SHIFT).clamp(0, 255) as u8;
        }
    }
    result
}

/// Gaussian mask for sigma 1.5, cut off below a fifth of its peak, as integers.
const BLUR_MASK: [u32; 5] = [8, 16, 20, 16, 8];
const BLUR_SUM: u32 = 68;

/// Blurs a single-channel image slightly (Gaussian, sigma 1.5). Pixels beyond the edge repeat the edge.
pub(crate) fn blur(source: &[u8], width: usize, height: usize) -> Vec<u8> {
    debug_assert_eq!(source.len(), width * height);
    let clamp = |index: usize, size: usize| (index.max(2) - 2).min(size - 1);
    let weigh = |values: [u8; 5]| -> u8 {
        let sum: u32 = values
            .iter()
            .zip(BLUR_MASK)
            .map(|(&value, weight)| u32::from(value) * weight)
            .sum();
        ((sum + BLUR_SUM / 2) / BLUR_SUM) as u8
    };

    let mut across = vec![0_u8; width * height];
    for (source_row, target_row) in source.chunks_exact(width).zip(across.chunks_exact_mut(width)) {
        for (x, value) in target_row.iter_mut().enumerate() {
            *value = weigh(std::array::from_fn(|k| source_row[clamp(x + k, width)]));
        }
    }
    let mut result = vec![0_u8; width * height];
    for y in 0..height {
        let rows: [usize; 5] = std::array::from_fn(|k| clamp(y + k, height) * width);
        for x in 0..width {
            result[y * width + x] = weigh(rows.map(|row| across[row + x]));
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A 5 × 5 image, black but for one white pixel in the middle.
    fn dot() -> Vec<u8> {
        let mut cells = vec![0; 25];
        cells[12] = 255;
        cells
    }

    fn numbers(text: &str) -> Vec<u8> {
        text.split_whitespace()
            .map(|number| number.parse().expect("a number"))
            .collect()
    }

    // The expected rows below are what libvips 8.18 (sharp 0.35.5) produces for the same input.

    #[test]
    fn enlarges_like_libvips() {
        let enlarged = enlarge(&dot(), 5, 5, 1, 80, 80, 16.0, 16.0);
        let expected = numbers(
            "0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 10 23 39 58 78 99 121 143 165 186 204 221 235 246 253 \
             255 253 246 235 221 204 186 165 143 121 99 78 58 39 23 10 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0",
        );
        assert_eq!(enlarged[40 * 80..41 * 80], expected);
    }

    #[test]
    fn enlarges_by_an_uneven_factor_like_libvips() {
        let enlarged = enlarge(&dot(), 5, 5, 1, 73, 80, 73.0 / 5.0, 16.0);
        let expected = numbers(
            "0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 13 27 48 68 89 116 138 165 186 204 225 238 248 254 254 248 \
             238 225 204 186 165 138 116 89 68 48 27 13 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0",
        );
        assert_eq!(enlarged[40 * 73..41 * 73], expected);
    }

    #[test]
    fn repeats_the_edge_and_overshoots_next_to_it_like_libvips() {
        let mut cells = vec![0; 25];
        for row in 0..5 {
            cells[row * 5] = 200;
        }
        let enlarged = enlarge(&cells, 5, 5, 1, 80, 80, 16.0, 16.0);
        let expected = numbers(
            "213 214 215 215 214 212 210 205 200 193 183 172 159 146 131 116 100 84 69 54 41 28 17 7 0 0 0 0 0 0 0 0 \
             0 0 0 0 0 0 0 0",
        );
        assert_eq!(enlarged[40 * 80..40 * 80 + 40], expected);
    }

    #[test]
    fn enlarges_and_blurs_like_libvips() {
        let blurred = blur(&enlarge(&dot(), 5, 5, 1, 80, 80, 16.0, 16.0), 80, 80);
        let expected = numbers(
            "0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1 5 13 25 41 58 78 99 120 141 162 182 200 216 230 240 247 \
             249 247 240 230 216 200 182 162 141 120 99 78 58 41 25 13 5 1 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0",
        );
        assert_eq!(blurred[40 * 80..41 * 80], expected);
    }
}
