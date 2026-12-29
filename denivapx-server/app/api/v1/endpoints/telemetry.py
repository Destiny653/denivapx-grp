from hashlib import sha256
from hmac import compare_digest
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config.database import get_db
from app.config.settings import get_settings
from app.models.api_key import ApiKeyRecord
from app.models.organization import OrganizationRecord

router = APIRouter(prefix="/telemetry", tags=["telemetry"])


class EdgeEventItem(BaseModel):
    organization_id: str | None = None
    object_key: str | None = None
    cache_status: Literal["HIT", "MISS"]
    count: int = Field(default=1, ge=1, le=1_000_000)
    bytes: int = Field(default=0, ge=0, le=100 * 1024**3)


class EdgeTelemetryBatch(BaseModel):
    events: list[EdgeEventItem] = Field(min_length=1, max_length=500)


@router.post("/edge", status_code=status.HTTP_202_ACCEPTED)
def ingest_edge_telemetry(
    payload: EdgeTelemetryBatch,
    x_dvx_edge_secret: str | None = Header(default=None),
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> dict[str, int]:
    settings = get_settings()
    secret_ok = bool(
        settings.dvx_edge_telemetry_secret
        and x_dvx_edge_secret
        and compare_digest(x_dvx_edge_secret.strip(), settings.dvx_edge_telemetry_secret.strip())
    )

    scoped_org_id: str | None = None
    if not secret_ok:
        if not authorization or not authorization.lower().startswith("bearer "):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Valid X-DVX-Edge-Secret header or workspace bearer token required",
            )
        token = authorization[7:].strip()
        if not token:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")
        key_record = db.scalar(
            select(ApiKeyRecord).where(
                ApiKeyRecord.key_hash == sha256(token.encode()).hexdigest(),
                ApiKeyRecord.revoked_at.is_(None),
            )
        )
        if key_record is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key")
        organization = db.get(OrganizationRecord, key_record.organization_id)
        if organization is None or organization.status != "active":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Organization is not active")
        scoped_org_id = key_record.organization_id

    for item in payload.events:
        if not secret_ok and item.organization_id and item.organization_id != scoped_org_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="API key cannot report telemetry for another organization",
            )

    cache_hits = sum(item.count for item in payload.events if item.cache_status == "HIT")
    origin_reads = sum(item.count for item in payload.events if item.cache_status == "MISS")
    egress_bytes = sum(item.bytes for item in payload.events)
    return {
        "accepted": len(payload.events),
        "cache_hits": cache_hits,
        "origin_reads": origin_reads,
        "egress_bytes_unmetered": egress_bytes,
    }
