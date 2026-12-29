import { Router } from "express";
import mongoose from "mongoose";
import Business from "../models/Business.js";
import Scan from "../models/Scan.js";
import { requireAdmin } from "../middleware/auth.js";
import { generateBusinessId, generateShopCode } from "../utils/ids.js";
import {
  createDistributedLimiter,
  invalidateShopCache,
  normalizeBusinessId,
  setCachedShop
} from "../utils/shopCache.js";
import { isSafeImageValue, isSafePublicUrl } from "../utils/urlValidation.js";

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const adminMutationLimiter = createDistributedLimiter({
  prefix: "admin-write",
  windowMs: 60 * 1000,
  limit: 30,
  message: "Too many admin changes. Please slow down."
});

const resetLimiter = createDistributedLimiter({
  prefix: "admin-reset",
  windowMs: 5 * 60 * 1000,
  limit: 5,
  message: "Too many scan reset requests. Try again shortly."
});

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
    if (typeof link.url !== "string" || !isSafePublicUrl(link.url.trim())) {
      return { error: `Invalid or unsupported URL for link: ${link.label}` };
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

router.post("/reset-scans", requireAdmin, resetLimiter, async (_req, res) => {
  const bizResult = await Business.updateMany(
    {},
    [{ $set: { scans: 0, lastScannedAt: null, scanEpoch: { $add: [{ $ifNull: ["$scanEpoch", 0] }, 1] } } }],
    { updatePipeline: true }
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
  const q = String(req.query.q || "").trim().slice(0, 100);
  const rawLimit = Number.parseInt(String(req.query.limit || ""), 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 200) : 0;
  const filter = q ? { $or: [{ name: new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i") }, { shopCode: q }] } : {};
  const query = Business.find(filter).select("-coverImageUrl").sort({ createdAt: -1 });
  if (limit > 0) query.limit(limit);
  const rows = await query;
  res.json(await attachMissingLastScannedAt(rows));
});

router.post("/", requireAdmin, adminMutationLimiter, async (req, res) => {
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
  if (typeof logoUrl !== "string" || (logoUrl.trim() && !isSafeImageValue(logoUrl.trim()))) {
    return res.status(400).json({ message: "Logo must be a valid public http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
  }
  if (typeof coverImageUrl !== "string" || (coverImageUrl.trim() && !isSafeImageValue(coverImageUrl.trim()))) {
    return res.status(400).json({ message: "Cover image must be a valid public http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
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
    if (business.active) {
      await setCachedShop(business);
    } else {
      await invalidateShopCache({ shopCode: business.shopCode });
    }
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
  const businessId = normalizeBusinessId(req.params.id);
  if (!businessId) return res.status(404).json({ message: "Business not found" });
  const business = await Business.findOne({ businessId });
  if (!business) return res.status(404).json({ message: "Business not found" });
  const [enriched] = await attachMissingLastScannedAt([business]);
  res.json(enriched);
});

router.post("/:id/reset-scans", requireAdmin, resetLimiter, async (req, res) => {
  const businessId = normalizeBusinessId(req.params.id);
  if (!businessId) return res.status(404).json({ message: "Business not found" });
  const business = await Business.findOneAndUpdate(
    { businessId },
    [{ $set: { scans: 0, lastScannedAt: null, scanEpoch: { $add: [{ $ifNull: ["$scanEpoch", 0] }, 1] } } }],
    { new: true, updatePipeline: true }
  );
  if (!business) return res.status(404).json({ message: "Business not found" });
  const currentEpoch = business.scanEpoch || 0;
  await Scan.deleteMany({
    businessId,
    $or: [{ scanEpoch: { $lt: currentEpoch } }, { scanEpoch: { $exists: false } }]
  });
  res.json({ message: "Shop scan count reset", business });
});

router.put("/:id", requireAdmin, adminMutationLimiter, async (req, res) => {
  const businessId = normalizeBusinessId(req.params.id);
  if (!businessId) return res.status(404).json({ message: "Business not found" });
  const business = await Business.findOne({ businessId });
  if (!business) return res.status(404).json({ message: "Business not found" });
  const previousShopCode = business.shopCode;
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
    if (typeof logoUrl !== "string" || (logoUrl.trim() && !isSafeImageValue(logoUrl.trim()))) {
      return res.status(400).json({ message: "Logo must be a valid public http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
    }
    business.logoUrl = logoUrl.trim();
  }
  if (address !== undefined) business.address = address.trim();
  if (description !== undefined) business.description = description.trim();
  if (category !== undefined) business.category = category.trim();
  if (services !== undefined) business.services = services.trim();
  if (accentColor !== undefined) business.accentColor = accentColor.trim();
  if (coverImageUrl !== undefined) {
    if (typeof coverImageUrl !== "string" || (coverImageUrl.trim() && !isSafeImageValue(coverImageUrl.trim()))) {
      return res.status(400).json({ message: "Cover image must be a valid public http(s) URL or uploaded PNG/JPG/WebP image (max 300 KB)" });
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
  if (business.active) {
    await setCachedShop(business);
    if (previousShopCode !== business.shopCode) {
      await invalidateShopCache({ shopCode: previousShopCode });
    }
  } else {
    await invalidateShopCache({
      businessId: business.businessId,
      shopCode: business.shopCode,
      previousShopCode
    });
  }
  res.json(business);
});

router.delete("/:id", requireAdmin, adminMutationLimiter, async (req, res) => {
  const businessId = normalizeBusinessId(req.params.id);
  if (!businessId) return res.status(404).json({ message: "Business not found" });
  const deleted = await Business.findOneAndDelete({ businessId });
  if (!deleted) return res.status(404).json({ message: "Business not found" });
  await Promise.all([
    Scan.deleteMany({ businessId }),
    invalidateShopCache({ businessId: deleted.businessId, shopCode: deleted.shopCode })
  ]);
  res.json({ message: "Business deleted" });
});

export default router;
