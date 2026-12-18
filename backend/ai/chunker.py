"""Pemotong dokumen berbasis hierarki sub-judul untuk basis pengetahuan Monitora."""

import asyncio
from io import BytesIO
from pathlib import Path
import re

import pymupdf
from docx import Document as DocxDocument
from langchain_text_splitters import RecursiveCharacterTextSplitter

_HEADING_PATTERN = re.compile(r"^(#{1,6})\s+(.+)$")
_NUMBERED_HEADING_PATTERN = re.compile(r"^(\d+(?:\.\d+)*)\s+([A-Z][^\n]{2,120})$")
_SUB_SPLITTER = RecursiveCharacterTextSplitter(
    chunk_size=1200,
    chunk_overlap=180,
    separators=["\n\n", "\n", ". ", " ", ""],
)


def extract_text_from_bytes(filename: str, raw_bytes: bytes) -> str:
    """Mengekstrak teks mentah dari berkas MD, TXT, PDF, atau DOCX."""
    ext = Path(filename).suffix.lower().lstrip(".")
    if ext in {"md", "txt"}:
        return raw_bytes.decode("utf-8", errors="replace")

    if ext == "pdf":
        parts: list[str] = []
        with pymupdf.open(stream=raw_bytes, filetype="pdf") as doc:
            for page in doc:
                text = page.get_text("text") or ""
                if text.strip():
                    parts.append(text.strip())
        return "\n\n".join(parts)

    if ext == "docx":
        doc = DocxDocument(BytesIO(raw_bytes))
        lines: list[str] = []
        for para in doc.paragraphs:
            text = para.text.strip()
            if not text:
                continue
            style_name = (para.style.name or "").lower() if para.style else ""
            if "heading 1" in style_name:
                lines.append(f"# {text}")
            elif "heading 2" in style_name:
                lines.append(f"## {text}")
            elif "heading 3" in style_name:
                lines.append(f"### {text}")
            else:
                lines.append(text)
        return "\n".join(lines)

    raise ValueError(f"Format berkas tidak didukung: .{ext}")


def split_document_by_subheadings(filename: str, raw_bytes: bytes) -> list[dict[str, str | int]]:
    """Memotong dokumen berdasarkan sub-judul dan menjaga hierarki heading pada tiap chunk."""
    text = extract_text_from_bytes(filename, raw_bytes)
    lines = text.splitlines()

    sections: list[tuple[str, str]] = []
    heading_stack: list[tuple[int, str]] = []
    buffer: list[str] = []

    def _flush() -> None:
        content = "\n".join(buffer).strip()
        if not content:
            return
        hierarchy = " > ".join(title for _, title in heading_stack) or filename
        sections.append((hierarchy, content))

    for line in lines:
        stripped = line.strip()
        md_match = _HEADING_PATTERN.match(stripped)
        num_match = _NUMBERED_HEADING_PATTERN.match(stripped) if not md_match else None

        if md_match:
            _flush()
            buffer.clear()
            level = len(md_match.group(1))
            title = md_match.group(2).strip()
            heading_stack = [item for item in heading_stack if item[0] < level]
            heading_stack.append((level, title))
            buffer.append(stripped)
        elif num_match:
            _flush()
            buffer.clear()
            level = num_match.group(1).count(".") + 1
            title = f"{num_match.group(1)} {num_match.group(2).strip()}"
            heading_stack = [item for item in heading_stack if item[0] < level]
            heading_stack.append((level, title))
            buffer.append(stripped)
        else:
            buffer.append(line)

    _flush()

    chunks: list[dict[str, str | int]] = []
    chunk_idx = 0
    for hierarchy, section_text in sections:
        if len(section_text) <= 1300:
            chunks.append(
                {
                    "chunk_index": chunk_idx,
                    "heading_hierarchy": hierarchy[:500],
                    "content": section_text,
                }
            )
            chunk_idx += 1
        else:
            for part in _SUB_SPLITTER.split_text(section_text):
                cleaned = part.strip()
                if not cleaned:
                    continue
                chunks.append(
                    {
                        "chunk_index": chunk_idx,
                        "heading_hierarchy": hierarchy[:500],
                        "content": cleaned,
                    }
                )
                chunk_idx += 1

    return chunks


async def run_chunking_async(filename: str, raw_bytes: bytes) -> list[dict[str, str | int]]:
    """Menjalankan pemotongan dokumen di thread pool agar tidak memblokir event loop."""
    return await asyncio.to_thread(split_document_by_subheadings, filename, raw_bytes)
