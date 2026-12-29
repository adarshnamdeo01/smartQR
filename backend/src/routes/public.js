import { Router } from "express";
import { connectDB } from "../config/db.js";
import Business from "../models/Business.js";
import Scan from "../models/Scan.js";
import {
  DATA_LOGO_RE,
  createDistributedLimiter,
  getCachedShopByBusinessId,
  getCachedShopByCode,
  invalidateShopCache,
  normalizeBusinessId,
  normalizeShopCode,
  scheduleBackgroundTask,
  serializePublicBusiness,
  setCachedShop
} from "../utils/shopCache.js";
import {
  MAX_DATA_IMAGE_LENGTH,
  hasValidImageMagicBytes,
  isSafePublicUrl
} from "../utils/urlValidation.js";

const router = Router();
const codeLimiter = createDistributedLimiter({
  prefix: "verify-code",
  windowMs: 15 * 60 * 1000,
  limit: 15,
  message: "Too many attempts. Please try again later."
});
const scanLimiter = createDistributedLimiter({
  prefix: "public-scan",
  windowMs: 60 * 1000,
  limit: 60,
  message: "Too many requests. Please slow down."
});

const PUBLIC_PROJECTION = {
  businessId: 1,
  shopCode: 1,
  name: 1,
  logoUrl: 1,
  address: 1,
  description: 1,
  category: 1,
  services: 1,
  accentColor: 1,
  links: 1,
  active: 1,
  scanEpoch: 1,
  updatedAt: 1
};

async function logScanWithEpochCheck(businessId, method, userAgent, epoch) {
  const scanDoc = await Scan.create({ businessId, method, userAgent, scanEpoch: epoch });
  const latest = await Business.findOne({ businessId }, { scanEpoch: 1 }).lean();
  if (!latest || (latest.scanEpoch || 0) !== epoch) {
    await Scan.deleteOne({ _id: scanDoc._id });
  }
}

async function recordScanOnly(businessId, method, userAgent) {
  await connectDB();
  const business = await Business.findOneAndUpdate(
    { businessId, active: true },
    [{ $set: { scans: { $add: [{ $ifNull: ["$scans", 0] }, 1] }, lastScannedAt: new Date() } }],
    { new: true, updatePipeline: true, projection: { businessId: 1, scanEpoch: 1 } }
  );
  if (!business) {
    const existing = await Business.findOne({ businessId }, { shopCode: 1 }).lean();
    await invalidateShopCache({ businessId, shopCode: existing?.shopCode });
    return;
  }
  await logScanWithEpochCheck(business.businessId, method, userAgent, business.scanEpoch || 0);
}

async function recordAndReturn(req, res, query, method, cachedHit = null) {
  const userAgent = String(req.get("user-agent") || "").slice(0, 512);
  if (cachedHit) {
    scheduleBackgroundTask("Background scan", () =>
      recordScanOnly(cachedHit.businessId, method, userAgent)
    );
    return res.json(cachedHit);
  }

  const fetchedAt = Date.now();
  await connectDB();
  const business = await Business.findOneAndUpdate(
    { ...query, active: true },
    [{ $set: { scans: { $add: [{ $ifNull: ["$scans", 0] }, 1] }, lastScannedAt: new Date() } }],
    { new: true, updatePipeline: true, projection: PUBLIC_PROJECTION }
  );
  if (!business) return res.status(404).json({ message: "Business not found or inactive" });

  const payload = serializePublicBusiness(business);
  const epoch = business.scanEpoch || 0;
  scheduleBackgroundTask("Cache warm & scan log", () =>
    Promise.all([
      setCachedShop(business, payload, fetchedAt),
      logScanWithEpochCheck(business.businessId, method, userAgent, epoch)
    ])
  );
  return res.json(payload);
}

