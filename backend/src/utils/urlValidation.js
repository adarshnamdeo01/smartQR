export const BUSINESS_ID_RE = /^BUS-[0-9A-F]{10}$/;
export const SHOP_CODE_RE = /^\d{4}$/;
export const DATA_LOGO_RE = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/]+={0,2})$/i;
export const MAX_URL_LENGTH = 2048;
export const MAX_DATA_IMAGE_LENGTH = 450_000;

function isPrivateIpv4(host) {
  const parts = host.split(".");
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return true;
  const [a, b] = nums;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127)
  );
}

function isBlockedHost(rawHostname) {
  const host = String(rawHostname || "").toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  ) {
    return true;
  }
  if (isPrivateIpv4(host)) return true;
  if (host.includes(":")) {
    if (host === "::" || host === "::1" || host.startsWith("fe80:") || host.startsWith("fc") || host.startsWith("fd")) {
      return true;
    }
    const mappedV4 = host.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (mappedV4 && isPrivateIpv4(mappedV4[1])) return true;
  }
  return false;
}

/** Validate external http(s) URLs, blocking credentials, oversized URLs, and internal/loopback hosts. */
export function isSafePublicUrl(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH) return false;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }
  if (!["http:", "https:"].includes(parsed.protocol)) return false;
  if (parsed.username || parsed.password) return false;
  return !isBlockedHost(parsed.hostname);
}

export function isSafeImageValue(value) {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.length <= MAX_DATA_IMAGE_LENGTH && DATA_LOGO_RE.test(trimmed)) {
    return true;
  }
  return isSafePublicUrl(trimmed);
}

/** Verify leading magic bytes match the declared raster image MIME type. */
export function hasValidImageMagicBytes(mime, buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return false;
  const normalized = String(mime || "").toLowerCase();
  if (normalized === "image/png") {
    return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  }
  if (normalized === "image/jpeg" || normalized === "image/jpg") {
    return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  }
  if (normalized === "image/gif") {
    return buf.subarray(0, 4).toString("ascii") === "GIF8";
  }
  if (normalized === "image/webp") {
    return (
      buf.subarray(0, 4).toString("ascii") === "RIFF" &&
      buf.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}
