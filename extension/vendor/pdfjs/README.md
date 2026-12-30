Unmodified files from the npm package `pdfjs-dist` 6.5.438 (Apache License 2.0,
see `LICENSE`), except `viewer.css`. Source: https://github.com/mozilla/pdf.js

- `pdf.min.mjs`, `pdf.worker.min.mjs`: from `legacy/build/`, for older Chrome.
- `pdf_viewer.mjs`: from `legacy/web/`. The three versions must match.
- `viewer.css`: the rules of `legacy/web/pdf_viewer.css` that the reader needs,
  shortened.
- `cmaps/`: character maps for Chinese, Japanese and Korean fonts. Without them
  English text set in such a font is lost too.
- `fonts/`: from `standard_fonts/`, only the two that no computer has.
- `images/`: from `legacy/web/images/`, the marks of comments.
- `wasm/`: decoders for the JBIG2 and JPEG 2000 pictures common in scanned
  books, and for colour profiles.
