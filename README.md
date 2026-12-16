# DriveLink PDF Generator

A 100% client-side web app (hosted on GitHub Pages) that creates an A4 PDF cover page with:
- **Title** at the top (full Hindi / Devanagari & English support)
- **Optional Poster / Cover Image** in the center with **Automatic Title Extraction (Hindi + English OCR via Tesseract.js)** on upload
- **Single or Multiple Clickable Google Drive Download Buttons & Links** on Page 1 (embedded via PDF `/Subtype /Link` URI annotations, with an optional `+ Add Link` button for up to 10 links)
- **Optional PDF Prepend** to attach the generated cover page in front of an existing PDF

## Local Verification
Open `index.html` via any static file server (e.g. `python3 -m http.server 8080`) or deploy directly to GitHub Pages.
