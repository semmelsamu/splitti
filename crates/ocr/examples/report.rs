//! Runs the text recognition on the three test photos and writes docs/OCR-BERICHT-0.3.md.
//!
//! ```sh
//! cargo run --release -p splitti-ocr --example report
//! ```
//!
//! The result depends on the Tesseract version, so the report states it. `TESSERACT_BIN`
//! names another program than `tesseract`, `TESSDATA_DIR` another folder than `tessdata/`.

use std::collections::HashSet;
use std::error::Error;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use splitti_ocr::{OcrConfig, ParsedItem, ParsedReceipt, recognize_receipt};

struct Fixture {
    name: &'static str,
    title: &'static str,
    /// What the photo looks like, for the reader of the report.
    condition: &'static str,
    /// Hand-written notes per expected label (or "label|amount"): marker on the
    /// photo, template differs from the photo.
    notes: &'static [(&'static str, &'static str)],
}

const MARKER: &str = "Preis auf dem Foto mit Textmarker übermalt";
const BOXED: &str = "Preis auf dem Foto von Hand eingerahmt";

const FIXTURES: [Fixture; 3] = [
    Fixture {
        name: "a",
        title: "Zettel A",
        condition: "unmarkiert, stark zerknittert, Schlagschatten an den Falten",
        notes: &[],
    },
    Fixture {
        name: "b",
        title: "Zettel B",
        condition: "sieben Preise mit orangem Textmarker übermalt, zerknittert, leicht schräg",
        notes: &[
            ("Paul. Spezi Zero", MARKER),
            ("Pfandartikel|25", MARKER),
            ("Iglo Brokkoli", MARKER),
            ("Rotbusch Sahne-Ka.", MARKER),
            ("Maultaschen vegan", MARKER),
            (
                "Kartoffeln 2,5kg",
                "Preis auf dem Foto mit Textmarker übermalt. Vorlage weicht vom Foto ab: Das Foto zeigt „2,5Kg“",
            ),
            ("Kveg. Tofu Natur", MARKER),
            (
                "Gelbstecker 10 st.",
                "Vorlage weicht vom Foto ab: Das Foto zeigt „10 St.“",
            ),
        ],
    },
    Fixture {
        name: "c",
        title: "Zettel C",
        condition: "fünf Preise mit grünem Stift eingerahmt, Handschrift am Kopf, zerknittert",
        notes: &[
            (
                "Teek.Türk.Apfel",
                "Vorlage weicht vom Foto ab: Das Foto zeigt 2,49. Preis auf dem Foto von Hand eingerahmt",
            ),
            ("Teek.Strawb.Chees.", BOXED),
            ("K.Sandwichtoast VK", "Vorlage weicht vom Foto ab: Das Foto zeigt 1,19"),
            ("Barilla Pesto Ros.", BOXED),
            ("Ba.Pesto getr.Tom.", BOXED),
            ("Äpfel Pink Lady kg", BOXED),
        ],
    },
];

fn tesseract_version(program: &Path) -> String {
    match Command::new(program).arg("--version").output() {
        Ok(output) => {
            // Older versions print it to the error output.
            let text = if output.stdout.is_empty() {
                output.stderr
            } else {
                output.stdout
            };
            String::from_utf8_lossy(&text)
                .lines()
                .next()
                .unwrap_or("unbekannt")
                .trim()
                .to_owned()
        }
        Err(_) => "nicht gefunden".to_owned(),
    }
}

/// 1163 → "11,63"; -50 → "-0,50".
fn format_cents(cents: i64) -> String {
    let sign = if cents < 0 { "-" } else { "" };
    let abs = cents.unsigned_abs();
    format!("{sign}{},{:02}", abs / 100, abs % 100)
}

/// Levenshtein distance.
fn distance(a: &str, b: &str) -> usize {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    let mut previous: Vec<usize> = (0..=b.len()).collect();
    for i in 1..=a.len() {
        let mut current = vec![i];
        for j in 1..=b.len() {
            let substitution = previous[j - 1] + usize::from(a[i - 1] != b[j - 1]);
            current.push(substitution.min(previous[j] + 1).min(current[j - 1] + 1));
        }
        previous = current;
    }
    previous[b.len()]
}

struct Row<'a> {
    expected: &'a ParsedItem,
    got: Option<&'a ParsedItem>,
    label_ok: bool,
    amount_ok: bool,
    note: &'static str,
}

