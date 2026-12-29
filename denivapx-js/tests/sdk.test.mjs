import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { Denivapx, DenivapxError } from "../dist/index.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Denivapx JS SDK v0.2.0", () => {
  it("normalizes baseUrl and cdnBaseUrl trailing slashes and validates required token/baseUrl", () => {
    assert.throws(() => new Denivapx({ token: "   ", baseUrl: "https://api.example.com" }), /token is required/);
    const client = new Denivapx({
      token: "dvx_test_key",
      baseUrl: "https://api.example.com/",
      cdnBaseUrl: "https://cdn.example.com///",
    });
    assert.equal(client.cdnBaseUrl, "https://cdn.example.com");
  });

  it("resolves CDN URLs, variant URLs, and origin fallbacks via images.getUrl", () => {
    const client = new Denivapx({
      token: "dvx_test_key",
      baseUrl: "https://api.example.com",
      cdnBaseUrl: "https://cdn.example.com",
    });

    const image = {
      id: "img_1",
      objectKey: "org_1/img_1-abcdef12.webp",
      filename: "cover.webp",
      title: "Cover",
      description: null,
      contentType: "image/webp",
      sizeBytes: 12000,
      originalSizeBytes: 50000,
      savingsPct: 76,
      width: 1600,
      height: 900,
      exifStripped: true,
      etag: "etag-1",
      cacheMode: "immutable",
      cacheControl: "public, max-age=31536000, immutable",
      url: "https://api.example.com/v1/images/img_1/file",
      cdnUrl: null,
      originUrl: "https://api.example.com/v1/images/img_1/file",
      variants: [
        {
          name: "medium",
          objectKey: "org_1/img_1-abcdef12_medium.webp",
          width: 800,
          height: 450,
          sizeBytes: 6000,
          contentType: "image/webp",
          url: "https://api.example.com/v1/images/img_1/file?variant=medium",
          cdnUrl: null,
          originUrl: "https://api.example.com/v1/images/img_1/file?variant=medium",
        },
      ],
      createdAt: "2026-01-01T00:00:00Z",
    };

    assert.equal(client.images.getUrl(image), "https://cdn.example.com/org_1/img_1-abcdef12.webp");
    assert.equal(
      client.images.getUrl(image, { variant: "medium" }),
      "https://cdn.example.com/org_1/img_1-abcdef12_medium.webp",
    );
    assert.equal(
      client.images.getUrl(image, { preferCdn: false }),
      "https://api.example.com/v1/images/img_1/file",
    );
    assert.equal(
      client.images.getUrl(image, { variant: "medium", preferCdn: false }),
      "https://api.example.com/v1/images/img_1/file?variant=medium",
    );
  });

  it("uploads, replaces, signs, lists, and deletes images with proper auth and payloads", async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
      calls.push({ url: String(url), init });
      const reqUrl = String(url);
      if (reqUrl.endsWith("/v1/images") && init.method === "POST") {
        return jsonResponse({
          id: "img_123",
          object_key: "org_1/img_123-11111111.webp",
          filename: "cover.webp",
          content_type: "image/webp",
          size_bytes: 4096,
          cache_mode: "immutable",
          cache_control: "public, max-age=31536000, immutable",
          url: "https://cdn.example.com/org_1/img_123-11111111.webp",
          cdn_url: "https://cdn.example.com/org_1/img_123-11111111.webp",
          origin_url: "https://api.example.com/v1/images/img_123/file",
          variants: [],
          created_at: "2026-01-01T00:00:00Z",
        });
      }
      if (reqUrl.endsWith("/v1/images/img_123") && init.method === "PUT") {
        return jsonResponse({
          id: "img_123",
          object_key: "org_1/img_123-22222222.webp",
          filename: "cover-v2.webp",
          content_type: "image/webp",
          size_bytes: 5120,
          cache_mode: "immutable",
          cache_control: "public, max-age=31536000, immutable",
          url: "https://cdn.example.com/org_1/img_123-22222222.webp",
          cdn_url: "https://cdn.example.com/org_1/img_123-22222222.webp",
          origin_url: "https://api.example.com/v1/images/img_123/file",
          variants: [],
          created_at: "2026-01-01T00:00:00Z",
        });
      }
      if (reqUrl.endsWith("/v1/images/img_123/sign") && init.method === "POST") {
        return jsonResponse({
          url: "https://cdn.example.com/org_1/img_123-22222222.webp?sig=abc",
          cdn_url: "https://cdn.example.com/org_1/img_123-22222222.webp?sig=abc",
          origin_url: "https://api.example.com/v1/images/img_123/file?sig=abc",
          object_key: "org_1/img_123-22222222.webp",
          expires_at: "2026-01-02T00:00:00Z",
        });
      }
      if (reqUrl.includes("/v1/images?limit=10&offset=5")) {
        return jsonResponse([]);
      }
      if (reqUrl.endsWith("/v1/images/img_123") && init.method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      if (reqUrl.endsWith("/v1/images/img_123")) {
        return jsonResponse({
          id: "img_123",
          object_key: "org_1/img_123-22222222.webp",
          filename: "cover-v2.webp",
          content_type: "image/webp",
          size_bytes: 5120,
          url: "https://cdn.example.com/org_1/img_123-22222222.webp",
          created_at: "2026-01-01T00:00:00Z",
        });
      }
      throw new Error(`Unexpected request: ${reqUrl}`);
    };

    const client = new Denivapx({
      token: "dvx_secret",
      baseUrl: "https://api.example.com",
      cdnBaseUrl: "https://cdn.example.com",
    });

    const uploaded = await client.images.upload({
      file: new Uint8Array([1, 2, 3]),
      filename: "cover.png",
      contentType: "image/png",
      cacheMode: "immutable",
    });
    assert.equal(uploaded.objectKey, "org_1/img_123-11111111.webp");

    const replaced = await client.images.replace(uploaded.id, {
      file: new Uint8Array([4, 5, 6]),
      filename: "cover-v2.png",
      contentType: "image/png",
    });
    assert.equal(replaced.objectKey, "org_1/img_123-22222222.webp");
    assert.notEqual(replaced.objectKey, uploaded.objectKey);

    const fetched = await client.images.get(uploaded.id);
    assert.equal(fetched.id, "img_123");

    const signed = await client.images.sign(uploaded.id, { variant: "medium", ttlSeconds: 3600 });
    assert.ok(signed.url.includes("sig=abc"));
    assert.equal(signed.objectKey, "org_1/img_123-22222222.webp");

    const listed = await client.images.list({ limit: 10, offset: 5 });
    assert.deepEqual(listed, []);

    await client.images.delete(uploaded.id);

    const authHeaders = calls.map((c) => new Headers(c.init.headers).get("Authorization"));
    assert.ok(authHeaders.every((h) => h === "Bearer dvx_secret"));
  });

  it("reports edge telemetry events with optional X-DVX-Edge-Secret and surfaces DenivapxError.code", async () => {
    globalThis.fetch = async (url, init = {}) => {
      const headers = new Headers(init.headers);
      if (String(url).endsWith("/v1/telemetry/edge")) {
        assert.equal(headers.get("X-DVX-Edge-Secret"), "edge-secret-123");
        const body = JSON.parse(String(init.body));
        assert.equal(body.events[0].cache_status, "HIT");
        assert.equal(body.events[0].organization_id, "org_1");
        return jsonResponse({
          accepted: 1,
          cache_hits: 1,
          origin_reads: 0,
          egress_bytes_unmetered: 4096,
        });
      }
      return jsonResponse({ code: "DVX_QUOTA_EXCEEDED", detail: "Quota reached" }, 413);
    };

    const client = new Denivapx({
      token: "dvx_secret",
      baseUrl: "https://api.example.com",
    });

    const result = await client.telemetry.reportEdgeEvents(
      [{ organizationId: "org_1", objectKey: "org_1/a.webp", cacheStatus: "HIT", count: 1, bytes: 4096 }],
      { edgeSecret: "edge-secret-123" },
    );
    assert.equal(result.accepted, 1);
    assert.equal(result.cacheHits, 1);
    assert.equal(result.egressBytesUnmetered, 4096);

    await assert.rejects(
      () => client.images.get("missing"),
      (err) => {
        assert.ok(err instanceof DenivapxError);
        assert.equal(err.status, 413);
        assert.equal(err.code, "DVX_QUOTA_EXCEEDED");
        return true;
      },
    );
  });
});
