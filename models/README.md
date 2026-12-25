# The bill reader's models

Used by `src/lib/ocr.ts`, on the server only.

| File | What it does | From |
|---|---|---|
| `det.onnx` | Finds the text in a photo | PP-OCRv6 small detection, unchanged |
| `rec.onnx` | Reads one piece of text | PP-OCRv6 small recognition, **changed**: only the characters in `chars.txt` are left (see `slim.py`) |
| `chars.txt` | What the reader can answer, in order | |

The original models are by the PaddleOCR project (copyright Baidu and/or the PaddleOCR rights holders), converted to ONNX by RapidOCR 3.10.1, and licensed under the Apache License 2.0 (`LICENSE`).
SHA-256 of the originals: detection `090f04ab…1ff94f`, recognition `6f327246…c14884`.
