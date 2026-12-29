export const SHARE_HASH_KEY = "json";
export const SHARE_URL_WARN_LENGTH = 32000;

const COMPRESSED_PREFIX = "z:";
const PLAIN_PREFIX = "b:";

function bytesToBase64Url(bytes) {
  let binary = "";
  const chunkSize = 0x8000;
  for (let index = 0; index < bytes.length; index += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunkSize));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlToBytes(value) {
  if (!/^[A-Za-z0-9\-_]*$/.test(value)) {
    throw new Error("Invalid base64url characters.");
  }
  const padded = value
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function compressDeflateRaw(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

async function decompressDeflateRaw(bytes) {
  if (typeof DecompressionStream === "undefined") {
    throw new Error("This browser cannot decompress shared JSON links.");
  }
  const stream = new Blob([bytes])
    .stream()
    .pipeThrough(new DecompressionStream("deflate-raw"));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

export function getSharePayloadFromHash(hash) {
  if (!hash || typeof hash !== "string") return null;
  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!trimmed) return null;

  for (const part of trimmed.split("&")) {
    const separatorIndex = part.indexOf("=");
    if (separatorIndex === -1) continue;
    const key = part.slice(0, separatorIndex);
    if (key === SHARE_HASH_KEY) {
      const rawValue = part.slice(separatorIndex + 1);
      if (!rawValue) return null;
      return decodeURIComponent(rawValue);
    }
  }
  return null;
}

export function buildShareUrl(locationLike, payload) {
  const origin = locationLike?.origin ?? "";
  const pathname = locationLike?.pathname ?? "/";
  const search = locationLike?.search ?? "";
  return `${origin}${pathname}${search}#${SHARE_HASH_KEY}=${payload}`;
}

export function decodePlainSharePayload(payload) {
  if (typeof payload !== "string" || !payload.startsWith(PLAIN_PREFIX)) {
    throw new Error("Unsupported uncompressed share payload.");
  }
  const bytes = base64UrlToBytes(payload.slice(PLAIN_PREFIX.length));
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

export async function encodeJsonToSharePayload(source) {
  const minified = JSON.stringify(JSON.parse(source));
  const bytes = new TextEncoder().encode(minified);
  const plainPayload = `${PLAIN_PREFIX}${bytesToBase64Url(bytes)}`;

  try {
    const compressed = await compressDeflateRaw(bytes);
    if (compressed) {
      const compressedPayload = `${COMPRESSED_PREFIX}${bytesToBase64Url(compressed)}`;
      if (compressedPayload.length < plainPayload.length) {
        return compressedPayload;
      }
    }
  } catch {
    // Fall back to uncompressed base64url when compression is unavailable.
  }

  return plainPayload;
}

export async function decodeSharePayloadToJson(payload) {
  if (typeof payload !== "string" || payload.length < 3) {
    throw new Error("Missing share payload.");
  }

  if (payload.startsWith(PLAIN_PREFIX)) {
    return decodePlainSharePayload(payload);
  }

  if (payload.startsWith(COMPRESSED_PREFIX)) {
    const compressedBytes = base64UrlToBytes(
      payload.slice(COMPRESSED_PREFIX.length),
    );
    const bytes = await decompressDeflateRaw(compressedBytes);
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  }

  throw new Error("Unknown share payload format.");
}
