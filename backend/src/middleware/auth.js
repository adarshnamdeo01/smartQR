import jwt from "jsonwebtoken";
import { connectDB } from "../config/db.js";
import Admin from "../models/Admin.js";

export async function requireAdmin(req, res, next) {
  const token = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : null;
  if (!token || token.length > 2048) {
    return res.status(401).json({ message: "Authentication required" });
  }
  let payload;
  try {
    payload = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ["HS256"] });
  } catch {
    return res.status(401).json({ message: "Session expired. Please login again." });
  }
  await connectDB();
  const admin = await Admin.findById(payload.id).select("email tokenVersion").lean();
  if (!admin || (admin.tokenVersion ?? 0) !== (payload.tv ?? 0)) {
    return res.status(401).json({ message: "Session expired. Please login again." });
  }
  req.admin = { id: String(admin._id), email: admin.email };
  return next();
}
