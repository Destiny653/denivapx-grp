import os

from denivapx.http.transport import Transport
from denivapx.resources.images import ImagesResource


class Denivapx:
    def __init__(self, token: str, base_url: str | None = None):
        resolved_base_url = base_url or os.getenv("DENIVAPX_BASE_URL")
        if not resolved_base_url:
            raise ValueError("DENIVAPX_BASE_URL is required when base_url is not provided")
        self.images = ImagesResource(Transport(resolved_base_url, token))
