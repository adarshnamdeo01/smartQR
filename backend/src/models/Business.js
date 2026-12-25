import mongoose from "mongoose";

const linkSchema = new mongoose.Schema({
  label: { type: String, required: true, trim: true },
  type: { type: String, enum: ["instagram", "whatsapp", "google_maps", "google_reviews", "website", "facebook", "youtube", "custom"], default: "custom" },
  url: { type: String, required: true, trim: true },
  active: { type: Boolean, default: true }
}, { _id: true });

const businessSchema = new mongoose.Schema({
  businessId: { type: String, required: true, unique: true },
  shopCode: { type: String, required: true, unique: true, match: /^\d{4}$/ },
  name: { type: String, required: true, trim: true },
  logoUrl: { type: String, default: "" },
  address: { type: String, default: "" },
  description: { type: String, default: "" },
  category: { type: String, default: "" },
  services: { type: String, default: "" },
  accentColor: { type: String, default: "" },
  coverImageUrl: { type: String, default: "" },
  links: [linkSchema],
  active: { type: Boolean, default: true },
  scans: { type: Number, default: 0 },
  lastScannedAt: { type: Date, default: null },
  scanEpoch: { type: Number, default: 0 }
}, { timestamps: true });

businessSchema.index({ createdAt: -1 });
businessSchema.index({ businessId: 1, active: 1 });
businessSchema.index({ shopCode: 1, active: 1 });

export default mongoose.model("Business", businessSchema);
