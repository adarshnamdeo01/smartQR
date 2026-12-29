import mongoose from "mongoose";
const scanSchema = new mongoose.Schema({
  businessId: { type: String, required: true, index: true },
  method: { type: String, enum: ["nfc", "qr", "code"], required: true },
  userAgent: { type: String, default: "", maxlength: 512 },
  scanEpoch: { type: Number, default: 0, index: true }
}, { timestamps: true });
export default mongoose.model("Scan", scanSchema);
