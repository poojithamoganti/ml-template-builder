"""
app/services/pdf_renderer.py

Converts PDF pages to PNG images using pypdfium2 (PDFium backend).
pypdfium2 is faster than PyMuPDF, has no GPL issues, and works well
in a container environment without extra system deps.

Rendered images are cached on disk at:
  /app/uploads/{session_id}/pages/{doc_id}/page_{n}.png

Legacy flat paths (/pages/page_{n}.png) are still resolved by get_page_path for older sessions.

Coordinate system note:
  Azure OCR bbox is in INCHES at resX/resY DPI (typically 72).
  PDFium renders at a chosen DPI. We render at 150 DPI for crisp display.
  The frontend scales bbox coords from inch→px using the render DPI.
"""
import io
import os
from pathlib import Path

import pypdfium2 as pdfium
from PIL import Image

import structlog

log = structlog.get_logger()

RENDER_DPI = 150          # render resolution — good balance of quality vs size
SCALE      = RENDER_DPI / 72.0   # PDFium uses 72pt internally; scale factor


def _upload_root(session_id: str) -> Path:
    base = Path(os.getenv("UPLOAD_DIR", "/app/uploads"))
    return base / session_id


def _page_dir(session_id: str, doc_id: str = "doc_0") -> Path:
    d = _upload_root(session_id) / "pages" / doc_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def render_pdf_pages(pdf_path: str, session_id: str, doc_id: str = "doc_0") -> list[str]:
    """
    Render every page of a PDF to PNG files.
    Returns list of absolute file paths, one per page (0-indexed).
    Idempotent — skips pages already on disk.
    """
    page_dir = _page_dir(session_id, doc_id)
    pdf      = pdfium.PdfDocument(pdf_path)
    n_pages  = len(pdf)
    paths    = []

    log.info("pdf_renderer.start", session_id=session_id, pages=n_pages, dpi=RENDER_DPI)

    for i in range(n_pages):
        out_path = page_dir / f"page_{i}.png"
        if not out_path.exists():
            page   = pdf[i]
            bitmap = page.render(scale=SCALE, rotation=0)
            pil_img: Image.Image = bitmap.to_pil()
            pil_img.save(str(out_path), format="PNG", optimize=True)
            log.debug("pdf_renderer.page", page=i, path=str(out_path))
        paths.append(str(out_path))

    pdf.close()
    log.info("pdf_renderer.done", session_id=session_id, count=len(paths))
    return paths


def get_page_path(session_id: str, page_index: int, doc_id: str = "doc_0") -> Path | None:
    """Return path to a rendered page PNG, or None if not yet rendered."""
    p = _page_dir(session_id, doc_id) / f"page_{page_index}.png"
    if p.exists():
        return p
    legacy = _upload_root(session_id) / "pages" / f"page_{page_index}.png"
    return legacy if legacy.exists() else None


def get_page_count(session_id: str, doc_id: str | None = None) -> int:
    """Return page count for one document, or total pages across all docs if doc_id is None."""
    root = _upload_root(session_id) / "pages"
    if not root.exists():
        return 0
    if doc_id:
        return len(list(_page_dir(session_id, doc_id).glob("page_*.png")))
    total = 0
    # Nested doc_* folders
    for sub in sorted(root.iterdir()):
        if sub.is_dir():
            total += len(list(sub.glob("page_*.png")))
    # Legacy flat layout
    if total == 0:
        total = len(list(root.glob("page_*.png")))
    return total


def list_document_page_counts(session_id: str) -> list[tuple[str, int]]:
    """Return [(doc_id, page_count), ...] for the session."""
    root = _upload_root(session_id) / "pages"
    out: list[tuple[str, int]] = []
    if not root.exists():
        return out
    for sub in sorted(root.iterdir()):
        if sub.is_dir():
            n = len(list(sub.glob("page_*.png")))
            if n:
                out.append((sub.name, n))
    if not out:
        n = len(list(root.glob("page_*.png")))
        if n:
            out.append(("doc_0", n))
    return out
