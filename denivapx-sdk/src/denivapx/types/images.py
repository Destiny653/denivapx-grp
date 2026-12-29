from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal
from uuid import UUID

CacheMode = Literal["immutable", "revalidate"]
VariantName = Literal["thumb", "medium", "large"]


@dataclass(frozen=True)
class ImageVariant:
    name: VariantName
    content_type: str
    url: str
    object_key: str | None = None
    width: int = 0
    height: int = 0
    size_bytes: int = 0
    cdn_url: str | None = None
    origin_url: str | None = None


@dataclass(frozen=True)
class Image:
    id: UUID
    filename: str
    title: str | None
    description: str | None
    content_type: str
    size_bytes: int
    url: str
    created_at: datetime
    object_key: str | None = None
    original_size_bytes: int | None = None
    savings_pct: int = 0
    width: int | None = None
    height: int | None = None
    exif_stripped: bool = False
    etag: str | None = None
    cache_mode: CacheMode = "immutable"
    cache_control: str | None = None
    cdn_url: str | None = None
    origin_url: str | None = None
    variants: tuple[ImageVariant, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class SignedUrl:
    url: str
    expires_at: datetime
    cdn_url: str | None = None
    origin_url: str | None = None
    object_key: str | None = None


@dataclass(frozen=True)
class EdgeTelemetryEvent:
    cache_status: Literal["HIT", "MISS"]
    organization_id: str | None = None
    object_key: str | None = None
    count: int = 1
    bytes: int = 0


@dataclass(frozen=True)
class EdgeTelemetryResult:
    accepted: int
    cache_hits: int
    origin_reads: int
    egress_bytes_unmetered: int
