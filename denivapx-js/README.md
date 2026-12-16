# Denivapx JavaScript / Node.js SDK

Type-safe JavaScript/TypeScript client for Denivapx. Uses the platform `fetch`, `FormData`, and `Blob` APIs with zero native dependencies (Node.js 18+).

## Install

```bash
npm install denivapx
```

Configure `.env` with `DENIVAPX_BASE_URL` and `DENIVAPX_TOKEN` (or pass `{ baseUrl, token }` explicitly).

## Usage

```ts
import { Denivapx } from "denivapx";
import { readFile } from "node:fs/promises";

// Reads DENIVAPX_TOKEN and DENIVAPX_BASE_URL automatically from process.env
const client = new Denivapx();

// Upload a single image (automatically saved as .webp by default)
const image = await client.images.upload({
  file: await readFile("./cover.png"),
  filename: "cover.png",
  contentType: "image/png",
  title: "Summer studio",
});
console.log(image.filename, image.url);

// Upload multiple images at once
const images = await client.images.uploadMany([
  { file: await readFile("./one.jpg"), filename: "one.jpg", contentType: "image/jpeg" },
  { file: await readFile("./two.jpg"), filename: "two.jpg", contentType: "image/jpeg" },
], { title: "Lookbook" });

// Delete a single image
await client.images.delete(image.id);

// Delete multiple images in one go (either deleteMany or delete with an array)
const deleted = await client.images.deleteMany(images.map((item) => item.id));
// Or: await client.images.delete(images.map((item) => item.id));
console.log(deleted.deletedCount, deleted.deletedIds, deleted.notFoundIds);
```

All public methods and response fields are typed: `images.upload`, `images.uploadMany`, `images.list`, `images.delete` (single ID or array of IDs), and `images.deleteMany`.
