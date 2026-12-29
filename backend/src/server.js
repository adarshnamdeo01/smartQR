import "dotenv/config";
import "express-async-errors";
import express from "express";
import compression from "compression";
import cors from "cors";
import morgan from "morgan";
import { connectDB, ensureDB } from "./config/db.js";
import authRoutes from "./routes/auth.js";
import businessRoutes from "./routes/businesses.js";
import publicRoutes from "./routes/public.js";
import mongoose from "mongoose";
import {
  createDistributedLimiter,
  validateRedisEnv,
  waitForPendingBackgroundTasks
} from "./utils/shopCache.js";

const isProd = process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);

if (!process.env.MONGODB_URI) {
  console.error("MONGODB_URI is required. Configure backend/.env before starting the API.");
  process.exit(1);
}
const jwtSecret = process.env.JWT_SECRET || "";
if (
  jwtSecret.length < 32 ||
  /replace-with-a-unique|changeme|your-secret|example/i.test(jwtSecret)
) {
  console.error("JWT_SECRET must be a unique random secret of at least 32 characters.");
  process.exit(1);
}
try {
  validateRedisEnv();
} catch (err) {
  console.error("Invalid Redis configuration:", err.message);
  process.exit(1);
}

const rawFrontendUrl = process.env.FRONTEND_URL;
if (isProd && (!rawFrontendUrl || !rawFrontendUrl.trim())) {
  console.error("FRONTEND_URL is required in production.");
  process.exit(1);
}

const allowedOrigins = (rawFrontendUrl || "http://localhost:5173")
  .split(",")
  .map((origin) => origin.trim().replace(/\/$/, ""))
  .filter(Boolean)
  .map((origin) => {
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      console.error("Invalid FRONTEND_URL origin format:", origin);
      process.exit(1);
    }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.origin !== origin) {
      console.error("Invalid FRONTEND_URL origin (scheme/path not allowed):", origin);
      process.exit(1);
    }
    return parsed.origin;
  });

const app = express();
app.disable("x-powered-by");

const rawTrustProxy = process.env.TRUST_PROXY_HOPS;
const trustProxyValue =
  rawTrustProxy !== undefined && rawTrustProxy !== ""
    ? /^\d+$/.test(rawTrustProxy)
      ? Number(rawTrustProxy)
      : rawTrustProxy === "true"
    : process.env.VERCEL || process.env.RENDER || isProd
      ? 1
      : false;
app.set("trust proxy", trustProxyValue);

app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (isProd) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
  next();
});

const corsOptions = {
  origin(origin, callback) {
    // Allow server-to-server/health checks without an Origin header.
    if (!origin) return callback(null, true);
    const normalizedOrigin = origin.replace(/\/$/, "");
    if (allowedOrigins.includes(normalizedOrigin)) return callback(null, true);
    const err = new Error("Origin not allowed by CORS");
    err.status = 403;
    return callback(err);
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  optionsSuccessStatus: 204,
  maxAge: 86400
};

// CORS must run before routes and body parsing so OPTIONS preflight is answered.
app.use(cors(corsOptions));
app.options(/.*/, cors(corsOptions));
app.use(compression());
// Larger JSON bodies (up to 1 MB) are only needed for business creation/editing (inline logo uploads).
app.use("/api/businesses", express.json({ limit: "1mb" }));
app.use(express.json({ limit: "64kb" }));
app.use(morgan(isProd ? "tiny" : "dev"));

const healthDbLimiter = createDistributedLimiter({
  prefix: "health-db",
  windowMs: 60 * 1000,
  limit: 10,
  message: "Too many health check requests. Try again shortly."
});

app.get("/api/health", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ status: "ok", service: "SmartQR API" });
});

app.get("/api/health/db", healthDbLimiter, async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    await connectDB();

    const db = mongoose.connection.db;
    if (!db) {
      throw new Error("Database handle unavailable");
    }

    const results = [];
    for (let i = 1; i <= 5; i++) {
      const start = performance.now();
      await db.admin().ping();
      const end = performance.now();
      results.push({
        attempt: i,
        pingTime: Number((end - start).toFixed(2))
      });
    }

    const average = results.reduce((sum, item) => sum + item.pingTime, 0) / results.length;
    return res.json({
      success: true,
      pingResults: results,
      averagePing: `${average.toFixed(2)} ms`
    });
  } catch (error) {
    console.error("DB health check failed:", {
      name: error?.name || "Error",
      message: error?.message || "Unknown error"
    });
    return res.status(503).json({
      success: false,
      message: "Database unavailable"
    });
  }
});

app.use("/api/auth", ensureDB, authRoutes);
app.use("/api/businesses", ensureDB, businessRoutes);
app.use("/api/public", publicRoutes);

app.use((req, res) => res.status(404).json({ message: "API endpoint not found" }));
app.use((err, _req, res, _next) => {
  const isValidation = err?.name === "ValidationError" || err?.name === "CastError";
  const isSyntax = err instanceof SyntaxError && err?.status === 400 && "body" in err;
  const isTooLarge = err?.type === "entity.too.large" || err?.status === 413;
  const status = isTooLarge
    ? 413
    : isSyntax || isValidation
      ? 400
      : err?.status && err.status >= 400 && err.status < 500
        ? err.status
        : 500;

  console.error("API error:", {
    name: err?.name || "Error",
    status,
    message: err?.message || "Unknown error"
  });

  let message = "Internal server error";
  if (status === 403) message = "Origin not allowed by CORS";
  else if (status === 413) message = "Request payload is too large";
  else if (isSyntax) message = "Invalid JSON payload";
  else if (isValidation) message = "Invalid request data";
  else if (status < 500 && err?.message) message = err.message;

  res.status(status).json({ message });
});

const port = Number(process.env.PORT) || 5000;
if (!process.env.VERCEL) {
  connectDB()
    .then(() => {
      const server = app.listen(port, "0.0.0.0", () => {
        console.log(`SmartQR API listening on http://localhost:${port}`);
        console.log(`Allowed frontend origins: ${allowedOrigins.join(", ")}`);
      });
      const shutdown = () => {
        server.close(async () => {
          await waitForPendingBackgroundTasks();
          process.exit(0);
        });
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
    })
    .catch((error) => {
      console.error("Database connection failed:", error.message);
      process.exit(1);
    });
}

export default app;
