import "dotenv/config";
import "express-async-errors";
import express from "express";
import compression from "compression";
import cors from "cors";
import morgan from "morgan";
import { connectDB } from "./config/db.js";
import authRoutes from "./routes/auth.js";
import businessRoutes from "./routes/businesses.js";
import publicRoutes from "./routes/public.js";
import mongoose from "mongoose";

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

const allowedOrigins = (process.env.FRONTEND_URL || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean);

const corsOptions = {
  origin(origin, callback) {
    // Allow server-to-server/health checks without an Origin header.
    if (!origin) return callback(null, true);
    const normalizedOrigin = origin.replace(/\/$/, "");
    if (allowedOrigins.includes(normalizedOrigin)) return callback(null, true);
    return callback(new Error(`CORS blocked for origin: ${origin}`));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204,
  maxAge: 86400,
};

// CORS must run before routes and body parsing so OPTIONS preflight is answered.
app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
app.use(compression());
app.use(express.json({ limit: "1mb" }));
app.use(morgan("dev"));

app.get("/api/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ status: "ok", service: "SmartQR API" });
});

app.get("/api/health/db", async (req, res) => {
  const start = performance.now();

  try {
    // Step 1: Check MongoDB connection
    await connectDB();

    const connected = performance.now();

    // Step 2: Ping MongoDB
    await mongoose.connection.db.admin().ping();

    const finished = performance.now();

    res.status(200).json({
      success: true,
      message: "MongoDB is connected successfully",
      timings: {
        connectionTime: `${(connected - start).toFixed(2)} ms`,
        pingTime: `${(finished - connected).toFixed(2)} ms`,
        totalTime: `${(finished - start).toFixed(2)} ms`
      }
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: "MongoDB connection failed",
      error: error.message
    });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/businesses", businessRoutes);
app.use("/api/public", publicRoutes);

app.use((req, res) => res.status(404).json({ message: "API endpoint not found" }));
app.use((err, _req, res, _next) => {
  console.error("API error:", err);
  const isValidation = err.name === "ValidationError" || err.name === "CastError";
  const status = err.status || (err.message?.startsWith("CORS blocked") ? 403 : isValidation ? 400 : 500);
  res.status(status).json({ message: status === 500 ? "Internal server error" : err.message });
});

const port = Number(process.env.PORT) || 5000;
if (!process.env.MONGODB_URI) {
  console.error("MONGODB_URI is required. Configure backend/.env before starting the API.");
  process.exit(1);
}
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error("JWT_SECRET is required and must contain at least 32 characters.");
  process.exit(1);
}

connectDB()
  .then(() => {
    const server = app.listen(port, "0.0.0.0", () => {
      console.log(`SmartQR API listening on http://localhost:${port}`);
      console.log(`Allowed frontend origins: ${allowedOrigins.join(", ")}`);
    });
    const shutdown = () => {
      server.close(() => process.exit(0));
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  })
  .catch((error) => {
    console.error("Database connection failed:", error.message);
    process.exit(1);
  });
