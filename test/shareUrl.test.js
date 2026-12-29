import assert from "node:assert/strict";
import test from "node:test";
import {
  buildShareUrl,
  decodePlainSharePayload,
  decodeSharePayloadToJson,
  encodeJsonToSharePayload,
  getSharePayloadFromHash,
} from "../src/shareUrl.js";

test("encodeJsonToSharePayload and decodeSharePayloadToJson round-trip valid JSON", async () => {
  const source = JSON.stringify(
    {
      name: "JSON Graph",
      unicode: "こんにちは 🚀",
      nested: { items: [1, true, null, "value"] },
    },
    null,
    2,
  );

  const payload = await encodeJsonToSharePayload(source);
  const decoded = await decodeSharePayloadToJson(payload);

  assert.deepEqual(JSON.parse(decoded), JSON.parse(source));
  assert.ok(!payload.includes("+"));
  assert.ok(!payload.includes("/"));
  assert.ok(!payload.includes("="));
});

test("encodeJsonToSharePayload compresses repetitive JSON smaller than base64url", async () => {
  const records = Array.from({ length: 40 }, (_, index) => ({
    id: index + 1,
    status: "active",
    department: "engineering",
    region: "pacific",
  }));
  const source = JSON.stringify({ records });
  const payload = await encodeJsonToSharePayload(source);
  const plainLength = `b:${Buffer.from(source).toString("base64url")}`.length;

  assert.ok(payload.startsWith("z:"));
  assert.ok(payload.length < plainLength);

  const decoded = await decodeSharePayloadToJson(payload);
  assert.deepEqual(JSON.parse(decoded), { records });
});

test("encodeJsonToSharePayload rejects invalid JSON", async () => {
  await assert.rejects(() => encodeJsonToSharePayload("{broken"));
});

test("decodePlainSharePayload decodes uncompressed UTF-8 payloads", () => {
  const source = '{"greeting":"héllo 🌍"}';
  const payload = `b:${Buffer.from(source, "utf8").toString("base64url")}`;

  assert.equal(decodePlainSharePayload(payload), source);
});

test("getSharePayloadFromHash extracts json parameter from URL hash", () => {
  assert.equal(getSharePayloadFromHash(""), null);
  assert.equal(getSharePayloadFromHash("#other=123"), null);
  assert.equal(getSharePayloadFromHash("#json="), null);
  assert.equal(getSharePayloadFromHash("#json=z:abc_123"), "z:abc_123");
  assert.equal(getSharePayloadFromHash("#tab=tree&json=b:eyJ0IjoxfQ&x=1"), "b:eyJ0IjoxfQ");
});

test("buildShareUrl preserves origin, pathname, and search", () => {
  const url = buildShareUrl(
    {
      origin: "https://example.com",
      pathname: "/JSON-graph/",
      search: "?ref=test",
    },
    "z:abc123",
  );

  assert.equal(url, "https://example.com/JSON-graph/?ref=test#json=z:abc123");
});

test("decodeSharePayloadToJson rejects unknown or corrupted payloads", async () => {
  await assert.rejects(() => decodeSharePayloadToJson("x:abc"));
  await assert.rejects(() => decodeSharePayloadToJson("b:***"));
  await assert.rejects(() => decodeSharePayloadToJson("z:AAAA"));
});
