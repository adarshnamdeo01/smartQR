import { Router } from "express";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import Admin from "../models/Admin.js";
import { requireAdmin } from "../middleware/auth.js";
import { createDistributedLimiter } from "../utils/shopCache.js";

const router = Router();
// Precomputed cost-12 bcrypt hash used when no matching admin exists to keep login timing uniform.
const DUMMY_BCRYPT_HASH = "$2a$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW";

router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

const loginIpLimiter = createDistributedLimiter({
  prefix: "login-ip",
  windowMs: 15 * 60 * 1000,
  limit: 5,
  skipSuccessfulRequests: true,
  message: "Too many failed login attempts. Try again in 15 minutes."
});

const loginEmailLimiter = createDistributedLimiter({
  prefix: "login-email",
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => {
    const raw = typeof req.body?.email === "string" ? req.body.email.toLowerCase().trim().slice(0, 128) : "";
    return raw || req.ip || "unknown";
  },
  message: "Too many failed login attempts. Try again in 15 minutes."
});

router.post("/login", loginIpLimiter, loginEmailLimiter, async (req, res) => {
  const { email: rawEmail, password: rawPassword } = req.body || {};
  if (
    typeof rawEmail !== "string" ||
    typeof rawPassword !== "string" ||
    !rawEmail.trim() ||
    !rawPassword ||
    rawEmail.length > 254 ||
    rawPassword.length > 128
  ) {
    return res.status(401).json({ message: "Invalid email or password" });
  }

  const email = rawEmail.toLowerCase().trim();
  const admin = await Admin.findOne({ email });
  const hashToCompare = admin?.password || DUMMY_BCRYPT_HASH;
  const passwordValid = await bcrypt.compare(rawPassword, hashToCompare);
  if (!admin || !passwordValid) {
    return res.status(401).json({ message: "Invalid email or password" });
  }

  const token = jwt.sign(
    { id: admin._id, email: admin.email, tv: admin.tokenVersion ?? 0 },
    process.env.JWT_SECRET,
    { algorithm: "HS256", expiresIn: "12h" }
  );
  return res.json({ token, admin: { email: admin.email } });
});

router.post("/logout", requireAdmin, async (req, res) => {
  await Admin.updateOne({ _id: req.admin.id }, { $inc: { tokenVersion: 1 } });
  return res.json({ message: "Logged out" });
});

router.get("/me", requireAdmin, (req, res) => {
  res.json({ admin: { email: req.admin.email } });
});

export default router;
