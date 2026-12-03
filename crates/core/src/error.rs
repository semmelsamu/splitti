//! The error type shared by all calculations.

use std::fmt;

/// Why a calculation was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    /// An amount or an intermediate result does not fit the integer types used.
    Overflow,
    /// The balances handed to [`settle`](crate::settle()) do not add up to zero.
    Unbalanced {
        /// What they add up to instead, in cents.
        sum: i128,
    },
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Overflow => write!(f, "amount out of range"),
            Self::Unbalanced { sum } => write!(f, "balances do not add up to zero: {sum}"),
        }
    }
}

impl std::error::Error for Error {}