/// Pairs every expected position with the recognised position whose name is
/// most similar; each recognised position is used once. Independent of order,
/// because one template lists three lines in a different order than the photo.
fn align<'a>(expected: &'a [ParsedItem], got: &'a [ParsedItem], notes: &[(&str, &'static str)]) -> Vec<Row<'a>> {
    // (expected, got, cost)
    let mut pairs: Vec<(usize, usize, f64)> = Vec::new();
    for (e, item) in expected.iter().enumerate() {
        for (g, candidate) in got.iter().enumerate() {
            let length = item.label.chars().count().max(candidate.label.chars().count()).max(1);
            let cost = distance(&item.label.to_lowercase(), &candidate.label.to_lowercase()) as f64 / length as f64
                + if item.amount_cents == candidate.amount_cents {
                    0.0
                } else {
                    0.01
                };
            pairs.push((e, g, cost));
        }
    }
    pairs.sort_by(|a, b| a.2.total_cmp(&b.2));

    let mut matched: Vec<Option<usize>> = vec![None; expected.len()];
    let mut taken: HashSet<usize> = HashSet::new();
    for (e, g, cost) in pairs {
        if cost > 0.6 {
            break;
        }
        if matched[e].is_some() || taken.contains(&g) {
            continue;
        }
        matched[e] = Some(g);
        taken.insert(g);
    }

    let note_for = |item: &ParsedItem| {
        let with_amount = format!("{}|{}", item.label, item.amount_cents);
        let find = |key: &str| notes.iter().find(|(label, _)| *label == key).map(|(_, note)| *note);
        find(&item.label).or_else(|| find(&with_amount)).unwrap_or("")
    };
    expected
        .iter()
        .zip(matched)
        .map(|(item, g)| {
            let found = g.map(|g| &got[g]);
            Row {
                expected: item,
                got: found,
                label_ok: found.is_some_and(|found| found.label == item.label),
                amount_ok: found.is_some_and(|found| found.amount_cents == item.amount_cents),
                note: note_for(item),
            }
        })
        .collect()
}

fn verdict(row: &Row) -> &'static str {
    match (row.got.is_some(), row.label_ok, row.amount_ok) {
        (false, _, _) => "nicht erkannt",
        (true, true, true) => "stimmt",
        (true, false, true) => "Betrag stimmt, Bezeichnung weicht ab",
        (true, true, false) => "Betrag weicht ab",
        (true, false, false) => "Betrag und Bezeichnung weichen ab",
    }
}

fn cell(text: &str) -> String {
    text.replace('|', "\\|")
}

fn yes_no(value: Option<bool>) -> &'static str {
    match value {
        None => "nicht prüfbar",
        Some(true) => "ja",
        Some(false) => "nein",
    }
}

fn total_text(total: Option<i64>) -> String {
    total.map_or_else(|| "nicht erkannt".to_owned(), format_cents)
}

