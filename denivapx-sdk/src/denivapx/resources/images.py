from datetime import datetime
from pathlib import Path
from typing import BinaryIO, Iterable
from uuid import UUID

from denivapx.http.transport import Transport
from denivapx.types.images import Image


def _image(payload: dict) -> Image:
    created_at = payload["created_at"]
    if isinstance(created_at, str):
        created_at = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
    return Image(id=UUID(payload["id"]), filename=payload["filename"], title=payload.get("title"), description=payload.get("description"), content_type=payload["content_type"], size_bytes=payload["size_bytes"], url=payload["url"], created_at=created_at)


class ImagesResource:
    def __init__(self, transport: Transport):
        self.transport = transport

    def upload(self, file: str | Path | BinaryIO, *, title: str | None = None, description: str | None = None) -> Image:
        path = Path(file) if isinstance(file, (str, Path)) else None
        stream = path.open("rb") if path else file
        name = path.name if path else getattr(file, "name", "upload")
        try:
            response = self.transport.request("POST", "/v1/images", files={"file": (name, stream)}, data={"title": title or "", "description": description or ""})
            return _image(response.json())
        finally:
            if path:
                stream.close()

    def upload_many(self, files: Iterable[str | Path | BinaryIO], *, title: str | None = None, description: str | None = None) -> list[Image]:
        opened: list[BinaryIO] = []
        multipart: list[tuple[str, tuple[str, BinaryIO]]] = []
        try:
            for file in files:
                path = Path(file) if isinstance(file, (str, Path)) else None
                stream = path.open("rb") if path else file
                if path:
                    opened.append(stream)
                name = path.name if path else getattr(file, "name", "upload")
                multipart.append(("files", (name, stream)))
            if not multipart:
                raise ValueError("upload_many requires at least one file")
            response = self.transport.request("POST", "/v1/images/bulk", files=multipart, data={"title": title or "", "description": description or ""})
            return [_image(payload) for payload in response.json()]
        finally:
            for stream in opened:
                stream.close()

    def list(self) -> list[Image]:
        return [_image(item) for item in self.transport.request("GET", "/v1/images").json()]

    def delete(self, image_id: UUID) -> None:
        self.transport.request("DELETE", f"/v1/images/{image_id}")
