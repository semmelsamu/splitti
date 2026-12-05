use laravel::errors::Errors;
use laravel::prelude::*;
use serde_json::json;

/// An error the API answers with: a status, a code for programs and an English sentence for the interface.
#[derive(Debug, Clone, thiserror::Error)]
#[error("{message}")]
pub struct ApiError {
    pub status: u16,
    pub code: &'static str,
    pub message: String,
}

impl ApiError {
    pub fn new(status: u16, code: &'static str, message: impl Into<String>) -> Self {
        Self {
            status,
            code,
            message: message.into(),
        }
    }

    pub fn invalid(message: impl Into<String>) -> Self {
        Self::new(400, "invalid", message)
    }

    pub fn not_found() -> Self {
        Self::new(404, "not_found", "That does not exist in this group.")
    }

    pub fn unknown_group() -> Self {
        Self::new(404, "not_found", "This group does not exist. Is the link correct?")
    }

    pub fn unknown_endpoint() -> Self {
        Self::new(404, "not_found", "This endpoint does not exist.")
    }

    fn for_status(status: StatusCode) -> Self {
        match status.as_u16() {
            // The framework reads the body before the handler runs and refuses JSON it cannot parse.
            400 => Self::invalid("The request does not contain valid JSON."),
            404 => Self::unknown_endpoint(),
            405 => Self::new(405, "method_not_allowed", "This endpoint does not accept this method."),
            413 => Self::new(413, "too_large", "The request is too large."),
            status @ 400..=499 => Self::new(status, "invalid", "The input is invalid."),
            status => Self::new(status, "internal", "An error occurred on the server."),
        }
    }

    fn render(&self) -> Response {
        let status = StatusCode::from_u16(self.status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let body = json!({ "error": self.code, "message": self.message });

        (status, Json(body)).with_header("cache-control", "no-store")
    }
}

/// Every error below `/api/` leaves in the contract's shape, whoever raised it.
pub fn register(errors: &mut Errors) {
    // An `ApiError` carries its own status. The framework sees it as a failure, so it must not be reported.
    errors.dont_report::<ApiError>();

    errors.respond(|response, error, request| {
        if !request.path().starts_with("/api/") {
            return response;
        }

        match error.downcast_ref::<ApiError>() {
            Some(error) => error.render(),
            None => ApiError::for_status(error.status()).render(),
        }
    });
}
