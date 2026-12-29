import { Redis } from "@upstash/redis";
import { waitUntil } from "@vercel/functions";
import rateLimit, { MemoryStore } from "express-rate-limit";
import {
  BUSINESS_ID_RE,
  DATA_LOGO_RE,
  MAX_DATA_IMAGE_LENGTH,
  SHOP_CODE_RE,
  isSafePublicUrl
} from "./urlValidation.js";

export { DATA_LOGO_RE };

const KEY_PREFIX = "smartqr:v1";
const SHOP_TTL_SECONDS = 3600;
const INVALIDATE_TOMBSTONE_SECONDS = 30;
const REDIS_OP_TIMEOUT_MS = 1200;
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_COOLDOWN_MS = 30_000;

let redisClient = null;
let cachedCredentialsKey = "";
let consecutiveFailures = 0;
let circuitOpenUntil = 0;
const pendingTasks = new Set();

export function validateRedisEnv() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim() || "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim() || "";
  if (!url && !token) return { enabled: false };
  if (!url || !token) {
    throw new Error("Both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN must be set together.");
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("UPSTASH_REDIS_REST_URL must be a valid URL.");
  }
  if (parsed.protocol !== "https:") {
    throw new Error("UPSTASH_REDIS_REST_URL must use https://.");
  }
  return { enabled: true };
}

export function getRedis() {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim() || "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim() || "";
  if (!url || !token) return null;
  try {
    if (new URL(url).protocol !== "https:") return null;
  } catch {
    return null;
  }
  const credsKey = `${url}\0${token}`;
  if (!redisClient || cachedCredentialsKey !== credsKey) {
    redisClient = new Redis({ url, token });
    cachedCredentialsKey = credsKey;
  }
  return redisClient;
}

function isCircuitOpen() {
  return Date.now() < circuitOpenUntil;
}

function recordRedisSuccess() {
  if (consecutiveFailures > 0 || circuitOpenUntil > 0) {
    consecutiveFailures = 0;
    circuitOpenUntil = 0;
  }
}

function recordRedisFailure(context, err) {
  consecutiveFailures += 1;
  if (consecutiveFailures === CIRCUIT_FAILURE_THRESHOLD) {
    circuitOpenUntil = Date.now() + CIRCUIT_COOLDOWN_MS;
    console.error(`Redis circuit open (${CIRCUIT_COOLDOWN_MS}ms) after ${context}:`, err?.message || err);
  } else if (!isCircuitOpen()) {
    console.error(`Redis ${context} error:`, err?.message || err);
  }
}

