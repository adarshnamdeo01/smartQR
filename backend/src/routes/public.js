import { Router } from "express";
import rateLimit from "express-rate-limit";
import Business from "../models/Business.js";
import Scan from "../models/Scan.js";

const router = Router();
const codeLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many attempts. Please try again later." }
});
const scanLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: "Too many requests. Please slow down." }
});

const DATA_LOGO_RE = /^data:(image\/(?:png|jpe?g|webp|gif));base64,([A-Za-z0-9+/=]+)$/i;

const PUBLIC_PROJECTION = {
  businessId: 1,
  name: 1,
  logoUrl: 1,
  address: 1,
  description: 1,
  category: 1,
  services: 1,
  accentColor: 1,
  links: 1,
  scanEpoch: 1,
  updatedAt: 1
};

function serializePublicBusiness(business) {
  const rawLogo = String(business.logoUrl || "");
  const isDataLogo = DATA_LOGO_RE.test(rawLogo);
  const logoVersion = business.updatedAt ? new Date(business.updatedAt).getTime() : 1;
  return {
    businessId: business.businessId,
    name: business.name,
    logoUrl: isDataLogo ? `/public/logo/${business.businessId}?v=${logoVersion}` : rawLogo,
    address: business.address,
    description: business.description,
    category: business.category || "",
    services: business.services || "",
    accentColor: business.accentColor || "",
    links: business.links.filter((link) => link.active).map(({ label, type, url }) => ({ label, type, url }))
  };
}

async function recordAndReturn(req, res, query, method) {
  const business = await Business.findOneAndUpdate(
    { ...query, active: true },
    [{ $set: { scans: { $add: [{ $ifNull: ["$scans", 0] }, 1] }, lastScannedAt: new Date() } }],
    { new: true, projection: PUBLIC_PROJECTION }
  );
  if (!business) return res.status(404).json({ message: "Business not found or inactive" });

  const epoch = business.scanEpoch || 0;
  const userAgent = String(req.get("user-agent") || "").slice(0, 512);
  Scan.create({ businessId: business.businessId, method, userAgent, scanEpoch: epoch })
    .then(async (scanDoc) => {
      const latest = await Business.findOne(
        { businessId: business.businessId },
        { scanEpoch: 1 }
      ).lean();
      if (!latest || (latest.scanEpoch || 0) !== epoch) {
        await Scan.deleteOne({ _id: scanDoc._id });
      }
    })
    .catch((err) => {
      console.error("Scan log failed:", err.message);
    });
  return res.json(serializePublicBusiness(business));
}

// Serves uploaded shop logos as cacheable binary responses so shop JSON stays tiny.
router.get("/logo/:businessId", scanLimiter, async (req, res) => {
  const business = await Business.findOne(
    { businessId: req.params.businessId, active: true },
    { logoUrl: 1 }
  ).lean();
  if (!business?.logoUrl) return res.status(404).end();

  const match = String(business.logoUrl).match(DATA_LOGO_RE);
  if (match) {
    const [, mime, b64] = match;
    const buffer = Buffer.from(b64, "base64");
    res.set({
      "Content-Type": mime,
      "Content-Length": String(buffer.length),
      "Cache-Control": "public, max-age=86400, stale-while-revalidate=604800",
      "Cross-Origin-Resource-Policy": "cross-origin"
    });
    return res.send(buffer);
  }
  return res.redirect(302, business.logoUrl);
});

// QR code contains a shop-specific URL pointing to the frontend /qr/:businessId.
router.get("/qr/:businessId", scanLimiter, async (req, res) => {
  return recordAndReturn(req, res, { businessId: req.params.businessId }, "qr");
});

// NFC tag contains a shop-specific URL pointing to the frontend /nfc/:businessId.
router.get("/nfc/:businessId", scanLimiter, async (req, res) => {
  return recordAndReturn(req, res, { businessId: req.params.businessId }, "nfc");
});

// Read-only profile fetch used when a customer refreshes a code-lookup page.
// It does not increment scan analytics again.
router.get("/business/:businessId", scanLimiter, async (req, res) => {
  const business = await Business.findOne(
    { businessId: req.params.businessId, active: true },
    PUBLIC_PROJECTION
  );
  if (!business) return res.status(404).json({ message: "Business not found or inactive" });
  return res.json(serializePublicBusiness(business));
});

router.post("/verify-code", codeLimiter, async (req, res) => {
  const { code: rawCode = "" } = req.body || {};
  const code = String(rawCode).trim();
  if (!/^\d{4}$/.test(code)) return res.status(400).json({ message: "Enter a valid 4-digit shop code" });
  return recordAndReturn(req, res, { shopCode: code }, "code");
});

export default router;
