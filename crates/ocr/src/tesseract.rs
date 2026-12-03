//! Tesseract turns the prepared strips into words with their position. It runs
//! as a local program on the same machine; nothing leaves it.

use std::collections::BTreeMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use crate::types::OcrWord;

/// Page segmentation mode 7: the image is a single text line.
const SINGLE_LINE: &str = "7";

/// How Tesseract is called.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OcrConfig {
    /// Folder with the language model (`deu.traineddata`). The model ships with the
    /// repo (`tessdata/`), because the one packaged by Debian and Ubuntu reads
    /// receipts noticeably worse.
    pub tessdata_dir: PathBuf,
    /// The program to run; `tesseract` from the search path unless set otherwise.
    pub tesseract_bin: PathBuf,
    /// Name of the language model.
    pub language: String,
    /// Tesseract is stopped if one run takes longer than this.
    pub timeout: Duration,
    /// If set, the strips handed to Tesseract are kept in a new folder below this one, for troubleshooting.
    pub debug_dir: Option<PathBuf>,
}

impl OcrConfig {
    /// The usual settings: `tesseract` from the search path, language `deu`, 90 seconds.
    pub fn new(tessdata_dir: impl Into<PathBuf>) -> Self {
        Self {
            tessdata_dir: tessdata_dir.into(),
            tesseract_bin: PathBuf::from("tesseract"),
            language: "deu".to_owned(),
            timeout: Duration::from_secs(90),
            debug_dir: None,
        }
    }
}

/// Why a Tesseract run produced no result.
#[derive(Debug, thiserror::Error)]
pub enum TesseractError {
    #[error("Tesseract could not be started: {0}")]
    NotStarted(#[source] std::io::Error),
    #[error("Tesseract did not finish in time")]
    TimedOut,
    #[error("Tesseract exited with {}: {stderr}", .code.map_or_else(|| "a signal".to_owned(), |code| format!("code {code}")))]
    Failed {
        /// The exit code, if the program ended by itself.
        code: Option<i32>,
        /// What it wrote to its error output.
        stderr: String,
    },
    #[error("the strips could not be handed to Tesseract: {0}")]
    Io(#[from] std::io::Error),
}

/// Recognises the words of several images in one Tesseract run. The images are
/// files on disk (PNG, JPEG or PNM); the result has one list of words per image.
/// `list_file` is written by this function: it tells Tesseract which images to read.
pub fn recognize_images(
    files: &[PathBuf],
    list_file: &Path,
    config: &OcrConfig,
) -> Result<Vec<Vec<OcrWord>>, TesseractError> {
    if files.is_empty() {
        return Ok(Vec::new());
    }
    let mut list = String::new();
    for file in files {
        list.push_str(&file.to_string_lossy());
        list.push('\n');
    }
    std::fs::write(list_file, list)?;

    let mut command = Command::new(&config.tesseract_bin);
    command
        .arg(list_file)
        .arg("stdout")
        .arg("--tessdata-dir")
        .arg(&config.tessdata_dir)
        .args(["-l", &config.language, "--psm", SINGLE_LINE, "--dpi", "300"])
        // Words with their position as tab-separated values.
        .args(["-c", "tessedit_create_tsv=1"])
        // One thread: Tesseract's own threads do not help on single text lines, and on a machine
        // with few cores they get in each other's way until a run takes minutes.
        .env("OMP_THREAD_LIMIT", "1");

    let tsv = run(command, config.timeout)?;
    let mut pages = parse_tsv(&tsv);
    Ok((1..=files.len())
        .map(|page| {
            u32::try_from(page)
                .ok()
                .and_then(|page| pages.remove(&page))
                .unwrap_or_default()
        })
        .collect())
}

/// Tesseract's TSV output: one row per page, block, paragraph, line and word.
/// Returns the words (level 5) per page number, starting at 1.
pub fn parse_tsv(tsv: &str) -> BTreeMap<u32, Vec<OcrWord>> {
    let mut pages: BTreeMap<u32, Vec<OcrWord>> = BTreeMap::new();
    for row in tsv.split('\n') {
        let cells: Vec<&str> = row.split('\t').collect();
        if cells.len() < 12 || cells[0] != "5" {
            continue;
        }
        let text = cells[11..].join("\t");
        let text = text.trim();
        if text.is_empty() {
            continue;
        }
        let (Ok(page), Ok(confidence)) = (cells[1].trim().parse::<u32>(), cells[10].trim().parse::<f64>()) else {
            continue;
        };
        let pixels = |cell: &str| cell.trim().parse::<i32>().unwrap_or(0);
        pages.entry(page).or_default().push(OcrWord {
            text: text.to_owned(),
            left: pixels(cells[6]),
            top: pixels(cells[7]),
            width: pixels(cells[8]),
            height: pixels(cells[9]),
            confidence,
        });
    }
    pages
}

/// Runs the program to its end and returns what it wrote to its output.
fn run(mut command: Command, timeout: Duration) -> Result<String, TesseractError> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(TesseractError::NotStarted)?;

    // Both pipes are drained while the program runs; a full pipe would stall it.
    let drain = |pipe: Option<Box<dyn Read + Send>>| {
        thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut pipe) = pipe {
                // Whatever arrived before a read error is still worth having.
                let _ = pipe.read_to_end(&mut bytes);
            }
            bytes
        })
    };
    let stdout = drain(child.stdout.take().map(|pipe| Box::new(pipe) as Box<dyn Read + Send>));
    let stderr = drain(child.stderr.take().map(|pipe| Box::new(pipe) as Box<dyn Read + Send>));

    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < timeout => thread::sleep(Duration::from_millis(5)),
            Ok(None) => {
                // The program may have ended in this very moment; then there is nothing to stop.
                let _ = child.kill();
                let _ = child.wait();
                return Err(TesseractError::TimedOut);
            }
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(TesseractError::Io(error));
            }
        }
    };
    let stdout = stdout.join().unwrap_or_default();
    let stderr = stderr.join().unwrap_or_default();

    if status.success() {
        Ok(String::from_utf8_lossy(&stdout).into_owned())
    } else {
        Err(TesseractError::Failed {
            code: status.code(),
            stderr: String::from_utf8_lossy(&stderr).trim().to_owned(),
        })
    }
}
