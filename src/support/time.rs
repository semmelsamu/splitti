use laravel::prelude::*;
use laravel::time::civil::Date;

/// The current instant as ISO-8601 in UTC with milliseconds, the form every timestamp of the API has.
pub fn now_iso() -> String {
    laravel::now().timestamp().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string()
}

/// Today's calendar date in UTC as `YYYY-MM-DD`.
pub fn today() -> String {
    laravel::now().timestamp().format("%Y-%m-%d").to_string()
}

/// Whether the text is a calendar date that exists, written as `YYYY-MM-DD`.
pub fn is_calendar_date(text: &str) -> bool {
    let bytes = text.as_bytes();
    let shaped = bytes.len() == 10
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            4 | 7 => *byte == b'-',
            _ => byte.is_ascii_digit(),
        });

    shaped && text.parse::<Date>().is_ok()
}

/// `2026-11-07` as `07.11.2026`.
pub fn german_date(date: &str) -> String {
    let mut parts = date.split('-');
    let (year, month, day) = (
        parts.next().unwrap_or(""),
        parts.next().unwrap_or(""),
        parts.next().unwrap_or(""),
    );

    format!("{day}.{month}.{year}")
}
