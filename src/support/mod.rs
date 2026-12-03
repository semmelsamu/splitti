pub mod api_error;
pub mod input;
pub mod member_colors;
pub mod time;

pub use api_error::ApiError;

pub type ApiResult<T> = Result<T, ApiError>;
