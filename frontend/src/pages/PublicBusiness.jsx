import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams } from "react-router-dom";
import {
  Instagram,
  MessageCircle,
  MapPin,
  Star,
  Globe,
  Facebook,
  Youtube,
  ArrowUpRight,
  Link as LinkIcon,
  MapPinned,
  Share2,
  Check,
  Copy
} from "lucide-react";
import api, {
  consumePrefetchedPublic,
  isValidBusinessId,
  resolvePublicAssetUrl,
  safeHttpUrl,
  safeImageUrl
} from "../api";
import { detectNiche, NICHE_LABELS } from "../utils/reviewGenerator";

const icons = {
  instagram: Instagram,
  whatsapp: MessageCircle,
  google_maps: MapPinned,
  google_reviews: Star,
  website: Globe,
  facebook: Facebook,
  youtube: Youtube,
  custom: LinkIcon
};

const PLATFORM_HINTS = {
  google_reviews: "Share your experience",
  whatsapp: "Message directly",
  google_maps: "View directions",
  instagram: "Instagram",
  website: "Official website",
  facebook: "Facebook",
  youtube: "YouTube",
  custom: "Featured link"
};

function contrastInkForHex(hex) {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLinear = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.32 ? "#101216" : "#ffffff";
}

const CACHE_PREFIX = "smartqr_shop_";

