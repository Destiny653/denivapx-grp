import os

from denivapx.http.transport import Transport
from denivapx.resources.images import ImagesResource
from denivapx.resources.telemetry import TelemetryResource


class Denivapx:
    def __init__(
        self,
        token: str,
        base_url: str | None = None,
        *,
        cdn_base_url: str | None = None,
    ):
        resolved_base_url = base_url or os.getenv("DENIVAPX_BASE_URL")
        if not resolved_base_url:
            raise ValueError("DENIVAPX_BASE_URL is required when base_url is not provided")
        resolved_cdn = cdn_base_url or os.getenv("DENIVAPX_CDN_BASE_URL") or os.getenv("DVX_CDN_BASE_URL")
        self.cdn_base_url = resolved_cdn.rstrip("/") if resolved_cdn else None
        transport = Transport(resolved_base_url, token)
        self.images = ImagesResource(transport, cdn_base_url=self.cdn_base_url)
        self.telemetry = TelemetryResource(transport)
