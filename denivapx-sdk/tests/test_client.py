from denivapx import Denivapx


def test_client_exposes_images_resource() -> None:
    client = Denivapx(token="test", base_url="http://localhost:8000")
    assert client.images is not None