async function runRedisOp(context, fn) {
  const redis = getRedis();
  if (!redis || isCircuitOpen()) return null;
  let timer;
  try {
    const result = await Promise.race([
      fn(redis),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("Redis operation timed out")), REDIS_OP_TIMEOUT_MS);
      })
    ]);
    recordRedisSuccess();
    return result;
  } catch (err) {
    recordRedisFailure(context, err);
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function normalizeBusinessId(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toUpperCase();
  return BUSINESS_ID_RE.test(trimmed) ? trimmed : null;
}

export function normalizeShopCode(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SHOP_CODE_RE.test(trimmed) ? trimmed : null;
}

export function serializePublicBusiness(business) {
  const rawLogo = String(business.logoUrl || "").trim();
  const isDataLogo = rawLogo.length <= MAX_DATA_IMAGE_LENGTH && DATA_LOGO_RE.test(rawLogo);
  const logoVersion = business.updatedAt ? new Date(business.updatedAt).getTime() : 1;
  const safeExternalLogo = !isDataLogo && isSafePublicUrl(rawLogo) ? rawLogo : "";
  return {
    businessId: business.businessId,
    name: business.name,
    logoUrl: isDataLogo ? `/public/logo/${business.businessId}?v=${logoVersion}` : safeExternalLogo,
    address: business.address,
    description: business.description,
    category: business.category || "",
    services: business.services || "",
    accentColor: /^#[0-9a-fA-F]{6}$/.test(String(business.accentColor || "")) ? business.accentColor : "",
    links: (business.links || [])
      .filter((link) => link?.active && isSafePublicUrl(link.url))
      .map(({ label, type, url }) => ({ label, type, url }))
  };
}

async function safeGetShop(key) {
  const data = await runRedisOp("get", (redis) => redis.get(key));
  if (!data || typeof data !== "object" || !normalizeBusinessId(data.businessId)) {
    return null;
  }
  return data;
}

export function getCachedShopByBusinessId(businessId) {
  const id = normalizeBusinessId(businessId);
  if (!id) return Promise.resolve(null);
  return safeGetShop(`${KEY_PREFIX}:biz:${id}`);
}

export function getCachedShopByCode(shopCode) {
  const code = normalizeShopCode(shopCode);
  if (!code) return Promise.resolve(null);
  return safeGetShop(`${KEY_PREFIX}:code:${code}`);
}

export async function setCachedShop(business, serializedPayload = null, fetchedAtMs = Date.now()) {
  const id = normalizeBusinessId(business?.businessId);
  if (!id || !business.active) return;
  const code = normalizeShopCode(business.shopCode);
  const payload = serializedPayload || serializePublicBusiness(business);

  // Skip warming if a newer invalidation tombstone exists (prevents resurrecting deactivated/deleted shops).
  const tombstone = await runRedisOp("tombstone-check", (redis) => redis.get(`${KEY_PREFIX}:inv:${id}`));
  if (typeof tombstone === "number" && tombstone >= fetchedAtMs) {
    return;
  }

  await runRedisOp("setCachedShop", (redis) => {
    const pipeline = redis.pipeline();
    pipeline.set(`${KEY_PREFIX}:biz:${id}`, payload, { ex: SHOP_TTL_SECONDS });
    if (code) {
      pipeline.set(`${KEY_PREFIX}:code:${code}`, payload, { ex: SHOP_TTL_SECONDS });
    }
    return pipeline.exec();
  });
}

export async function invalidateShopCache({ businessId, shopCode, previousShopCode } = {}) {
  const id = normalizeBusinessId(businessId);
  const code = normalizeShopCode(shopCode);
  const prevCode = normalizeShopCode(previousShopCode);
  const keys = [];
  if (id) keys.push(`${KEY_PREFIX}:biz:${id}`);
  if (code) keys.push(`${KEY_PREFIX}:code:${code}`);
  if (prevCode && prevCode !== code) keys.push(`${KEY_PREFIX}:code:${prevCode}`);
  if (!id && !keys.length) return;

  const attempt = () =>
    runRedisOp("invalidateShopCache", (redis) => {
      const pipeline = redis.pipeline();
      if (keys.length) pipeline.del(...keys);
      if (id) pipeline.set(`${KEY_PREFIX}:inv:${id}`, Date.now(), { ex: INVALIDATE_TOMBSTONE_SECONDS });
      return pipeline.exec();
    });

  const result = await attempt();
  if (result === null && getRedis() && !isCircuitOpen()) {
    await attempt();
  }
}

/** Express rate-limit middleware backed by Upstash Redis pipeline with MemoryStore fallback. */
export function createDistributedLimiter({ prefix, windowMs, limit, message, skipSuccessfulRequests = false, keyGenerator }) {
  const fallbackStore = new MemoryStore();
  let initialized = false;
  const windowSec = Math.max(1, Math.ceil(windowMs / 1000));

  const store = {
    init(options) {
      if (!initialized && typeof fallbackStore.init === "function") {
        fallbackStore.init(options);
        initialized = true;
      }
    },
    async increment(key) {
      const safeKey = String(key || "unknown").slice(0, 128);
      const bucket = Math.floor(Date.now() / windowMs);
      const redisKey = `${KEY_PREFIX}:rl:${prefix}:${bucket}:${safeKey}`;
      const res = await runRedisOp("rateLimit", async (redis) => {
        const p = redis.pipeline();
        p.incr(redisKey);
        p.expire(redisKey, windowSec + 5);
        return p.exec();
      });
      if (Array.isArray(res) && typeof res[0] === "number") {
        return {
          totalHits: res[0],
          resetTime: new Date((bucket + 1) * windowMs)
        };
      }
      return fallbackStore.increment(safeKey);
    },
    async decrement(key) {
      const safeKey = String(key || "unknown").slice(0, 128);
      const bucket = Math.floor(Date.now() / windowMs);
      const redisKey = `${KEY_PREFIX}:rl:${prefix}:${bucket}:${safeKey}`;
      const res = await runRedisOp("rateLimitDecr", (redis) => redis.decr(redisKey));
      if (res === null) {
        return fallbackStore.decrement(safeKey);
      }
    },
    async resetKey(key) {
      const safeKey = String(key || "unknown").slice(0, 128);
      const bucket = Math.floor(Date.now() / windowMs);
      await runRedisOp("rateLimitReset", (redis) => redis.del(`${KEY_PREFIX}:rl:${prefix}:${bucket}:${safeKey}`));
      return fallbackStore.resetKey(safeKey);
    }
  };

  return rateLimit({
    windowMs,
    limit,
    skipSuccessfulRequests,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message },
    store,
    ...(keyGenerator ? { keyGenerator } : {})
  });
}

export function scheduleBackgroundTask(label, taskFn) {
  const promise = Promise.resolve()
    .then(taskFn)
    .catch((err) => {
      console.error(`${label} failed:`, err?.message || err);
    })
    .finally(() => {
      pendingTasks.delete(promise);
    });
  pendingTasks.add(promise);
  if (process.env.VERCEL) {
    try {
      waitUntil(promise);
    } catch {
      // Outside Vercel runtime context
    }
  }
  return promise;
}

export async function waitForPendingBackgroundTasks(timeoutMs = 2000) {
  if (!pendingTasks.size) return;
  await Promise.race([
    Promise.allSettled([...pendingTasks]),
    new Promise((resolve) => setTimeout(resolve, timeoutMs))
  ]);
}
