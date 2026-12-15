from dataclasses import dataclass
from datetime import datetime
from uuid import UUID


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
