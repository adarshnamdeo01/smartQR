import { Router } from "express";
import mongoose from "mongoose";
import Business from "../models/Business.js";
import Scan from "../models/Scan.js";
import { requireAdmin } from "../middleware/auth.js";
import { generateBusinessId, generateShopCode } from "../utils/ids.js";

const router = Router();
const validUrl = (value) => {
  try { const u = new URL(value); return ["http:", "https:"].includes(u.protocol); }
  catch { return false; }
};

const DATA_IMAGE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;
const validImageValue = (value) => {
  if (validUrl(value)) return true;
  return DATA_IMAGE_RE.test(value) && value.length <= 450_000;
};

const ALLOWED_LINK_TYPES = [
  "instagram",
  "whatsapp",
  "google_maps",
  "google_reviews",
  "website",
  "facebook",
  "youtube",
  "custom"
];

function validateAndNormalizeLinks(links, preserveIds = false) {
  if (!Array.isArray(links) || links.length > 30) {
    return { error: "Links must be an array containing no more than 30 items" };
  }
  const normalized = [];
  for (const link of links) {
    if (!link || typeof link !== "object" || typeof link.label !== "string" || !link.label.trim() || link.label.trim().length > 80) {
      return { error: "Every link needs a display name of 1–80 characters" };
    }
    if (typeof link.url !== "string" || !validUrl(link.url.trim())) {
      return { error: `Invalid URL for link: ${link.label}` };
    }
    const type = link.type || "custom";
    if (!ALLOWED_LINK_TYPES.includes(type)) {
      return { error: `Unsupported link type: ${type}` };
    }
    const entry = { label: link.label.trim(), type, url: link.url.trim(), active: link.active !== false };
    if (preserveIds && link._id && mongoose.isValidObjectId(link._id)) entry._id = link._id;
    normalized.push(entry);
  }
  return { links: normalized };
}

router.get("/stats/overview", requireAdmin, async (_req, res) => {
  const [businesses, active, scans, latestScan] = await Promise.all([
    Business.countDocuments(),
    Business.countDocuments({ active: true }),
    Scan.countDocuments(),
    Scan.findOne().sort({ createdAt: -1 }).select("createdAt").lean()
  ]);
  res.json({ businesses, active, scans, lastScannedAt: latestScan?.createdAt || null });
});

router.get("/next-shop-code", requireAdmin, async (_req, res) => {
  res.json({ shopCode: await generateShopCode() });
});

async function attachMissingLastScannedAt(rows) {
  const missingIds = rows
    .filter((b) => !b.lastScannedAt && (b.scans || 0) > 0)
    .map((b) => b.businessId);
  if (!missingIds.length) return rows;

  const latestByBusiness = await Scan.aggregate([
    { $match: { businessId: { $in: missingIds } } },
    { $group: { _id: "$businessId", lastScannedAt: { $max: "$createdAt" } } }
  ]);
  const map = new Map(latestByBusiness.map((entry) => [entry._id, entry.lastScannedAt]));
  return rows.map((row) => {
    const obj = typeof row.toObject === "function" ? row.toObject() : row;
    if (!obj.lastScannedAt && map.has(obj.businessId)) {
      return { ...obj, lastScannedAt: map.get(obj.businessId) };
    }
    return obj;
  });
}

router.post("/reset-scans", requireAdmin, async (_req, res) => {
  const bizResult = await Business.updateMany(
    {},
    [{ $set: { scans: 0, lastScannedAt: null, scanEpoch: { $add: [{ $ifNull: ["$scanEpoch", 0] }, 1] } } }]
  );
  const current = await Business.find({}, { businessId: 1, scanEpoch: 1 }).lean();
  const epochByBusiness = new Map(current.map((b) => [b.businessId, b.scanEpoch || 0]));

  const BATCH_SIZE = 500;
  let deletedScans = 0;
  let batch = [];

  async function flushBatch(docs) {
    const missingBizIds = [...new Set(docs.map((s) => s.businessId).filter((id) => !epochByBusiness.has(id)))];
    if (missingBizIds.length) {
      const liveBusinesses = await Business.find(
        { businessId: { $in: missingBizIds } },
        { businessId: 1, scanEpoch: 1 }
      ).lean();
      for (const b of liveBusinesses) {
        epochByBusiness.set(b.businessId, b.scanEpoch || 0);
      }
      for (const id of missingBizIds) {
        if (!epochByBusiness.has(id)) epochByBusiness.set(id, null);
      }
    }

    const staleIds = docs
      .filter((s) => {
        const targetEpoch = epochByBusiness.get(s.businessId);
        if (targetEpoch === null) return true;
        return typeof s.scanEpoch !== "number" || s.scanEpoch < targetEpoch;
      })
      .map((s) => s._id);

    if (staleIds.length) {
      const scanResult = await Scan.deleteMany({ _id: { $in: staleIds } });
      deletedScans += scanResult.deletedCount ?? 0;
    }
  }

  for await (const scan of Scan.find({}, { _id: 1, businessId: 1, scanEpoch: 1 }).lean().cursor()) {
    batch.push(scan);
    if (batch.length >= BATCH_SIZE) {
      await flushBatch(batch);
      batch = [];
    }
  }
  if (batch.length) {
    await flushBatch(batch);
  }

  res.json({
    message: "All scan counts reset",
    modifiedCount: bizResult.modifiedCount ?? 0,
    deletedScans
  });
});

