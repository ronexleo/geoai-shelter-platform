"""File storage abstraction for inspection reports and uploaded datasets (local disk or GCS)."""
from __future__ import annotations

import hashlib
import re
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, UploadFile, status

from app.core.config import get_settings

SAFE_FILENAME = re.compile(r"[^A-Za-z0-9._-]+")
ALLOWED_EXTENSIONS = {".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt", ".json", ".geojson", ".csv"}


async def save_upload(file: UploadFile, subdir: str = "inspections") -> tuple[str, str]:
    """Validate and persist an uploaded file. Returns (storage_uri, sha256_hex)."""
    s = get_settings()
    raw_name = Path(file.filename or "upload.bin").name
    ext = Path(raw_name).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unsupported file extension '{ext}'. Allowed: {', '.join(sorted(ALLOWED_EXTENSIONS))}",
        )

    max_bytes = s.max_upload_mb * 1024 * 1024
    data = await file.read(max_bytes + 1)
    if len(data) > max_bytes:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {s.max_upload_mb} MB limit",
        )
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Empty file")

    digest = hashlib.sha256(data).hexdigest()
    safe_stem = SAFE_FILENAME.sub("_", Path(raw_name).stem)[:60] or "file"
    object_name = f"{subdir}/{uuid4().hex}_{safe_stem}{ext}"

    if s.storage_backend == "gcs":
        if not s.gcs_bucket:
            raise HTTPException(status_code=500, detail="GCS_BUCKET not configured")
        from google.cloud import storage  # optional dependency for Cloud Run

        client = storage.Client()
        blob = client.bucket(s.gcs_bucket).blob(object_name)
        blob.upload_from_string(data, content_type=file.content_type or "application/octet-stream")
        return f"gs://{s.gcs_bucket}/{object_name}", digest

    target = Path(s.local_storage_dir) / object_name
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    return f"local://{object_name}", digest