function sendLogoBinary(res, rawMime, b64, hasVersion) {
  const mime = String(rawMime).toLowerCase() === "image/jpg" ? "image/jpeg" : String(rawMime).toLowerCase();
  const buffer = Buffer.from(b64, "base64");
  if (!buffer.length || buffer.length > MAX_DATA_IMAGE_LENGTH || !hasValidImageMagicBytes(mime, buffer)) {
    return res.status(404).end();
  }
  res.set({
    "Content-Type": mime,
    "Content-Length": String(buffer.length),
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": hasVersion
      ? "public, max-age=86400, s-maxage=3600, stale-while-revalidate=86400"
      : "public, max-age=60, s-maxage=300",
    "Cross-Origin-Resource-Policy": "cross-origin"
  });
  return res.send(buffer);
}

// Serves uploaded shop logos directly for browser & Edge CDN caching (not stored in Redis).
router.get("/logo/:businessId", scanLimiter, async (req, res) => {
  const businessId = normalizeBusinessId(req.params.businessId);
  if (!businessId) return res.status(404).end();

  await connectDB();
  const business = await Business.findOne(
    { businessId, active: true },
    { logoUrl: 1 }
  ).lean();
  if (!business?.logoUrl) return res.status(404).end();

  const rawLogo = String(business.logoUrl).trim();
  const match = rawLogo.length <= MAX_DATA_IMAGE_LENGTH ? rawLogo.match(DATA_LOGO_RE) : null;
  if (match) {
    return sendLogoBinary(res, match[1], match[2], Boolean(req.query.v));
  }
  if (isSafePublicUrl(rawLogo)) {
    return res.redirect(302, rawLogo);
  }
  return res.status(404).end();
});

// QR code contains a shop-specific URL pointing to the frontend /qr/:businessId.
router.get("/qr/:businessId", scanLimiter, async (req, res) => {
  const businessId = normalizeBusinessId(req.params.businessId);
  if (!businessId) return res.status(404).json({ message: "Business not found or inactive" });
  const cached = await getCachedShopByBusinessId(businessId);
  return recordAndReturn(req, res, { businessId }, "qr", cached);
});

// NFC tag contains a shop-specific URL pointing to the frontend /nfc/:businessId.
router.get("/nfc/:businessId", scanLimiter, async (req, res) => {
  const businessId = normalizeBusinessId(req.params.businessId);
  if (!businessId) return res.status(404).json({ message: "Business not found or inactive" });
  const cached = await getCachedShopByBusinessId(businessId);
  return recordAndReturn(req, res, { businessId }, "nfc", cached);
});

// Read-only profile fetch used when a customer refreshes or opens a shared link.
router.get("/business/:businessId", scanLimiter, async (req, res) => {
  const businessId = normalizeBusinessId(req.params.businessId);
  if (!businessId) return res.status(404).json({ message: "Business not found or inactive" });

  const cached = await getCachedShopByBusinessId(businessId);
  if (cached) {
    res.set("Cache-Control", "public, max-age=15, s-maxage=30, stale-while-revalidate=60");
    return res.json(cached);
  }

  const fetchedAt = Date.now();
  await connectDB();
  const business = await Business.findOne(
    { businessId, active: true },
    PUBLIC_PROJECTION
  );
  if (!business) return res.status(404).json({ message: "Business not found or inactive" });

  const payload = serializePublicBusiness(business);
  scheduleBackgroundTask("Shop cache warm", () => setCachedShop(business, payload, fetchedAt));
  res.set("Cache-Control", "public, max-age=15, s-maxage=30, stale-while-revalidate=60");
  return res.json(payload);
});

router.post("/verify-code", codeLimiter, async (req, res) => {
  const { code: rawCode } = req.body || {};
  if (typeof rawCode !== "string" || rawCode.length > 16) {
    return res.status(400).json({ message: "Enter a valid 4-digit shop code" });
  }
  const code = normalizeShopCode(rawCode);
  if (!code) return res.status(400).json({ message: "Enter a valid 4-digit shop code" });
  const cached = await getCachedShopByCode(code);
  return recordAndReturn(req, res, { shopCode: code }, "code", cached);
});

export default router;
