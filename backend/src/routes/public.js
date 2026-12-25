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

const PUBLIC_PROJECTION = {
  businessId: 1,
  name: 1,
  logoUrl: 1,
  address: 1,
  description: 1,
  category: 1,
  services: 1,
  accentColor: 1,
  links: 1
};

function serializePublicBusiness(business) {
  return {
    businessId: business.businessId,
    name: business.name,
    logoUrl: business.logoUrl,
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

  const userAgent = String(req.get("user-agent") || "").slice(0, 512);
  Scan.create({ businessId: business.businessId, method, userAgent }).catch((err) => {
    console.error("Scan log failed:", err.message);
  });
  return res.json(serializePublicBusiness(business));
}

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
