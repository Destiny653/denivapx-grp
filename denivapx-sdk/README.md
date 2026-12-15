# Denivapx Python SDK

Install locally while the package is unpublished:

```bash
pip install -e ./denivapx-sdk
```

Copy `.env.example` to `.env` in the SDK consumer's application folder and set `DENIVAPX_BASE_URL` and `DENIVAPX_TOKEN`. The constructor may still receive `base_url` explicitly when an application needs multiple Denivapx environments.

Use it from an application:

```python
from denivapx import Denivapx

client = Denivapx(token="YOUR_ORGANIZATION_ACCESS_KEY")
image = client.images.upload("./cover.jpg", title="Summer studio")
print(image.url)

images = client.images.upload_many(["./one.jpg", "./two.jpg"], title="Lookbook")
print([image.url for image in images])
```
