# Denivapx JavaScript / Node.js SDK

Type-safe JavaScript/TypeScript client for Denivapx. Uses the platform `fetch`, `FormData`, and `Blob` APIs with zero native dependencies (Node.js 18+).

## Install

```bash
npm install denivapx
```

Configure `.env` with `DENIVAPX_BASE_URL` and `DENIVAPX_TOKEN` (or pass `{ baseUrl, token }` explicitly).

## Full CRUD Usage

```ts
import { Denivapx } from "denivapx";
import { readFile } from "node:fs/promises";

// Reads DENIVAPX_TOKEN and DENIVAPX_BASE_URL automatically from process.env
const client = new Denivapx();

// 1. CREATE — Upload a single image (automatically saved as .webp by default)
const image = await client.images.upload({
  file: await readFile("./cover.png"),
  filename: "cover.png",
  contentType: "image/png",
  title: "Summer studio",
});
console.log(image.filename, image.url);

// CREATE (bulk) — Upload multiple images at once
const images = await client.images.uploadMany([
  { file: await readFile("./one.jpg"), filename: "one.jpg", contentType: "image/jpeg" },
  { file: await readFile("./two.jpg"), filename: "two.jpg", contentType: "image/jpeg" },
], { title: "Lookbook" });

// 2. READ — List all images or fetch a single image
const allImages = await client.images.list();
const fetched = await client.images.get(image.id);
console.log(allImages.length, fetched.url);

// 3. UPDATE — Update metadata only (JSON PATCH)
const renamed = await client.images.update(image.id, {
  title: "Autumn studio",
  description: "Updated hero banner",
});

// UPDATE — Replace image file + metadata (multipart PATCH, re-encodes to .webp & busts cache)
const replaced = await client.images.update(image.id, {
  file: await readFile("./cover-v2.png"),
  filename: "cover-v2.png",
  contentType: "image/png",
  title: "Autumn studio v2",
});
console.log(renamed.title, replaced.url);

// 4. DELETE — Delete a single image
await client.images.delete(image.id);

// DELETE (bulk) — Delete multiple images in one go (either deleteMany or delete with an array)
const deleted = await client.images.deleteMany(images.map((item) => item.id));
// Or: await client.images.delete(images.map((item) => item.id));
console.log(deleted.deletedCount, deleted.deletedIds, deleted.notFoundIds);
```

## Available Methods

| Operation | SDK Method | REST Endpoint |
| --- | --- | --- |
| Create (single) | `client.images.upload(input)` | `POST /v1/images` |
| Create (multi) | `client.images.uploadMany(files, options?)` | `POST /v1/images/bulk` |
| Read (list) | `client.images.list()` | `GET /v1/images` |
| Read (single) | `client.images.get(imageId)` | `GET /v1/images/:id` |
| Update (metadata / file) | `client.images.update(imageId, input)` | `PATCH /v1/images/:id` |
| Delete (single) | `client.images.delete(imageId)` | `DELETE /v1/images/:id` |
| Delete (multi) | `client.images.deleteMany(imageIds)` / `client.images.delete(imageIds)` | `POST /v1/images/bulk/delete` |