fn main() -> Result<(), Box<dyn Error>> {
    let repo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let fixtures = repo.join("tests/fixtures/receipts");
    let output = repo.join("docs/OCR-BERICHT-0.3.md");

    let mut config =
        OcrConfig::new(std::env::var_os("TESSDATA_DIR").map_or_else(|| repo.join("tessdata"), PathBuf::from));
    if let Some(program) = std::env::var_os("TESSERACT_BIN") {
        config.tesseract_bin = PathBuf::from(program);
    }

    let mut summary: Vec<String> = Vec::new();
    let mut details: Vec<String> = Vec::new();

    for fixture in &FIXTURES {
        let image = std::fs::read(fixtures.join(format!("kaufland-{}.png", fixture.name)))?;
        let expected: ParsedReceipt = serde_json::from_slice(&std::fs::read(
            fixtures.join(format!("kaufland-{}.expected.json", fixture.name)),
        )?)?;
        let started = Instant::now();
        let recognition = recognize_receipt(&image, &config)?;
        let seconds = started.elapsed().as_secs_f64();
        let (receipt, checks) = (&recognition.receipt, &recognition.checks);
        let rows = align(&expected.items, &receipt.items, fixture.notes);

        let amounts_ok = rows.iter().filter(|row| row.amount_ok).count();
        let labels_ok = rows.iter().filter(|row| row.label_ok).count();
        let total = expected.items.len();
        let extra = receipt.items.len() - rows.iter().filter(|row| row.got.is_some()).count();

        println!(
            "{}: {amounts_ok}/{total} Beträge, {labels_ok}/{total} Bezeichnungen, {seconds:.1} s",
            fixture.title
        );

        summary.push(format!(
            "| {} | {} von {total} | {amounts_ok} von {total} | {labels_ok} von {total} | {} (erwartet {}) | {} | {} (erwartet {}) |",
            fixture.title,
            receipt.items.len(),
            total_text(receipt.detected_total_cents),
            format_cents(expected.detected_total_cents.unwrap_or(0)),
            yes_no(checks.total_matches),
            receipt.date.as_deref().unwrap_or("kein Datum"),
            expected.date.as_deref().unwrap_or("kein Datum"),
        ));

        details.push(format!("## {}", fixture.title));
        details.push(String::new());
        details.push(format!(
            "Foto: `tests/fixtures/receipts/kaufland-{}.png` – {}.",
            fixture.name, fixture.condition
        ));
        details.push(String::new());
        details.push("| Erwartet | Betrag | Erkannt | Betrag | Ergebnis | Hinweis |".to_owned());
        details.push("| --- | ---: | --- | ---: | --- | --- |".to_owned());
        for row in &rows {
            details.push(format!(
                "| {} | {} | {} | {} | {}{} | {} |",
                cell(&row.expected.label),
                format_cents(row.expected.amount_cents),
                row.got.map_or_else(|| "–".to_owned(), |got| cell(&got.label)),
                row.got
                    .map_or_else(|| "–".to_owned(), |got| format_cents(got.amount_cents)),
                verdict(row),
                if row.got.is_some_and(|got| got.needs_review) {
                    " (zur Prüfung markiert)"
                } else {
                    ""
                },
                row.note,
            ));
        }
        details.push(String::new());
        if extra > 0 {
            details.push(format!(
                "Zusätzlich erkannte Positionen ohne Gegenstück in der Vorlage: {extra}."
            ));
            details.push(String::new());
        }
        let tax_text: Vec<String> = expected
            .tax_gross_cents
            .iter()
            .map(|(code, want)| {
                format!(
                    "{code} {} (erwartet {})",
                    total_text(receipt.tax_gross_cents.get(code).copied()),
                    format_cents(*want)
                )
            })
            .collect();
        details.push(format!(
            "- Summe der erkannten Positionen: {}; erkannte Zettelsumme: {}.",
            format_cents(checks.items_sum_cents),
            total_text(receipt.detected_total_cents),
        ));
        details.push(format!(
            "- Steuertabelle (Brutto): {}; Abgleich mit den Positionen: {}.",
            tax_text.join(", "),
            yes_no(checks.tax_table_matches),
        ));
        details.push(String::new());
        details.push("<details><summary>Gelesene Textzeilen</summary>".to_owned());
        details.push(String::new());
        details.push("```text".to_owned());
        details.extend(recognition.lines.iter().cloned());
        details.push("```".to_owned());
        details.push(String::new());
        details.push("</details>".to_owned());
        details.push(String::new());
    }

    let mut report: Vec<String> = vec![
        "# Ergebnis der Texterkennung an den drei Testfotos (Version 0.3)".to_owned(),
        String::new(),
        "Dieser Bericht wird von `cargo run --release -p splitti-ocr --example report` erzeugt (`crates/ocr/examples/report.rs`). Er vergleicht, was die Erkennung aus den drei Fotos liest, mit den erwarteten Ergebnissen in `tests/fixtures/receipts/*.expected.json`. Der Bericht zur Version 0.2 steht unverändert in `docs/OCR-BERICHT.md`.".to_owned(),
        String::new(),
        format!("- Erkennung: {}, Sprachpaket `{}`", tesseract_version(&config.tesseract_bin), config.language),
        "- Weg: Vorverarbeitung (Crate `image` und eigene Pixelroutinen) → Textfragmente finden → Tesseract liest jedes Fragment → Zeilen bilden → Kaufland-Regelwerk".to_owned(),
        "- Die Spalte „Hinweis“ ist von Hand gepflegt: Sie nennt Stellen, die auf dem Foto markiert sind, und Stellen, an denen die abgetippte Vorlage vom Foto abweicht.".to_owned(),
        String::new(),
        "## Zusammenfassung".to_owned(),
        String::new(),
        "| Zettel | Positionen erkannt | Beträge richtig | Bezeichnungen exakt | Zettelsumme | Positionen ergeben die Zettelsumme | Datum |".to_owned(),
        "| --- | --- | --- | --- | --- | --- | --- |".to_owned(),
    ];
    report.extend(summary);
    report.push(String::new());
    report.push("Lesehilfe: „Beträge richtig“ und „Bezeichnungen exakt“ zählen gegen die Vorlage. Bei Zettel C weicht die Vorlage in zwei Zeilen vom Foto ab (siehe unten), dort kann die Erkennung die Vorlage nicht treffen.".to_owned());
    report.push(String::new());
    report.extend(details);

    std::fs::write(&output, report.join("\n"))?;
    println!("geschrieben: docs/OCR-BERICHT-0.3.md");
    Ok(())
}
