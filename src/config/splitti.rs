use laravel::config::Section;

#[derive(Clone, Section)]
pub struct Splitti {
    /// Where the receipt images live, next to the database (`/data` in the container).
    #[env("DATA_DIR", default = "data")]
    pub data_dir: String,

    /// The folder holding `deu.traineddata` for Tesseract.
    #[env("TESSDATA_DIR", default = "tessdata")]
    pub tessdata_dir: String,
}
