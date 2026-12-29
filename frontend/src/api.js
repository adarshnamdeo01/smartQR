import axios from "axios";

const configuredApiUrl = import.meta.env.VITE_API_URL || "http://localhost:5000/api";
const configuredPublicBase = import.meta.env.VITE_PUBLIC_BASE_URL?.trim();
const browserOrigin = window.location.origin;
const browserHost = window.location.hostname;
const isLocalhost = (value) => {
  try {
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(value).hostname);
  } catch {
    return false;
  }
};
const isPrivateLanHost = (host) =>
  /^192\.168\.\d+\.\d+$/.test(host) ||
  /^10\.\d+\.\d+\.\d+$/.test(host) ||
  /^172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+$/.test(host);

const isTunnelHost = import.meta.env.DEV && browserHost.endsWith(".trycloudflare.com");

const rawApiUrl = isTunnelHost && isLocalhost(configuredApiUrl)
  ? "/api"
  : import.meta.env.DEV && isLocalhost(configuredApiUrl) && isPrivateLanHost(browserHost)
    ? configuredApiUrl.replace(/^(https?:\/\/)(localhost|127\.0\.0\.1|\[::1\])/, `$1${browserHost}`)
    : configuredApiUrl;

export const API_URL = rawApiUrl.replace(/\/+$/, "");

if (typeof document !== "undefined") {
  try {
    const apiOrigin = new URL(API_URL, window.location.origin).origin;
    const hasPreconnect = Array.from(document.head.querySelectorAll('link[rel="preconnect"]')).some(
      (el) => el.href.replace(/\/+$/, "") === apiOrigin
    );
    if (apiOrigin !== window.location.origin && !hasPreconnect) {
      const link = document.createElement("link");
      link.rel = "preconnect";
      link.href = apiOrigin;
      link.crossOrigin = "anonymous";
      document.head.append(link);
    }
  } catch {
    // Ignore malformed API URLs
  }
}

// A local development URL can be baked into a production Vite build. In that
// case, use the deployed site's actual origin for universal, QR, and NFC URLs.
const publicBase =
  configuredPublicBase && !(isLocalhost(configuredPublicBase) && !isLocalhost(browserOrigin))
    ? configuredPublicBase
    : browserOrigin;

export const PUBLIC_BASE = publicBase.replace(/\/+$/, "");

const BUSINESS_ID_RE = /^BUS-[0-9A-F]{10}$/i;
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;

export function isValidBusinessId(id) {
  return typeof id === "string" && BUSINESS_ID_RE.test(id.trim());
}

export function safeHttpUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return "";
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.toString() : "";
  } catch {
    return "";
  }
}

export function safeImageUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length <= 450_000 && SAFE_DATA_IMAGE_RE.test(trimmed)) return trimmed;
  if (trimmed.startsWith("/api/public/") || trimmed.startsWith("/public/")) return trimmed;
  return safeHttpUrl(trimmed);
}

const api = axios.create({ baseURL: API_URL });

api.interceptors.request.use((config) => {
  const token = localStorage.getItem("smartqr_token");
  const requestUrl = config.url || "";
  if (token && !requestUrl.startsWith("/public/")) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  (error) => {
    const requestUrl = error.config?.url || "";
    if (error.response?.status === 401 && !requestUrl.includes("/auth/login")) {
      localStorage.removeItem("smartqr_token");
      if (window.location.pathname.startsWith("/admin") && window.location.pathname !== "/admin/login") {
        window.location.replace("/admin/login");
      }
    }
    return Promise.reject(error);
  }
);

export default api;

let pendingPrefetch = null;

export function resolvePublicAssetUrl(url) {
  if (!url) return "";
  if (url.startsWith("/public/")) return `${API_URL}${url}`;
  return url;
}

export function startInitialPublicPrefetch() {
  if (typeof window === "undefined") return;
  const match = window.location.pathname.match(/^\/(qr|nfc|business)\/([^/]+)$/);
  if (!match) return;
  const [, kind, rawBusinessId] = match;
  if (!isValidBusinessId(rawBusinessId)) return;
  const endpoint = `/public/${kind}/${encodeURIComponent(rawBusinessId)}`;
  if (pendingPrefetch?.endpoint === endpoint) return;

  const promise = api.get(endpoint);
  // Prevent unhandled-rejection warnings before PublicBusiness attaches .catch()
  promise.catch(() => {});
  pendingPrefetch = { endpoint, promise };
  window.setTimeout(() => {
    if (pendingPrefetch?.promise === promise) pendingPrefetch = null;
  }, 1000);
}

export function consumePrefetchedPublic(endpoint) {
  if (!pendingPrefetch || pendingPrefetch.endpoint !== endpoint) return null;
  return pendingPrefetch.promise;
}
