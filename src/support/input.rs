//! Reading the JSON a request carries: every problem is one English sentence for the interface.

use laravel::prelude::*;
use serde_json::{Map, Value};

use super::{ApiError, ApiResult};

const GENERIC: &str = "The input is invalid.";

/// The fields of a JSON object sent as the request body.
pub struct Fields(Map<String, Value>);

impl Fields {
    pub fn read(request: &Request) -> ApiResult<Self> {
        let content = request.content().map(|content| content.as_ref()).unwrap_or_default();
        let value: Value = serde_json::from_slice(content)
            .map_err(|_| ApiError::invalid("The request does not contain valid JSON."))?;

        Self::from_value(&value)
    }

    pub fn from_value(value: &Value) -> ApiResult<Self> {
        match value {
            Value::Object(map) => Ok(Self(map.clone())),
            _ => Err(ApiError::invalid(GENERIC)),
        }
    }

    pub fn get(&self, key: &str) -> Option<&Value> {
        self.0.get(key)
    }

    pub fn has(&self, key: &str) -> bool {
        self.0.contains_key(key)
    }

    /// A name: trimmed, not empty, at most 40 characters. `what` starts the sentence ("The name").
    pub fn name(&self, key: &str, what: &str) -> ApiResult<String> {
        name(self.get(key), what)
    }

    pub fn optional_name(&self, key: &str, what: &str) -> ApiResult<Option<String>> {
        self.get(key).map(|value| name(Some(value), what)).transpose()
    }
}

pub fn name(value: Option<&Value>, what: &str) -> ApiResult<String> {
    text(
        value,
        &format!("{what} is missing."),
        40,
        &format!("{what} is too long (at most 40 characters)."),
    )
}

/// A text: trimmed, not empty, at most `max` characters (counted as JavaScript does).
pub fn text(value: Option<&Value>, missing: &str, max: usize, too_long: &str) -> ApiResult<String> {
    let Some(Value::String(text)) = value else {
        return Err(ApiError::invalid(missing));
    };

    let text = text.trim();
    if text.is_empty() {
        return Err(ApiError::invalid(missing));
    }
    if text.encode_utf16().count() > max {
        return Err(ApiError::invalid(too_long));
    }

    Ok(text.to_owned())
}

/// A whole number, also when JSON writes it as `12.0`.
pub fn integer(value: &Value) -> Option<i64> {
    let number = value.as_number()?;
    if let Some(integer) = number.as_i64() {
        return Some(integer);
    }

    let float = number.as_f64()?;
    (float.fract() == 0.0 && float.abs() < 9_007_199_254_740_992.0).then_some(float as i64)
}

/// The id of something in the database: a positive whole number.
pub fn id(value: Option<&Value>, missing: &str) -> ApiResult<i64> {
    match value {
        Some(Value::Number(_)) => integer(value.unwrap_or(&Value::Null))
            .filter(|id| *id > 0)
            .ok_or_else(|| ApiError::invalid(GENERIC)),
        _ => Err(ApiError::invalid(missing)),
    }
}

/// An amount in whole cents between minus and plus 100,000 euros. `what` starts the sentence.
pub fn cents(value: Option<&Value>, what: &str) -> ApiResult<i64> {
    let Some(Value::Number(_)) = value else {
        return Err(ApiError::invalid(format!("{what} is missing.")));
    };
    let Some(cents) = integer(value.unwrap_or(&Value::Null)) else {
        return Err(ApiError::invalid(format!("{what} must be a whole number of cents.")));
    };
    if !(-10_000_000..=10_000_000).contains(&cents) {
        return Err(ApiError::invalid(format!("{what} is too large.")));
    }

    Ok(cents)
}

/// A calendar date `YYYY-MM-DD` that exists.
pub fn date(value: Option<&Value>) -> ApiResult<String> {
    let Some(Value::String(date)) = value else {
        return Err(ApiError::invalid("The date is missing."));
    };
    if !super::time::is_calendar_date(date) {
        return Err(ApiError::invalid("The date is invalid."));
    }

    Ok(date.clone())
}

pub fn generic() -> ApiError {
    ApiError::invalid(GENERIC)
}