function readCachedBusiness(id) {
  if (!id) return null;
  try {
    const raw = sessionStorage.getItem(`${CACHE_PREFIX}${id}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeCachedBusiness(data) {
  if (!data?.businessId) return;
  try {
    sessionStorage.setItem(`${CACHE_PREFIX}${data.businessId}`, JSON.stringify(data));
  } catch {
    // Ignore private mode or storage quota limits
  }
}

function removeCachedBusiness(id) {
  if (!id) return;
  try {
    sessionStorage.removeItem(`${CACHE_PREFIX}${id}`);
  } catch {
    // Ignore
  }
}

export default function PublicBusiness({ method }) {
  const { businessId } = useParams();
  const location = useLocation();
  const validId = isValidBusinessId(businessId);
  const preloaded = validId && method === "direct" ? location.state?.business : null;
  const cached = validId && !preloaded ? readCachedBusiness(businessId) : null;
  const [business, setBusiness] = useState(preloaded || cached || null);
  const [error, setError] = useState("");
  const [failedLogoUrl, setFailedLogoUrl] = useState("");
  const [shareState, setShareState] = useState("idle"); // "idle" | "prompt-copy" | "copied" | "failed"
  const [statusMessage, setStatusMessage] = useState("");
  const [loadingStatus, setLoadingStatus] = useState("");
  const copyTimerRef = useRef(null);
  const lastAnnouncementRef = useRef("");
  const lastLoadingAnnouncementRef = useRef("");

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setFailedLogoUrl("");
    setShareState("idle");
    setStatusMessage("");
    if (!validId) {
      setBusiness(null);
      setError("Business not found");
      setLoadingStatus("");
      return;
    }
    if (preloaded && preloaded.businessId === businessId) {
      writeCachedBusiness(preloaded);
      setBusiness(preloaded);
      setError("");
      setLoadingStatus("");
      return;
    }

    const warm = readCachedBusiness(businessId);
    setBusiness(warm || null);
    setError("");

    let cancelled = false;
    let statusTimer = null;
    if (!warm) {
      statusTimer = window.setTimeout(() => {
        if (cancelled) return;
        let msg = "Loading shop profile";
        if (msg === lastLoadingAnnouncementRef.current) msg += "\u00A0";
        lastLoadingAnnouncementRef.current = msg;
        setLoadingStatus(msg);
      }, 100);
    }

    const encodedId = encodeURIComponent(businessId.trim());
    const endpoint =
      method === "qr"
        ? `/public/qr/${encodedId}`
        : method === "nfc"
          ? `/public/nfc/${encodedId}`
          : `/public/business/${encodedId}`;

    const request = consumePrefetchedPublic(endpoint) || api.get(endpoint);
    request
      .then(({ data }) => {
        if (cancelled) return;
        writeCachedBusiness(data);
        setBusiness(data);
        setError("");
        setLoadingStatus("");
      })
      .catch((err) => {
        if (cancelled) return;
        setLoadingStatus("");
        if (err.response?.status === 404 || !warm) {
          if (err.response?.status === 404) removeCachedBusiness(businessId);
          setBusiness(null);
          setError(err.response?.data?.message || "Business not found");
        }
      });
    return () => {
      cancelled = true;
      if (statusTimer) window.clearTimeout(statusTimer);
    };
  }, [businessId, validId, method, preloaded]);

  const activeLinks = useMemo(
    () =>
      (business?.links || []).reduce((acc, link) => {
        const cleanUrl = safeHttpUrl(link?.url);
        if (cleanUrl) acc.push({ ...link, url: cleanUrl });
        return acc;
      }, []),
    [business]
  );

  const primaryLink = useMemo(() => {
    if (!activeLinks.length) return null;
    return (
      activeLinks.find((link) => link.type === "google_reviews") ||
      activeLinks.find((link) => link.type === "whatsapp") ||
      activeLinks[0]
    );
  }, [activeLinks]);

  const secondaryLinks = useMemo(
    () => activeLinks.filter((link) => link !== primaryLink),
    [activeLinks, primaryLink]
  );

  function legacyCopy(text) {
    const previousFocus = document.activeElement;
    const field = Object.assign(document.createElement("textarea"), { value: text });
    field.setAttribute("readonly", "");
    field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
    document.body.append(field);
    field.select();
    field.setSelectionRange(0, text.length);
    try {
      return document.execCommand("copy");
    } catch {
      return false;
    } finally {
      field.remove();
      previousFocus?.focus?.({ preventScroll: true });
    }
  }

  function showShareFeedback(ok) {
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    setShareState(ok ? "copied" : "failed");
    let msg = ok ? "Shop link copied" : "Copy blocked — tap link below to copy";
    if (msg === lastAnnouncementRef.current) msg += "\u00A0";
    lastAnnouncementRef.current = msg;
    setStatusMessage(msg);
    if (ok) {
      copyTimerRef.current = window.setTimeout(() => {
        setShareState("idle");
        setStatusMessage("");
      }, 2200);
    }
  }

  function copyProfileLinkNow() {
    if (!business) return;
    const url = `${window.location.origin}/business/${business.businessId}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => showShareFeedback(true))
        .catch(() => showShareFeedback(legacyCopy(url)));
      return;
    }
    showShareFeedback(legacyCopy(url));
  }

  async function handleShareProfile() {
    if (!business) return;
    const url = `${window.location.origin}/business/${business.businessId}`;

    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: business.name, url });
        setShareState("idle");
        setStatusMessage("");
        return;
      } catch (err) {
        if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
        setShareState("prompt-copy");
        setStatusMessage(
          err?.name === "AbortError"
            ? "Share cancelled — copy the link instead."
            : "Share unavailable — copy the link instead."
        );
        return;
      }
    }

    copyProfileLinkNow();
  }

  const accentHex = /^#[0-9a-fA-F]{6}$/.test(business?.accentColor || "")
    ? business.accentColor
    : "#1B4332";
  const accentInk = contrastInkForHex(accentHex);

  if (error) {
    return (
      <main className="luxe-shell luxe-centered">
        <div className="luxe-container" style={{ maxInlineSize: 400 }}>
          <section className="luxe-card luxe-identify-card">
            <h1 className="luxe-serif-title" style={{ marginBottom: 8 }}>
              Business unavailable
            </h1>
            <p className="luxe-desc" style={{ marginBottom: 20 }}>
              {error}
            </p>
            <Link to="/identify" className="luxe-btn-dark" style={{ width: "100%" }}>
              Enter 4-digit shop ID
            </Link>
          </section>
          <footer className="luxe-footer">Curated via Growwvia</footer>
        </div>
      </main>
    );
  }

  if (!business) {
    return (
      <main className="luxe-shell" style={{ "--shop-accent": "#1B4332", "--shop-accent-ink": "#ffffff" }}>
        <p className="visually-hidden" role="status">
          {loadingStatus}
        </p>
        <article className="luxe-container skeleton" aria-busy="true" inert="" aria-hidden="true">
          <header className="luxe-card luxe-profile-card">
            <div className="luxe-profile-body">
              <div className="luxe-avatar" />
              <span className="luxe-kicker">Featured Business</span>
              <h1 className="luxe-serif-title">Featured Local Shop</h1>
              <div className="luxe-address">Shop street address placeholder</div>
            </div>
          </header>

          <div className="luxe-primary-cta">
            <div className="luxe-primary-cta-main">
              <span className="luxe-primary-cta-icon" />
              <div>
                <div className="luxe-primary-cta-title">Featured Action</div>
                <small>Share your experience</small>
              </div>
            </div>
            <span className="luxe-primary-cta-arrow" />
          </div>

          <div className="luxe-bento-grid">
            {[0, 1, 2, 3].map((slot) => (
              <div className="luxe-bento-tile" key={slot}>
                <div className="luxe-bento-tile-top">
                  <span className="linktree-icon" />
                  <span className="linktree-arrow" />
                </div>
                <div className="luxe-bento-copy">
                  <b>Social Channel</b>
                  <small>Official link</small>
                </div>
              </div>
            ))}
          </div>

          <div className="luxe-share-wrap">
            <div className="luxe-utility-tile">
              <span className="luxe-utility-main">
                <span className="luxe-utility-icon" />
                <span>Share profile</span>
              </span>
              <small>Copy link</small>
            </div>
          </div>

          <footer className="luxe-footer">Curated via Growwvia</footer>
        </article>
      </main>
    );
  }

  const PrimaryIcon = primaryLink ? icons[primaryLink.type] || LinkIcon : LinkIcon;
  const nicheKey = detectNiche(business);
  const categoryLabel = NICHE_LABELS[nicheKey] || "Featured Business";
  const primarySubtitle = primaryLink
    ? PLATFORM_HINTS[primaryLink.type] || PLATFORM_HINTS.custom
    : "";
  const shareUrl = `${window.location.origin}/business/${business.businessId}`;
  const resolvedLogoUrl = safeImageUrl(resolvePublicAssetUrl(business.logoUrl));

  return (
    <main className="luxe-shell" style={{ "--shop-accent": accentHex, "--shop-accent-ink": accentInk }}>
      <article className="luxe-container">
        <header className="luxe-card luxe-profile-card">
          <div className="luxe-profile-body">
            <div className="luxe-avatar">
              {resolvedLogoUrl && failedLogoUrl !== resolvedLogoUrl ? (
                <img
                  src={resolvedLogoUrl}
                  alt={`${business.name} logo`}
                  fetchPriority="high"
                  decoding="async"
                  onError={() => setFailedLogoUrl(resolvedLogoUrl)}
                />
              ) : (
                <span aria-hidden="true">{business.name?.[0]}</span>
              )}
            </div>

            <span className="luxe-kicker">
              <span className="luxe-kicker-dot" aria-hidden="true" />
              {categoryLabel}
            </span>
            <h1 className="luxe-serif-title">{business.name}</h1>

            {business.address && (
              <div className="luxe-address">
                <MapPin size={12} aria-hidden="true" />
                <span>{business.address}</span>
              </div>
            )}
          </div>
        </header>

        {primaryLink && (
          <a
            className="luxe-primary-cta"
            href={primaryLink.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            <div className="luxe-primary-cta-main">
              <span className="luxe-primary-cta-icon" aria-hidden="true">
                <PrimaryIcon size={20} />
              </span>
              <div>
                <div className="luxe-primary-cta-title">{primaryLink.label}</div>
                <small>{primarySubtitle}</small>
              </div>
            </div>
            <span className="luxe-primary-cta-arrow" aria-hidden="true">
              <ArrowUpRight size={18} />
            </span>
          </a>
        )}

        {secondaryLinks.length > 0 && (
          <div className="luxe-bento-grid">
            {secondaryLinks.map((link, i) => {
              const Icon = icons[link.type] || LinkIcon;
              const hint = PLATFORM_HINTS[link.type] || PLATFORM_HINTS.custom;
              return (
                <a
                  className="luxe-bento-tile"
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  key={`${link.url}-${i}`}
                >
                  <div className="luxe-bento-tile-top">
                    <span className={`linktree-icon ${link.type}`} aria-hidden="true">
                      <Icon size={19} />
                    </span>
                    <ArrowUpRight size={17} className="linktree-arrow" aria-hidden="true" />
                  </div>
                  <div className="luxe-bento-copy">
                    <b>{link.label}</b>
                    <small>{hint}</small>
                  </div>
                </a>
              );
            })}
          </div>
        )}

        {!activeLinks.length && (
          <div className="luxe-card luxe-identify-card">
            <p className="muted" style={{ margin: 0 }}>
              No public links are available yet.
            </p>
          </div>
        )}

        <div className="luxe-share-wrap">
          <button
            type="button"
            className="luxe-utility-tile"
            data-copied={shareState === "copied" ? "" : undefined}
            data-failed={shareState === "failed" ? "" : undefined}
            onClick={handleShareProfile}
          >
            <span className="luxe-utility-main">
              <span className="luxe-utility-icon" aria-hidden="true">
                {shareState === "copied" ? <Check size={16} /> : <Share2 size={16} />}
              </span>
              <span>
                {shareState === "copied"
                  ? "Shop link copied"
                  : shareState === "failed"
                    ? "Copy shop link manually"
                    : `Share ${business.name}`}
              </span>
            </span>
            <small>
              {shareState === "copied"
                ? "Ready to paste"
                : shareState === "failed"
                  ? "Tap URL below"
                  : "Copy / share link"}
            </small>
          </button>

          {shareState === "prompt-copy" && (
            <button
              type="button"
              className="luxe-utility-tile"
              onClick={copyProfileLinkNow}
            >
              <span className="luxe-utility-main">
                <span className="luxe-utility-icon" aria-hidden="true">
                  <Copy size={16} />
                </span>
                <span>Copy profile link</span>
              </span>
              <small>Copy URL</small>
            </button>
          )}

          <span
            className={`luxe-share-status ${statusMessage ? "is-visible" : ""}`}
            role="status"
          >
            {statusMessage}
          </span>

          {shareState === "failed" && (
            <input
              type="text"
              className="luxe-share-fallback"
              aria-label="Shop profile URL"
              readOnly
              value={shareUrl}
              onFocus={(e) => e.target.select()}
              onClick={(e) => e.target.select()}
            />
          )}
        </div>

        <footer className="luxe-footer">Curated via Growwvia</footer>
      </article>
    </main>
  );
}
