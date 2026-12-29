# Denivapx JavaScript / TypeScript SDK (`v0.2.0`)

Type-safe JavaScript and TypeScript client for Denivapx. Uses platform `fetch`, `FormData`, and `Blob` APIs with zero runtime dependencies and supports Node.js 18+.

## Install

```bash
npm install denivapx@0.2.0
```

For local development from this monorepo:

```bash
npm install ./denivapx-js
```

## Environment Variables

```bash
DENIVAPX_BASE_URL=https://api.example.com
DENIVAPX_CDN_BASE_URL=https://cdn.example.com
DENIVAPX_TOKEN=dvx_your_workspace_secret_key
```

`Denivapx.fromEnv()` and `createDenivapx()` automatically read `DENIVAPX_TOKEN`, `DENIVAPX_BASE_URL`, and optional `DENIVAPX_CDN_BASE_URL` / `DVX_CDN_BASE_URL`.

## Usage

```ts
import { Denivapx } from "denivapx";
import { readFile } from "node:fs/promises";

const client = Denivapx.fromEnv();

// Upload (returns immutable objectKey, version, cacheMode, cacheControl, cdnUrl, originUrl, variants)
const image = await client.images.upload({
  file: await readFile("./cover.jpg"),
  filename: "cover.jpg",
  contentType: "image/jpeg",
  title: "Summer studio",
});

// Resolve best delivery URL (prefers CDN + immutable objectKey when configured)
const mediumUrl = client.images.getUrl(image, { variant: "medium" });
const originUrl = client.images.getUrl(image, { preferCdn: false });

// Upload many
const batch = await client.images.uploadMany(
  [
    { file: await readFile("./one.jpg"), filename: "one.jpg", contentType: "image/jpeg" },
    { file: await readFile("./two.jpg"), filename: "two.jpg", contentType: "image/jpeg" },
  ],
  { title: "Lookbook" },
);

// List with pagination & fetch single
const page = await client.images.list({ limit: 25, offset: 0 });
const single = await client.images.get(image.id);

// Update metadata and/or file (PATCH)
const renamed = await client.images.update(image.id, { title: "Updated studio" });

// Replace atomically (PUT — rotates immutable objectKey so caches never serve stale assets)
const replaced = await client.images.replace(renamed.id, {
  file: await readFile("./cover-v2.jpg"),
  filename: "cover-v2.jpg",
  contentType: "image/jpeg",
});

// Sign a private delivery URL
const signed = await client.images.sign(replaced.id, { variant: "large", ttlSeconds: 3600 });

// Report edge cache HIT/MISS telemetry batches
await client.telemetry.reportEdgeEvents(
  [
    {
      objectKey: replaced.objectKey ?? undefined,
      cacheStatus: "HIT",
      count: 1,
      bytes: replaced.sizeBytes,
    },
  ],
  { edgeSecret: process.env.DVX_EDGE_TELEMETRY_SECRET },
);

// Delete single or bulk (deleteMany)
await client.images.delete(replaced.id);
await client.images.deleteMany(batch.map((item) => item.id));
```

## API Surface

- `Denivapx.fromEnv(overrides?)` / `createDenivapx(options?)`
- `client.images.upload(input)`
- `client.images.uploadMany(inputs, metadata?)`
- `client.images.list({ limit?, offset? })`
- `client.images.get(imageId)`
- `client.images.update(imageId, input)`
- `client.images.replace(imageId, input)`
- `client.images.sign(imageId, { variant?, ttlSeconds? })`
- `client.images.getUrl(image, { variant?, preferCdn? })`
- `client.images.delete(imageId | imageIds)`
- `client.images.deleteMany(imageIds)`
- `client.telemetry.reportEdgeEvents(events, { edgeSecret? })`

## Publishing an Update to npm

The package includes `prepublishOnly` which runs `typecheck`, `build`, and `node --test`:

```bash
cd denivapx-js
npm version patch   # or minor / major
npm publish --access public
```
