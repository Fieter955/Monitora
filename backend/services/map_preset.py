import base64
import binascii
import re
import xml.etree.ElementTree as ET

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from core.exceptions import (
    DuplicateDataError,
    NotFoundError,
    PayloadTooLargeError,
    UnprocessableEntityError,
    UnsupportedMediaTypeError,
)
from models.location import MapElementPreset
from schemas.location import MapPresetCreate

MAX_IMAGE_BYTES = 300 * 1024
DATA_URL_RE = re.compile(
    r"^data:(image/png|image/jpeg|image/webp|image/svg\+xml);base64,([A-Za-z0-9+/=\s]+)$"
)
DANGEROUS_SVG_RE = re.compile(
    r"<!(?:DOCTYPE|ENTITY)|<\s*(?:script|foreignObject)\b|"
    r"\bon[a-z]+\s*=|javascript:|vbscript:",
    re.IGNORECASE,
)
EXTERNAL_HREF_RE = re.compile(
    r"""(?:xlink:)?href\s*=\s*["']\s*(?!#|data:image/)([^"']+)["']""",
    re.IGNORECASE,
)


def _validate_svg(raw_bytes: bytes) -> None:
    try:
        text = raw_bytes.decode("utf-8").lstrip("\ufeff \t\r\n")
    except UnicodeDecodeError as exc:
        raise UnprocessableEntityError("File SVG harus berupa teks UTF-8 yang valid") from exc

    if DANGEROUS_SVG_RE.search(text):
        raise UnprocessableEntityError("File SVG mengandung elemen atau skrip yang tidak diizinkan")
    if EXTERNAL_HREF_RE.search(text):
        raise UnprocessableEntityError("File SVG tidak boleh merujuk ke tautan eksternal")

    try:
        root = ET.fromstring(text)
    except ET.ParseError as exc:
        raise UnprocessableEntityError("Struktur XML SVG tidak valid") from exc

    local_tag = root.tag.rsplit("}", 1)[-1].lower()
    if local_tag != "svg":
        raise UnprocessableEntityError("Elemen akar file SVG harus berupa <svg>")


def _parse_and_validate_image(data_url: str) -> tuple[str, str]:
    match = DATA_URL_RE.match(data_url.strip())
    if not match:
        raise UnsupportedMediaTypeError(
            "Format gambar harus berupa data URL PNG, JPG, WEBP, atau SVG"
        )
    mime = match.group(1)
    b64_payload = re.sub(r"\s+", "", match.group(2))
    try:
        raw_bytes = base64.b64decode(b64_payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise UnprocessableEntityError("Data gambar base64 tidak valid") from exc

    if len(raw_bytes) == 0:
        raise UnprocessableEntityError("File gambar kosong")
    if len(raw_bytes) > MAX_IMAGE_BYTES:
        raise PayloadTooLargeError("Ukuran gambar maksimal 300 KB")

    if mime == "image/png" and not raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        raise UnprocessableEntityError("Isi file tidak cocok dengan format PNG")
    if mime == "image/jpeg" and not raw_bytes.startswith(b"\xff\xd8\xff"):
        raise UnprocessableEntityError("Isi file tidak cocok dengan format JPEG")
    if mime == "image/webp" and not (
        len(raw_bytes) >= 12 and raw_bytes[:4] == b"RIFF" and raw_bytes[8:12] == b"WEBP"
    ):
        raise UnprocessableEntityError("Isi file tidak cocok dengan format WEBP")
    if mime == "image/svg+xml":
        _validate_svg(raw_bytes)

    return mime, base64.b64encode(raw_bytes).decode("ascii")


def list_presets(scope: str | None, db: Session) -> list[MapElementPreset]:
    stmt = select(MapElementPreset).order_by(MapElementPreset.id)
    if scope:
        stmt = stmt.where(MapElementPreset.scope == scope)
    return list(db.scalars(stmt))


def create_preset(payload: MapPresetCreate, db: Session) -> MapElementPreset:
    label = payload.label.strip()
    if not label:
        raise UnprocessableEntityError("Nama elemen tidak boleh kosong")

    image_mime: str | None = None
    image_data: str | None = None
    if payload.image_data_url:
        image_mime, image_data = _parse_and_validate_image(payload.image_data_url)

    preset = MapElementPreset(
        scope=payload.scope,
        label=label,
        color=payload.color.strip() or "blue",
        width=payload.width,
        height=payload.height,
        image_mime=image_mime,
        image_data=image_data,
    )
    db.add(preset)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise DuplicateDataError("Nama elemen kustom sudah ada di palet ini") from exc
    db.refresh(preset)
    return preset


def delete_preset(preset_id: int, db: Session) -> None:
    preset = db.get(MapElementPreset, preset_id)
    if preset is None:
        raise NotFoundError("Elemen kustom tidak ditemukan")
    db.delete(preset)
    db.commit()
