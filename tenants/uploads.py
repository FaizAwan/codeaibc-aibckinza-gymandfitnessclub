"""Receipt storage: outside static files, random names, and access checked in views."""
import uuid
from pathlib import Path

from django.conf import settings


def save_receipt(uploaded_file, tenant_id):
    """Store under PRIVATE_MEDIA_ROOT/receipts/<tenant>/<random>.<ext>. Returns relative path."""
    ext = {"application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png"}[uploaded_file.content_type]
    folder = Path(settings.PRIVATE_MEDIA_ROOT) / "receipts" / str(tenant_id)
    folder.mkdir(parents=True, exist_ok=True)
    name = f"{uuid.uuid4().hex}{ext}"
    with open(folder / name, "wb") as fh:
        for chunk in uploaded_file.chunks():
            fh.write(chunk)
    return f"receipts/{tenant_id}/{name}"