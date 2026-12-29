from datetime import datetime
from pathlib import Path
from typing import BinaryIO, Iterable
from uuid import UUID

from denivapx.http.transport import Transport
from denivapx.types.images import CacheMode, Image, ImageVariant, SignedUrl, VariantName


def _parse_dt(raw: str | datetime) -> datetime:
    if isinstance(raw, datetime):
        return raw
    return datetime.fromisoformat(raw.replace("Z", "+00:00"))


def _variant(payload: dict) -> ImageVariant:
    return ImageVariant(
        name=payload["name"],
        object_key=payload.get("object_key"),
        width=int(payload.get("width", 0)),
        height=int(payload.get("height", 0)),
        size_bytes=int(payload.get("size_bytes", 0)),
        content_type=payload["content_type"],
        url=payload["url"],
        cdn_url=payload.get("cdn_url"),
        origin_url=payload.get("origin_url"),
    )


def _image(payload: dict) -> Image:
    cache_mode_raw = payload.get("cache_mode", "immutable")
    cache_mode: CacheMode = "revalidate" if cache_mode_raw == "revalidate" else "immutable"
    return Image(
        id=UUID(payload["id"]),
        object_key=payload.get("object_key"),
        filename=payload["filename"],
        title=payload.get("title"),
        description=payload.get("description"),
        content_type=payload["content_type"],
        size_bytes=payload["size_bytes"],
        original_size_bytes=payload.get("original_size_bytes"),
        savings_pct=int(payload.get("savings_pct", 0)),
        width=payload.get("width"),
        height=payload.get("height"),
        exif_stripped=bool(payload.get("exif_stripped", False)),
        etag=payload.get("etag"),
        cache_mode=cache_mode,
        cache_control=payload.get("cache_control"),
        url=payload["url"],
        cdn_url=payload.get("cdn_url"),
        origin_url=payload.get("origin_url"),
        variants=tuple(_variant(item) for item in payload.get("variants", [])),
        created_at=_parse_dt(payload["created_at"]),
    )


class ImagesResource:
    def __init__(self, transport: Transport, cdn_base_url: str | None = None):
        self.transport = transport
        self.cdn_base_url = cdn_base_url.rstrip("/") if cdn_base_url else None

    def upload(
        self,
        file: str | Path | BinaryIO,
        *,
        title: str | None = None,
        description: str | None = None,
        cache_mode: CacheMode | None = None,
    ) -> Image:
        path = Path(file) if isinstance(file, (str, Path)) else None
        stream = path.open("rb") if path else file
        name = path.name if path else getattr(file, "name", "upload")
        data: dict[str, str] = {"title": title or "", "description": description or ""}
        if cache_mode is not None:
            data["cache_mode"] = cache_mode
        try:
            response = self.transport.request("POST", "/v1/images", files={"file": (name, stream)}, data=data)
            return _image(response.json())
        finally:
            if path:
                stream.close()

    def upload_many(
        self,
        files: Iterable[str | Path | BinaryIO],
        *,
        title: str | None = None,
        description: str | None = None,
        cache_mode: CacheMode | None = None,
    ) -> list[Image]:
        opened: list[BinaryIO] = []
        multipart: list[tuple[str, tuple[str, BinaryIO]]] = []
        data: dict[str, str] = {"title": title or "", "description": description or ""}
        if cache_mode is not None:
            data["cache_mode"] = cache_mode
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
            response = self.transport.request("POST", "/v1/images/bulk", files=multipart, data=data)
            return [_image(payload) for payload in response.json()]
        finally:
            for stream in opened:
                stream.close()

    def replace(
        self,
        image_id: UUID | str,
        file: str | Path | BinaryIO,
        *,
        title: str | None = None,
        description: str | None = None,
        cache_mode: CacheMode | None = None,
    ) -> Image:
        """Atomically replace an image under a new immutable object_key for CDN cache busting."""
        path = Path(file) if isinstance(file, (str, Path)) else None
        stream = path.open("rb") if path else file
        name = path.name if path else getattr(file, "name", "upload")
        data: dict[str, str] = {}
        if title is not None:
            data["title"] = title
        if description is not None:
            data["description"] = description
        if cache_mode is not None:
            data["cache_mode"] = cache_mode
        try:
            response = self.transport.request(
                "PUT",
                f"/v1/images/{image_id}",
                files={"file": (name, stream)},
                data=data,
            )
            return _image(response.json())
        finally:
            if path:
                stream.close()

    def get(self, image_id: UUID | str) -> Image:
        return _image(self.transport.request("GET", f"/v1/images/{image_id}").json())

    def list(self, *, limit: int | None = None, offset: int | None = None) -> list[Image]:
        params: dict[str, int] = {}
        if limit is not None:
            params["limit"] = limit
        if offset is not None:
            params["offset"] = offset
        response = self.transport.request("GET", "/v1/images", params=params or None)
        return [_image(item) for item in response.json()]

    def sign(
        self,
        image_id: UUID | str,
        *,
        variant: VariantName | None = None,
        ttl_seconds: int | None = None,
    ) -> SignedUrl:
        body: dict[str, object] = {}
        if variant is not None:
            body["variant"] = variant
        if ttl_seconds is not None:
            body["ttl_seconds"] = ttl_seconds
        payload = self.transport.request("POST", f"/v1/images/{image_id}/sign", json=body).json()
        return SignedUrl(
            url=payload["url"],
            cdn_url=payload.get("cdn_url"),
            origin_url=payload.get("origin_url"),
            object_key=payload.get("object_key"),
            expires_at=_parse_dt(payload["expires_at"]),
        )

    def get_url(
        self,
        image: Image,
        *,
        variant: VariantName | None = None,
        prefer_cdn: bool = True,
    ) -> str:
        target = next((v for v in image.variants if v.name == variant), None) if variant else None
        if target is not None:
            if prefer_cdn and target.cdn_url:
                return target.cdn_url
            if prefer_cdn and self.cdn_base_url and target.object_key:
                return f"{self.cdn_base_url}/{target.object_key.lstrip('/')}"
            return target.url if prefer_cdn else (target.origin_url or target.url)
        if prefer_cdn and image.cdn_url:
            return image.cdn_url
        if prefer_cdn and self.cdn_base_url and image.object_key:
            return f"{self.cdn_base_url}/{image.object_key.lstrip('/')}"
        return image.url if prefer_cdn else (image.origin_url or image.url)

    def delete(self, image_id: UUID | str) -> None:
        self.transport.request("DELETE", f"/v1/images/{image_id}")