router.get("/", requireAdmin, async (req, res) => {
  const q = String(req.query.q || "").trim();
  const rawLimit = Number.parseInt(String(req.query.limit || ""), 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 0;
  const filter = q ? { $or: [{ name: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, { shopCode: q }] } : {};
  const query = Business.find(filter).select("-coverImageUrl").sort({ createdAt: -1 });
  if (limit > 0) query.limit(limit);
  const rows = await query;
  res.json(await attachMissingLastScannedAt(rows));
});

router.post("/", requireAdmin, async (req, res) => {
  const {
    name, logoUrl = "", address = "", description = "", category = "", services = "",
    accentColor = "", coverImageUrl = "", links = [], shopCode, active = true
  } = req.body || {};

  if (typeof name !== "string" || !name.trim()) {
    return res.status(400).json({ message: "Business name is required" });
  }
  if (name.trim().length > 120) return res.status(400).json({ message: "Business name must be 120 characters or fewer" });
  if (typeof active !== "boolean") return res.status(400).json({ message: "Activation status must be true or false" });
  if (typeof address !== "string" || address.length > 300) return res.status(400).json({ message: "Address must be 300 characters or fewer" });
  if (typeof description !== "string" || description.length > 500) return res.status(400).json({ message: "Description must be 500 characters or fewer" });
  if (typeof category !== "string" || category.length > 60) return res.status(400).json({ message: "Category must be 60 characters or fewer" });
  if (typeof services !== "string" || services.length > 200) return res.status(400).json({ message: "Services must be 200 characters or fewer" });
  if (typeof accentColor !== "string" || (accentColor.trim() && !/^#[0-9a-fA-F]{6}$/.test(accentColor.trim()))) {
    return res.status(400).json({ message: "Accent color must be a 6-digit hex color (e.g. #1B4332)" });
  }
  if (typeof logoUrl !== "string" || (logoUrl.trim() && !validImageValue(logoUrl.trim()))) {
    return res.status(400).json({ message: "Logo must be a valid http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
  }
  if (typeof coverImageUrl !== "string" || (coverImageUrl.trim() && !validImageValue(coverImageUrl.trim()))) {
    return res.status(400).json({ message: "Cover image must be a valid http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
  }

  const code = shopCode === undefined || shopCode === null || String(shopCode).trim() === ""
    ? await generateShopCode()
    : String(shopCode).trim();
  if (!/^\d{4}$/.test(code)) return res.status(400).json({ message: "Shop ID must be exactly 4 digits" });

  const linkResult = validateAndNormalizeLinks(links, false);
  if (linkResult.error) return res.status(400).json({ message: linkResult.error });
  const normalizedLinks = linkResult.links;

  try {
    const business = await Business.create({
      businessId: await generateBusinessId(), shopCode: code,
      name: name.trim(), logoUrl: logoUrl.trim(),
      address: typeof address === "string" ? address.trim() : "",
      description: typeof description === "string" ? description.trim() : "",
      category: typeof category === "string" ? category.trim() : "",
      services: typeof services === "string" ? services.trim() : "",
      accentColor: typeof accentColor === "string" ? accentColor.trim() : "",
      coverImageUrl: typeof coverImageUrl === "string" ? coverImageUrl.trim() : "",
      links: normalizedLinks, active: active !== false
    });
    return res.status(201).json(business);
  } catch (error) {
    if (error?.code === 11000) {
      const field = Object.keys(error.keyPattern || {})[0];
      return res.status(409).json({ message: field === "shopCode" ? "This shop ID is already assigned. Choose another 4-digit ID." : "A duplicate business identifier was generated. Please retry." });
    }
    throw error;
  }
});

router.get("/:id", requireAdmin, async (req, res) => {
  const business = await Business.findOne({ businessId: req.params.id });
  if (!business) return res.status(404).json({ message: "Business not found" });
  const [enriched] = await attachMissingLastScannedAt([business]);
  res.json(enriched);
});

router.post("/:id/reset-scans", requireAdmin, async (req, res) => {
  const business = await Business.findOneAndUpdate(
    { businessId: req.params.id },
    [{ $set: { scans: 0, lastScannedAt: null, scanEpoch: { $add: [{ $ifNull: ["$scanEpoch", 0] }, 1] } } }],
    { new: true }
  );
  if (!business) return res.status(404).json({ message: "Business not found" });
  const currentEpoch = business.scanEpoch || 0;
  await Scan.deleteMany({
    businessId: req.params.id,
    $or: [{ scanEpoch: { $lt: currentEpoch } }, { scanEpoch: { $exists: false } }]
  });
  res.json({ message: "Shop scan count reset", business });
});

router.put("/:id", requireAdmin, async (req, res) => {
  const business = await Business.findOne({ businessId: req.params.id });
  if (!business) return res.status(404).json({ message: "Business not found" });
  const { name, logoUrl, address, description, category, services, accentColor, coverImageUrl, links, active, shopCode } = req.body || {};
  if (name !== undefined && (typeof name !== "string" || !name.trim() || name.trim().length > 120)) return res.status(400).json({ message: "Business name must contain 1–120 characters" });
  if (address !== undefined && (typeof address !== "string" || address.length > 300)) return res.status(400).json({ message: "Address must be 300 characters or fewer" });
  if (description !== undefined && (typeof description !== "string" || description.length > 500)) return res.status(400).json({ message: "Description must be 500 characters or fewer" });
  if (category !== undefined && (typeof category !== "string" || category.length > 60)) return res.status(400).json({ message: "Category must be 60 characters or fewer" });
  if (services !== undefined && (typeof services !== "string" || services.length > 200)) return res.status(400).json({ message: "Services must be 200 characters or fewer" });
  if (accentColor !== undefined && (typeof accentColor !== "string" || (accentColor.trim() && !/^#[0-9a-fA-F]{6}$/.test(accentColor.trim())))) {
    return res.status(400).json({ message: "Accent color must be a 6-digit hex color (e.g. #1B4332)" });
  }
  if (active !== undefined && typeof active !== "boolean") return res.status(400).json({ message: "Activation status must be true or false" });
  if (shopCode !== undefined && String(shopCode) !== business.shopCode) {
    const nextCode = String(shopCode).trim();
    if (!/^\d{4}$/.test(nextCode)) return res.status(400).json({ message: "Shop ID must be exactly 4 digits" });
    if (await Business.exists({ shopCode: nextCode, _id: { $ne: business._id } })) return res.status(409).json({ message: "This shop ID is already assigned" });
    business.shopCode = nextCode;
  }
  if (name !== undefined) business.name = name.trim();
  if (logoUrl !== undefined) {
    if (typeof logoUrl !== "string" || (logoUrl.trim() && !validImageValue(logoUrl.trim()))) {
      return res.status(400).json({ message: "Logo must be a valid http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
    }
    business.logoUrl = logoUrl.trim();
  }
  if (address !== undefined) business.address = address.trim();
  if (description !== undefined) business.description = description.trim();
  if (category !== undefined) business.category = category.trim();
  if (services !== undefined) business.services = services.trim();
  if (accentColor !== undefined) business.accentColor = accentColor.trim();
  if (coverImageUrl !== undefined) {
    if (typeof coverImageUrl !== "string" || (coverImageUrl.trim() && !validImageValue(coverImageUrl.trim()))) {
      return res.status(400).json({ message: "Cover image must be a valid http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
    }
    business.coverImageUrl = coverImageUrl.trim();
  }
  if (active !== undefined) business.active = Boolean(active);
  if (links !== undefined) {
    const linkResult = validateAndNormalizeLinks(links, true);
    if (linkResult.error) return res.status(400).json({ message: linkResult.error });
    business.links = linkResult.links;
  }
  try {
    await business.save();
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: "This shop ID is already assigned" });
    throw error;
  }
  res.json(business);
});

router.delete("/:id", requireAdmin, async (req, res) => {
  const deleted = await Business.findOneAndDelete({ businessId: req.params.id });
  if (!deleted) return res.status(404).json({ message: "Business not found" });
  await Scan.deleteMany({ businessId: req.params.id });
  res.json({ message: "Business deleted" });
});

export default router;
