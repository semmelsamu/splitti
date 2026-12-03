//! Helpers shared by the test files.
#![allow(dead_code)]

/// Small seeded random generator (mulberry32), so property tests are repeatable.
///
/// Bit for bit the generator of the TypeScript tests this suite was ported
/// from, so the random receipts are the same ones.
pub struct Seeded {
    state: u32,
}

pub fn seeded(seed: u32) -> Seeded {
    Seeded { state: seed }
}

impl Seeded {
    /// A number from 0 (included) to 1 (excluded).
    pub fn next(&mut self) -> f64 {
        self.state = self.state.wrapping_add(0x6d2b_79f5);
        let mut t = self.state;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        f64::from(t ^ (t >> 14)) / 4_294_967_296.0
    }

    /// Integer from min to max, both included.
    pub fn int(&mut self, min: i64, max: i64) -> i64 {
        min + (self.next() * (max - min + 1) as f64).floor() as i64
    }

    /// A non-empty random subset.
    pub fn subset(&mut self, values: &[i64]) -> Vec<i64> {
        let picked: Vec<i64> = values.iter().copied().filter(|_| self.next() < 0.5).collect();
        if picked.is_empty() {
            vec![values[(self.next() * values.len() as f64).floor() as usize]]
        } else {
            picked
        }
    }
}

/// FNV-style checksum, used to pin results to what the TypeScript original computed.
pub struct Checksum(pub u32);

impl Checksum {
    pub fn new() -> Self {
        Self(2_166_136_261)
    }

    pub fn mix(&mut self, value: i64) {
        self.0 = (self.0 ^ value as u32).wrapping_mul(16_777_619);
    }
}
