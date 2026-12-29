import "dotenv/config";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import Admin from "../src/models/Admin.js";

const { MONGODB_URI, ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
const resetExistingPassword = process.argv.includes("--reset-password");
const optional = process.argv.includes("--optional");

function validateConfiguration() {
  if (!MONGODB_URI) throw new Error("MONGODB_URI is required in backend/.env.");
  if (optional && (!ADMIN_EMAIL || !ADMIN_PASSWORD)) {
    console.log("Skipping admin seed: ADMIN_EMAIL or ADMIN_PASSWORD not set.");
    return false;
  }
  if (!ADMIN_EMAIL || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ADMIN_EMAIL.trim())) {
    throw new Error("Set a valid ADMIN_EMAIL in backend/.env.");
  }
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 12) {
    throw new Error("Set a unique ADMIN_PASSWORD of at least 12 characters in backend/.env.");
  }
  return true;
}

async function seedAdmin() {
  if (!validateConfiguration()) return;
  await mongoose.connect(MONGODB_URI);

  const email = ADMIN_EMAIL.toLowerCase().trim();
  const existingAdmin = await Admin.findOne({ email });

  if (existingAdmin && !resetExistingPassword) {
    console.log(`Admin account already exists: ${email}. Password unchanged.`);
    console.log("To explicitly update this account's password, run: npm run seed -- --reset-password");
    return;
  }

  const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, 12);

  if (existingAdmin) {
    existingAdmin.password = passwordHash;
    existingAdmin.tokenVersion = (existingAdmin.tokenVersion || 0) + 1;
    await existingAdmin.save();
    console.log(`Admin password updated successfully for: ${email}`);
    return;
  }

  await Admin.create({ email, password: passwordHash });
  console.log(`Admin account created successfully: ${email}`);
}

try {
  await seedAdmin();
} catch (error) {
  console.error("Admin setup failed:", error.message);
  process.exitCode = 1;
} finally {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
