from datetime import datetime, timezone
from uuid import uuid4

from denivapx import Denivapx
from denivapx.types import EdgeTelemetryEvent, Image, ImageVariant


def test_client_exposes_images_and_telemetry_resources() -> None:
    client = Denivapx(token="test", base_url="http://localhost:8000", cdn_base_url="https://cdn.example.com")
    assert client.images is not None
    assert client.telemetry is not None
    assert client.cdn_base_url == "https://cdn.example.com"


def test_get_url_prefers_cdn_and_immutable_object_key() -> None:
    client = Denivapx(token="test", base_url="http://localhost:8000", cdn_base_url="https://cdn.example.com")
    img_id = uuid4()
    image = Image(
        id=img_id,
        object_key=f"org_1/{img_id}-deadbeef.webp",
        filename="photo.webp",
        title="Photo",
        description=None,
        content_type="image/webp",
        size_bytes=1234,
        url=f"http://localhost:8000/v1/images/{img_id}/file",
        origin_url=f"http://localhost:8000/v1/images/{img_id}/file",
        variants=(
            ImageVariant(
                name="thumb",
                object_key=f"org_1/{img_id}-deadbeef_thumb.webp",
                width=320,
                height=240,
                size_bytes=400,
                content_type="image/webp",
                url=f"http://localhost:8000/v1/images/{img_id}/file?variant=thumb",
                origin_url=f"http://localhost:8000/v1/images/{img_id}/file?variant=thumb",
            ),
        ),
        created_at=datetime.now(timezone.utc),
    )

    assert client.images.get_url(image) == f"https://cdn.example.com/org_1/{img_id}-deadbeef.webp"
    assert client.images.get_url(image, variant="thumb") == f"https://cdn.example.com/org_1/{img_id}-deadbeef_thumb.webp"
    assert client.images.get_url(image, prefer_cdn=False) == f"http://localhost:8000/v1/images/{img_id}/file"

    ev = EdgeTelemetryEvent(cache_status="HIT", object_key=image.object_key, count=3, bytes=3702)
    assert ev.cache_status == "HIT"
    assert ev.count == 3
