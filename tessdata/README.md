# Language model for text recognition

`deu.traineddata` is Tesseract's standard German model, taken over unchanged:

- Source: <https://github.com/tesseract-ocr/tessdata>, version 4.1.0, file `deu.traineddata`
- SHA-256: `896b3b4956503ab9daa10285db330881b2d74b70d889b79262cc534b9ec699a4`
- License: Apache 2.0 (see `LICENSE` in this folder)

Why is it in the repo? Linux distributions ship different models: Debian and Ubuntu the small "fast" model (1.5 MB), others the standard model (15 MB). On the test receipts the small model reads noticeably worse (for example "2,19" instead of "2,79"). With the file in the repo, container, development and tests use the same model, and the container builds without a further download. Reasons and alternatives are in `docs/DECISIONS.md`.

A different model can be set via the environment variable `TESSDATA_DIR` (folder containing `deu.traineddata`).
