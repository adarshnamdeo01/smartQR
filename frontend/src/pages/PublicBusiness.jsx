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
  Check
} from "lucide-react";
import api from "../api";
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

export default function PublicBusiness({ method }) {
  const { businessId } = useParams();
  const location = useLocation();
  const preloaded = method === "direct" ? location.state?.business : null;
  const [business, setBusiness] = useState(preloaded || null);
  const [error, setError] = useState("");
  const [logoFailed, setLogoFailed] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const copyTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    setLogoFailed(false);
    setLinkCopied(false);
    if (preloaded && preloaded.businessId === businessId) {
      setBusiness(preloaded);
      setError("");
      return;
    }
    let cancelled = false;
    const endpoint =
      method === "qr"
        ? `/public/qr/${businessId}`
        : method === "nfc"
          ? `/public/nfc/${businessId}`
          : `/public/business/${businessId}`;
    setBusiness(null);
    setError("");
    api
      .get(endpoint)
      .then(({ data }) => {
        if (!cancelled) setBusiness(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err.response?.data?.message || "Business not found");
      });
    return () => {
      cancelled = true;
    };
  }, [businessId, method, preloaded]);

  const activeLinks = useMemo(() => business?.links || [], [business]);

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

  async function handleShareProfile() {
    if (!business) return;
    const shareUrl = `${window.location.origin}/business/${business.businessId}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: business.name, url: shareUrl });
        return;
      } catch (err) {
        if (err?.name === "AbortError") return;
      }
    }
    if (!navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setLinkCopied(true);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setLinkCopied(false), 2000);
    } catch {
      // Ignore clipboard failures on restricted contexts
    }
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
      <main className="luxe-shell luxe-centered">
        <div className="luxe-container" style={{ maxInlineSize: 400 }} role="status" aria-live="polite">
          <div className="luxe-card luxe-identify-card">
            <p className="muted" style={{ margin: 0 }}>
              Opening shop profile…
            </p>
          </div>
        </div>
      </main>
    );
  }

  const PrimaryIcon = primaryLink ? icons[primaryLink.type] || LinkIcon : LinkIcon;
  const nicheKey = detectNiche(business);
  const categoryLabel = NICHE_LABELS[nicheKey] || "Featured Business";
  const primarySubtitle = primaryLink
    ? PLATFORM_HINTS[primaryLink.type] || PLATFORM_HINTS.custom
    : "";

  return (
    <main className="luxe-shell" style={{ "--shop-accent": accentHex, "--shop-accent-ink": accentInk }}>
      <article className="luxe-container">
        <header className="luxe-card luxe-profile-card">
          <div className="luxe-profile-body">
            <div className="luxe-avatar">
              {business.logoUrl && !logoFailed ? (
                <img
                  src={business.logoUrl}
                  alt={`${business.name} logo`}
                  onError={() => setLogoFailed(true)}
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

        <button
          type="button"
          className="luxe-utility-tile"
          onClick={handleShareProfile}
        >
          <span className="luxe-utility-main">
            <span className="luxe-utility-icon" aria-hidden="true">
              {linkCopied ? <Check size={16} /> : <Share2 size={16} />}
            </span>
            <span>{linkCopied ? "Shop link copied" : `Share ${business.name}`}</span>
          </span>
          <small>{linkCopied ? "Ready to paste" : "Send profile"}</small>
        </button>

        <footer className="luxe-footer">Curated via Growwvia</footer>
      </article>
    </main>
  );
}
