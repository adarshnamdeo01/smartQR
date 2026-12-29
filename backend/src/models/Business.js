import mongoose from "mongoose";

const linkSchema = new mongoose.Schema({
  label: { type: String, required: true, trim: true, maxlength: 80 },
  type: { type: String, enum: ["instagram", "whatsapp", "google_maps", "google_reviews", "website", "facebook", "youtube", "custom"], default: "custom" },
  url: { type: String, required: true, trim: true, maxlength: 2048 },
  active: { type: Boolean, default: true }
}, { _id: true });

const businessSchema = new mongoose.Schema({
  businessId: { type: String, required: true, unique: true, match: /^BUS-[0-9A-F]{10}$/ },
  shopCode: { type: String, required: true, unique: true, match: /^\d{4}$/ },
  name: { type: String, required: true, trim: true, maxlength: 120 },
  logoUrl: { type: String, default: "", maxlength: 450000 },
  address: { type: String, default: "", maxlength: 300 },
  description: { type: String, default: "", maxlength: 500 },
  category: { type: String, default: "", maxlength: 60 },
  services: { type: String, default: "", maxlength: 200 },
  accentColor: { type: String, default: "", match: /^$|^#[0-9a-fA-F]{6}$/ },
  coverImageUrl: { type: String, default: "", maxlength: 450000 },
  links: {
    type: [linkSchema],
    validate: [(arr) => Array.isArray(arr) && arr.length <= 30, "Too many links"]
  },
  active: { type: Boolean, default: true },
  scans: { type: Number, default: 0 },
  lastScannedAt: { type: Date, default: null },
  scanEpoch: { type: Number, default: 0 }
}, { timestamps: true });

businessSchema.index({ createdAt: -1 });
businessSchema.index({ businessId: 1, active: 1 });
businessSchema.index({ shopCode: 1, active: 1 });

export default mongoose.model("Business", businessSchema);
