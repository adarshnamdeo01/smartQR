import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Plus,
  Trash2,
  Save,
  Copy,
  Download,
  Smartphone,
  QrCode,
  RefreshCw,
  ExternalLink,
  AlertCircle,
  Upload,
  X,
  Pipette,
  RotateCcw
} from "lucide-react";
import QRCode from "qrcode";
import api, { PUBLIC_BASE, isValidBusinessId } from "../api";
import ConfirmDialog from "../components/ConfirmDialog";
import { formatScanDateTime } from "../utils/formatDateTime";

const LINK_PRESETS = {
  instagram: {
    name: "Instagram",
    defaultLabel: "Follow us on Instagram",
    fieldLabel: "Instagram username",
    placeholder: "e.g. muskansalon",
    inputMode: "text",
    toUrl: (raw) => {
      const val = raw.trim();
      if (!val) return "";
      if (/^https?:\/\//i.test(val)) return val;
      return `https://instagram.com/${val.replace(/^@+/, "").replace(/^\/+/, "")}`;
    },
    fromUrl: (url) => {
      const match = String(url || "").match(/^https?:\/\/(?:www\.)?instagram\.com\/([^/?#]+)/i);
      return match ? match[1] : url || "";
    }
  },
  whatsapp: {
    name: "WhatsApp",
    defaultLabel: "Chat on WhatsApp",
    fieldLabel: "WhatsApp number (with country code)",
    placeholder: "e.g. 919876543210",
    inputMode: "tel",
    toUrl: (raw) => {
      const val = raw.trim();
      if (!val) return "";
      if (/^https?:\/\//i.test(val)) return val;
      const digits = val.replace(/\D/g, "");
      if (!digits) return "";
      const normalized = digits.length === 10 ? `91${digits}` : digits;
      return `https://wa.me/${normalized}`;
    },
    fromUrl: (url) => {
      const match = String(url || "").match(/^https?:\/\/wa\.me\/(\d+)/i);
      return match ? match[1] : url || "";
    }
  },
  google_reviews: {
    name: "Google Reviews",
    defaultLabel: "Write a Google Review",
    fieldLabel: "Google Review link",
    placeholder: "https://g.page/r/...",
    inputMode: "url",
    toUrl: (raw) => normalizeWebUrl(raw),
    fromUrl: (url) => url || ""
  },
  google_maps: {
    name: "Google Maps",
    defaultLabel: "Get Directions",
    fieldLabel: "Google Maps link",
    placeholder: "https://maps.google.com/...",
    inputMode: "url",
    toUrl: (raw) => normalizeWebUrl(raw),
    fromUrl: (url) => url || ""
  },
  website: {
    name: "Website",
    defaultLabel: "Visit Our Website",
    fieldLabel: "Website address",
    placeholder: "e.g. example.com",
    inputMode: "url",
    toUrl: (raw) => normalizeWebUrl(raw),
    fromUrl: (url) => url || ""
  },
  facebook: {
    name: "Facebook",
    defaultLabel: "Follow us on Facebook",
    fieldLabel: "Facebook username or page",
    placeholder: "e.g. muskansalon",
    inputMode: "text",
    toUrl: (raw) => {
      const val = raw.trim();
      if (!val) return "";
      if (/^https?:\/\//i.test(val)) return val;
      return `https://facebook.com/${val.replace(/^@+/, "").replace(/^\/+/, "")}`;
    },
    fromUrl: (url) => {
      const match = String(url || "").match(/^https?:\/\/(?:www\.)?facebook\.com\/([^/?#]+)/i);
      return match ? match[1] : url || "";
    }
  },
  youtube: {
    name: "YouTube",
    defaultLabel: "Subscribe on YouTube",
    fieldLabel: "YouTube @handle",
    placeholder: "e.g. @muskansalon",
    inputMode: "text",
    toUrl: (raw) => {
      const val = raw.trim();
      if (!val) return "";
      if (/^https?:\/\//i.test(val)) return val;
      const handle = val.replace(/^\/+/, "");
      return `https://youtube.com/${handle.startsWith("@") ? handle : `@${handle}`}`;
    },
    fromUrl: (url) => {
      const match = String(url || "").match(/^https?:\/\/(?:www\.)?youtube\.com\/(@?[^/?#]+)/i);
      return match ? match[1] : url || "";
    }
  },
  custom: {
    name: "Custom",
    defaultLabel: "",
    fieldLabel: "Destination URL",
    placeholder: "https://...",
    inputMode: "url",
    toUrl: (raw) => normalizeWebUrl(raw),
    fromUrl: (url) => url || ""
  }
};

function normalizeWebUrl(raw) {
  const val = raw.trim();
  if (!val) return "";
  return /^https?:\/\//i.test(val) ? val : `https://${val}`;
}

function makeClientKey() {
  return typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

async function compressImageFile(file, maxWidth, maxLength = 440_000) {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("Could not decode image"));
      image.src = objectUrl;
    });
    const natW = img.naturalWidth || maxWidth;
    const natH = img.naturalHeight || maxWidth;
    let scale = Math.min(1, maxWidth / natW, maxWidth / natH);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");

    for (let step = 0; step < 3; step++) {
      const width = Math.max(1, Math.round(natW * scale));
      const height = Math.max(1, Math.round(natH * scale));
      canvas.width = width;
      canvas.height = height;
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      let dataUrl = canvas.toDataURL("image/webp", 0.82);
      if (!dataUrl.startsWith("data:image/webp")) {
        // Fill dark backdrop before JPEG encoding so transparent PNGs stay consistent.
        ctx.globalCompositeOperation = "destination-over";
        ctx.fillStyle = "#14161b";
        ctx.fillRect(0, 0, width, height);
        ctx.globalCompositeOperation = "source-over";
        dataUrl = canvas.toDataURL("image/jpeg", 0.78);
      }
      if (dataUrl.length <= maxLength) return dataUrl;
      scale *= 0.7;
    }
    throw new Error("Image is still too large after compression. Choose a smaller image.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

const DEFAULT_LABELS = new Set(Object.values(LINK_PRESETS).map((p) => p.defaultLabel).filter(Boolean));
const QUICK_PRESET_KEYS = ["instagram", "whatsapp", "google_reviews", "google_maps", "website", "custom"];

const SHOP_CATEGORIES = [
  ["", "Auto-detect from name"],
  ["salon", "Salon & Beauty"],
  ["food", "Cafe & Restaurant"],
  ["clinic", "Clinic & Medical"],
  ["retail", "Shop & Boutique"],
  ["fitness", "Gym & Fitness"],
  ["education", "Academy & Coaching"],
  ["repair", "Repair & Service"],
  ["other", "Other local business"]
];

const LUXE_SWATCHES = [
  ["#1B4332", "Forest"],
  ["#121212", "Obsidian"],
  ["#6B1D2F", "Burgundy"],
  ["#1E3A5F", "Navy"],
  ["#9A3412", "Terracotta"],
  ["#7C5819", "Bronze"],
  ["#4C1D95", "Plum"],
  ["#0F766E", "Teal"]
];

const types = Object.entries(LINK_PRESETS).map(([key, preset]) => [key, preset.name]);
const emptyForm = {
  name: "",
  logoUrl: "",
  coverImageUrl: "",
  accentColor: "#1B4332",
  address: "",
  description: "",
  category: "",
  services: "",
  shopCode: "",
  active: true,
  scans: 0,
  lastScannedAt: null,
  links: []
};

export default function BusinessForm() {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const editing = Boolean(id);
  const [form, setForm] = useState(emptyForm);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState(() =>
    location.state?.created ? "Shop created! Your QR code and NFC URL are ready below." : ""
  );
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmResetScans, setConfirmResetScans] = useState(false);
  const [resettingScans, setResettingScans] = useState(false);
  const [resetError, setResetError] = useState("");
  const [loading, setLoading] = useState(editing);
  const [generatingCode, setGeneratingCode] = useState(false);
  const [copied, setCopied] = useState("");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const copyTimerRef = useRef(null);
  const resetVersionRef = useRef(0);
  const logoInputRef = useRef(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!editing) return;
    if (!isValidBusinessId(id)) {
      setLoadError("Business not found");
      setLoading(false);
      return;
    }
    let cancelled = false;
    api
      .get(`/businesses/${encodeURIComponent(id.trim())}`)
      .then(({ data }) => {
        if (!cancelled) {
          const loadedLinks = (data.links || []).map((link) => {
            const preset = LINK_PRESETS[link.type] || LINK_PRESETS.custom;
            return { ...link, rawInput: preset.fromUrl(link.url) };
          });
          setForm({ ...emptyForm, ...data, links: loadedLinks });
        }
      })
      .catch((err) => {
        if (!cancelled) setLoadError(err.response?.data?.message || "Could not load business");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, editing]);

  const qrUrl = useMemo(() => (form.businessId ? `${PUBLIC_BASE}/qr/${form.businessId}` : ""), [form.businessId]);
  const nfcUrl = useMemo(() => (form.businessId ? `${PUBLIC_BASE}/nfc/${form.businessId}` : ""), [form.businessId]);

  useEffect(() => {
    let cancelled = false;
    if (!qrUrl) {
      setQrDataUrl("");
      return;
    }
    QRCode.toDataURL(qrUrl, {
      errorCorrectionLevel: "H",
      margin: 2,
      width: 320,
      color: { dark: "#0f172a", light: "#ffffff" }
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setError("Could not generate this shop's QR code");
      });
    return () => {
      cancelled = true;
    };
  }, [qrUrl]);

  function change(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function addPresetLink(type = "instagram") {
    const preset = LINK_PRESETS[type] || LINK_PRESETS.custom;
    change("links", [
      ...form.links,
      { _clientKey: makeClientKey(), label: preset.defaultLabel, type, url: "", rawInput: "", active: true }
    ]);
  }

  function changeLinkType(index, nextType) {
    const preset = LINK_PRESETS[nextType] || LINK_PRESETS.custom;
    setForm((current) => ({
      ...current,
      links: current.links.map((link, i) => {
        if (i !== index) return link;
        const shouldAutoLabel = !link.label || DEFAULT_LABELS.has(link.label);
        const nextRaw = link.rawInput ?? "";
        return {
          ...link,
          type: nextType,
          label: shouldAutoLabel ? preset.defaultLabel : link.label,
          url: preset.toUrl(nextRaw)
        };
      })
    }));
  }

  function changeLinkInput(index, rawValue) {
    setForm((current) => ({
      ...current,
      links: current.links.map((link, i) => {
        if (i !== index) return link;
        const preset = LINK_PRESETS[link.type] || LINK_PRESETS.custom;
        return {
          ...link,
          rawInput: rawValue,
          url: preset.toUrl(rawValue)
        };
      })
    }));
  }

  function changeLink(index, key, value) {
    setForm((current) => ({
      ...current,
      links: current.links.map((link, i) => (i === index ? { ...link, [key]: value } : link))
    }));
  }

  async function generateCode() {
    setGeneratingCode(true);
    setError("");
    try {
      const { data } = await api.get("/businesses/next-shop-code");
      change("shopCode", data.shopCode);
    } catch (err) {
      setError(err.response?.data?.message || "Could not generate a shop ID");
    } finally {
      setGeneratingCode(false);
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    const trimmedCode = String(form.shopCode || "").trim();
    if (editing && !/^\d{4}$/.test(trimmedCode)) {
      setError("Shop ID must contain exactly 4 digits");
      return;
    }
    if (!editing && trimmedCode && !/^\d{4}$/.test(trimmedCode)) {
      setError("Shop ID must contain exactly 4 digits");
      return;
    }
    if (form.accentColor && !/^#[0-9a-fA-F]{6}$/.test(form.accentColor.trim())) {
      setError("Shop brand color must be a valid 6-digit hex code (e.g. #1B4332)");
      return;
    }
    for (let i = 0; i < form.links.length; i++) {
      const l = form.links[i];
      if (!l.url || !/^https?:\/\/.+/i.test(l.url.trim())) {
        setError(`Enter a valid username, phone number, or URL for link ${i + 1}`);
        return;
      }
    }
    const payload = {
      name: form.name,
      logoUrl: form.logoUrl || "",
      address: form.address || "",
      description: form.description || "",
      category: form.category || "",
      services: form.services || "",
      accentColor: form.accentColor || "",
      shopCode: trimmedCode,
      active: form.active !== false,
      links: form.links.map(({ rawInput: _raw, _clientKey: _ck, ...rest }) => rest)
    };
    const resetVerAtStart = resetVersionRef.current;
    setSaving(true);
    try {
      if (editing) {
        if (!isValidBusinessId(id)) {
          setError("Invalid business ID");
          return;
        }
        const { data } = await api.put(`/businesses/${encodeURIComponent(id.trim())}`, payload);
        const reloadedLinks = (data.links || []).map((link) => {
          const preset = LINK_PRESETS[link.type] || LINK_PRESETS.custom;
          return { ...link, rawInput: preset.fromUrl(link.url) };
        });
        const scanOverride =
          resetVersionRef.current !== resetVerAtStart ? { scans: 0, lastScannedAt: null } : {};
        setForm({ ...emptyForm, ...data, ...scanOverride, links: reloadedLinks });
        setNotice("Shop details saved successfully.");
      } else {
        const { data } = await api.post("/businesses", payload);
        navigate(`/admin/businesses/${encodeURIComponent(data.businessId)}`, { replace: true, state: { created: true } });
      }
    } catch (err) {
      setError(err.response?.data?.message || "Could not save shop");
    } finally {
      setSaving(false);
    }
  }

  async function copyText(value, key) {
    if (!navigator.clipboard?.writeText) {
      setError("Clipboard access is unavailable. Please copy the URL manually.");
      return;
    }
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(""), 1600);
    } catch {
      setError("Clipboard access failed. Please copy the URL manually.");
    }
  }

  function downloadQr() {
    if (!qrDataUrl) return;
    const anchor = document.createElement("a");
    anchor.href = qrDataUrl;
    anchor.download = `${(form.name || "shop").trim().replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-qr.png`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  async function deleteBusiness() {
    if (!isValidBusinessId(id)) return;
    setDeleting(true);
    setError("");
    try {
      await api.delete(`/businesses/${encodeURIComponent(id.trim())}`);
      navigate("/admin/businesses", { replace: true });
    } catch (err) {
      setError(err.response?.data?.message || "Could not delete shop");
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  async function resetScans() {
    if (!isValidBusinessId(id)) return;
    setResettingScans(true);
    setResetError("");
    setNotice("");
    try {
      await api.post(`/businesses/${encodeURIComponent(id.trim())}/reset-scans`);
      resetVersionRef.current += 1;
      setForm((current) => ({ ...current, scans: 0, lastScannedAt: null }));
      setNotice("Scan count and last scanned history cleared.");
      setConfirmResetScans(false);
    } catch (err) {
      setResetError(err.response?.data?.message || "Could not reset scan count");
    } finally {
      setResettingScans(false);
    }
  }

  const lastScanInfo = formatScanDateTime(form.lastScannedAt);

  if (loading) {
    return (
      <div className="empty-state" role="status" aria-live="polite">
        Loading shop details…
      </div>
    );
  }

  if (loadError) {
    return (
      <section className="card">
        <div className="error-box" role="alert" style={{ marginBottom: 14 }}>
          <AlertCircle size={16} aria-hidden="true" />
          <span>{loadError}</span>
        </div>
        <Link to="/admin/businesses" className="btn secondary small">
          Back to businesses
        </Link>
      </section>
    );
  }

  return (
    <>
      <Link to="/admin/businesses" className="back-link">
        <ArrowLeft size={15} aria-hidden="true" />
        <span>Back to businesses</span>
      </Link>

      <div className="page-heading">
        <div>
          <h1>{editing ? form.name : "Register a new shop"}</h1>
          <p>Manage shop details, public links, 4-digit ID, and QR/NFC handover.</p>
        </div>
      </div>

      <form onSubmit={submit} className="form-layout">
        <div className="form-main">
          <section className="card">
            <div className="panel-head">
              <div>
                <h2>1. Shop details</h2>
                <p>Displayed on the customer&apos;s public profile page.</p>
              </div>
            </div>
            <div className="fields-grid">
              <label className="span-2">
                Shop / business name *
                <input
                  name="name"
                  value={form.name}
                  onChange={(e) => change("name", e.target.value)}
                  required
                  maxLength={120}
                  placeholder="e.g. Muskan Salon & Academy"
                />
              </label>
              <div className="field-group span-2">
                <label htmlFor="logo-url-input">Logo image (upload or URL)</label>
                <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
                  {form.logoUrl?.startsWith("data:image/") ? (
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 10,
                        flex: 1,
                        padding: "6px 10px",
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        background: "var(--bg-subtle)"
                      }}
                    >
                      <img
                        src={form.logoUrl}
                        alt="Uploaded logo preview"
                        style={{ width: 34, height: 34, borderRadius: 8, objectFit: "cover" }}
                      />
                      <span className="muted" style={{ flex: 1 }}>
                        Uploaded logo ready
                      </span>
                      <button
                        type="button"
                        className="danger-icon"
                        aria-label="Remove uploaded logo"
                        onClick={() => change("logoUrl", "")}
                      >
                        <X size={16} aria-hidden="true" />
                      </button>
                    </div>
                  ) : (
                    <input
                      id="logo-url-input"
                      name="logoUrl"
                      type="url"
                      spellCheck={false}
                      style={{ flex: 1, minWidth: 200 }}
                      value={form.logoUrl || ""}
                      onChange={(e) => change("logoUrl", e.target.value)}
                      placeholder="https://.../logo.png"
                    />
                  )}
                  <button
                    type="button"
                    className="btn secondary small"
                    onClick={() => logoInputRef.current?.click()}
                  >
                    <Upload size={14} aria-hidden="true" />
                    <span>Upload</span>
                  </button>
                  <input
                    ref={logoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    hidden
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (!file) return;
                      if (!["image/png", "image/jpeg", "image/webp", "image/gif"].includes(file.type)) {
                        setError("Please upload a PNG, JPG, WebP, or GIF image.");
                        return;
                      }
                      try {
                        setError("");
                        const compressed = await compressImageFile(file, 320, 90_000);
                        change("logoUrl", compressed);
                      } catch {
                        setError("Could not process that logo image. Try a smaller PNG or JPG.");
                      }
                    }}
                  />
                </div>
              </div>

              <div className="field-group span-2">
                <label htmlFor="accent-hex-input">Shop brand color</label>
                <div className="color-picker-panel">
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    {LUXE_SWATCHES.map(([hex, label]) => {
                      const active = (form.accentColor || "#1B4332").toUpperCase() === hex;
                      return (
                        <button
                          key={hex}
                          type="button"
                          className="preset-chip"
                          aria-pressed={active}
                          onClick={() => change("accentColor", hex)}
                          style={{
                            borderColor: active ? hex : undefined,
                            background: active ? `${hex}14` : undefined
                          }}
                        >
                          <span
                            aria-hidden="true"
                            style={{ width: 12, height: 12, borderRadius: "50%", background: hex, display: "inline-block" }}
                          />
                          <span>{label}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="color-controls-row">
                    <input
                      id="accent-color-wheel"
                      type="color"
                      className="native-color-input"
                      aria-label="Open color wheel"
                      value={/^#[0-9a-fA-F]{6}$/.test(form.accentColor || "") ? form.accentColor : "#1B4332"}
                      onChange={(e) => change("accentColor", e.target.value.toUpperCase())}
                    />
                    <input
                      id="accent-hex-input"
                      name="accentColor"
                      type="text"
                      className="hex-color-input"
                      spellCheck={false}
                      maxLength={7}
                      aria-label="Hex color code"
                      value={form.accentColor || ""}
                      onChange={(e) => {
                        let v = e.target.value.trim().toUpperCase();
                        if (v && !v.startsWith("#")) v = `#${v}`;
                        change("accentColor", v.slice(0, 7));
                      }}
                      placeholder="#1B4332"
                    />
                    {typeof window !== "undefined" && "EyeDropper" in window && (
                      <button
                        type="button"
                        className="btn secondary small"
                        onClick={async () => {
                          try {
                            const dropper = new window.EyeDropper();
                            const result = await dropper.open();
                            if (result?.sRGBHex) change("accentColor", result.sRGBHex.toUpperCase());
                          } catch {
                            // User cancelled eyedropper.
                          }
                        }}
                      >
                        <Pipette size={14} aria-hidden="true" />
                        <span>Eyedropper</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <label className="span-2">
                Full shop address
                <textarea
                  name="address"
                  rows="2"
                  maxLength={300}
                  value={form.address || ""}
                  onChange={(e) => change("address", e.target.value)}
                  placeholder="Shop address"
                />
              </label>
              <label className="span-2">
                Short description (used to tailor review drafts)
                <textarea
                  name="description"
                  rows="2"
                  maxLength={500}
                  value={form.description || ""}
                  onChange={(e) => change("description", e.target.value)}
                  placeholder="Describe the shop's specialty (e.g. specialty coffee, bridal makeup, attar)"
                />
              </label>
              <label>
                Business category
                <select
                  name="category"
                  value={form.category || ""}
                  onChange={(e) => change("category", e.target.value)}
                >
                  {SHOP_CATEGORIES.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Main services (for reviews)
                <input
                  name="services"
                  maxLength={200}
                  value={form.services || ""}
                  onChange={(e) => change("services", e.target.value)}
                  placeholder="e.g. haircut, bridal makeup, facial"
                />
              </label>
            </div>
          </section>

          <section className="card">
            <div className="panel-head">
              <div>
                <h2>2. Business links</h2>
                <p>Tap a preset to add a link — just enter a username or phone number and the URL builds automatically.</p>
              </div>
            </div>

            <div className="preset-bar" aria-label="Quick add link presets">
              {QUICK_PRESET_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  className="preset-chip"
                  onClick={() => addPresetLink(key)}
                >
                  <Plus size={13} aria-hidden="true" />
                  <span>{LINK_PRESETS[key].name}</span>
                </button>
              ))}
            </div>

            {form.links.length === 0 ? (
              <div className="empty-inline">
                No links added yet. Tap Instagram, WhatsApp, or any preset above to add one in seconds.
              </div>
            ) : (
              form.links.map((link, index) => {
                const preset = LINK_PRESETS[link.type] || LINK_PRESETS.custom;
                const displayInput = link.rawInput !== undefined ? link.rawInput : preset.fromUrl(link.url);
                return (
                  <div className="link-editor" key={link._id || link._clientKey || index}>
                    <div className="link-editor-top">
                      <b>
                        {preset.name} link {index + 1}
                      </b>
                      <button
                        type="button"
                        className="danger-icon"
                        aria-label={`Remove link ${index + 1}`}
                        onClick={() => change("links", form.links.filter((_, i) => i !== index))}
                      >
                        <Trash2 size={16} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="fields-grid">
                      <label>
                        Platform
                        <select
                          value={link.type || "custom"}
                          onChange={(e) => changeLinkType(index, e.target.value)}
                        >
                          {types.map(([value, label]) => (
                            <option key={value} value={value}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Display name
                        <input
                          value={link.label || ""}
                          onChange={(e) => changeLink(index, "label", e.target.value)}
                          required
                          maxLength={80}
                          placeholder={preset.defaultLabel || "e.g. Write a Google Review"}
                        />
                      </label>
                      <label className="span-2">
                        {preset.fieldLabel}
                        <input
                          type={preset.inputMode === "url" ? "url" : "text"}
                          inputMode={preset.inputMode}
                          spellCheck={false}
                          value={displayInput}
                          onChange={(e) => changeLinkInput(index, e.target.value)}
                          required
                          placeholder={preset.placeholder}
                        />
                        {link.url && <span className="url-preview">Link: {link.url}</span>}
                      </label>
                      <label className="checkbox-label">
                        <input
                          type="checkbox"
                          checked={link.active !== false}
                          onChange={(e) => changeLink(index, "active", e.target.checked)}
                        />
                        <span>Show this link to customers</span>
                      </label>
                    </div>
                  </div>
                );
              })
            )}
          </section>

          {editing && (
            <section className="card">
              <div className="panel-head">
                <div>
                  <h2>4. QR code &amp; NFC configuration</h2>
                  <p>Each shop receives its own QR destination and NFC destination.</p>
                </div>
              </div>
              <div className="handover-grid">
                <div className="qr-preview-box">
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 6, fontWeight: 700, fontSize: 13 }}>
                    <QrCode size={16} aria-hidden="true" />
                    <span>Shop QR code</span>
                  </div>
                  {qrDataUrl ? (
                    <img className="shop-qr-image" src={qrDataUrl} alt={`QR code for ${form.name}`} />
                  ) : (
                    <div className="empty-inline">Generating QR code…</div>
                  )}
                  <button
                    type="button"
                    className="btn secondary small full"
                    disabled={!qrDataUrl}
                    onClick={downloadQr}
                  >
                    <Download size={15} aria-hidden="true" />
                    <span>Download QR PNG</span>
                  </button>
                </div>

                <div className="handover-details">
                  <div className="identify-info">
                    <div>
                      <small>SHOP ID FOR OWNER</small>
                      <strong>{form.shopCode}</strong>
                    </div>
                    <button
                      type="button"
                      className="btn secondary small"
                      onClick={() => copyText(form.shopCode, "shopCode")}
                    >
                      <Copy size={14} aria-hidden="true" />
                      <span>{copied === "shopCode" ? "Copied" : "Copy"}</span>
                    </button>
                  </div>

                  <div className="identify-info">
                    <div>
                      <small>SHOP QR URL</small>
                      <span>{qrUrl}</span>
                    </div>
                    <button type="button" className="btn secondary small" onClick={() => copyText(qrUrl, "qrUrl")}>
                      <Copy size={14} aria-hidden="true" />
                      <span>{copied === "qrUrl" ? "Copied" : "Copy"}</span>
                    </button>
                  </div>

                  <div className="identify-info">
                    <div>
                      <small>NFC TAG URL</small>
                      <span>{nfcUrl}</span>
                    </div>
                    <button type="button" className="btn secondary small" onClick={() => copyText(nfcUrl, "nfcUrl")}>
                      <Copy size={14} aria-hidden="true" />
                      <span>{copied === "nfcUrl" ? "Copied" : "Copy"}</span>
                    </button>
                  </div>

                  <div className="nfc-instructions">
                    <Smartphone size={16} aria-hidden="true" />
                    <div>
                      <b>Program NFC tag:</b> Copy the NFC URL into an NFC-writing app on your phone and test with a tap.
                    </div>
                  </div>

                  <a className="text-link" href={qrUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink size={14} aria-hidden="true" />
                    <span>Test shop QR destination</span>
                  </a>
                </div>
              </div>
            </section>
          )}
        </div>

        <aside className="form-side">
          <section className="card sticky-panel">
            <h3>3. Shop ID &amp; activation</h3>
            <p className="muted" style={{ margin: 0 }}>
              {editing
                ? "Update this 4-digit ID or generate a fresh one without changing QR or NFC links."
                : "Assign a unique 4-digit ID or leave blank to auto-generate."}
            </p>

            <div className="field-group">
              <label htmlFor="shop-code-input">4-digit shop ID</label>
              <input
                id="shop-code-input"
                name="shopCode"
                type="text"
                className="shop-code-field"
                inputMode="numeric"
                pattern="\d{4}"
                required={editing}
                autoComplete="off"
                spellCheck={false}
                maxLength={4}
                aria-describedby={editing ? "shop-code-immutable-links-hint" : undefined}
                value={form.shopCode || ""}
                onChange={(e) => change("shopCode", e.target.value.replace(/\D/g, "").slice(0, 4))}
                placeholder="1024"
              />
              {editing && (
                <small id="shop-code-immutable-links-hint" className="muted">
                  QR and NFC links stay unchanged when you edit this 4-digit ID.
                </small>
              )}
            </div>

            <button
              type="button"
              className="btn secondary small full"
              onClick={generateCode}
              disabled={generatingCode}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>{generatingCode ? "Generating…" : "Generate unique ID"}</span>
            </button>

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={form.active !== false}
                onChange={(e) => change("active", e.target.checked)}
              />
              <span>Shop is active</span>
            </label>

            {editing && (
              <div className="scan-summary-box">
                <div className="scan-summary-row">
                  <span className="muted">Total scans</span>
                  <strong className="mono">{Number(form.scans || 0).toLocaleString()}</strong>
                </div>
                <div className="scan-summary-row">
                  <span className="muted">Last scanned</span>
                  <span>
                    {lastScanInfo ? (
                      <time dateTime={lastScanInfo.iso}>{lastScanInfo.label}</time>
                    ) : (
                      "Never"
                    )}
                  </span>
                </div>
                <button
                  type="button"
                  className="btn secondary small full"
                  disabled={saving || resettingScans}
                  onClick={() => {
                    setResetError("");
                    setConfirmResetScans(true);
                  }}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                  <span>Reset scan count</span>
                </button>
              </div>
            )}

            {error && (
              <div className="error-box" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div className="success-note" role="status">
                {notice}
              </div>
            )}

            <button
              type="submit"
              className="btn primary full"
              disabled={saving || resettingScans}
            >
              <Save size={16} aria-hidden="true" />
              <span>{saving ? "Saving…" : editing ? "Save shop changes" : "Create shop"}</span>
            </button>

            <Link to="/admin/businesses" className="btn text-button full">
              Back to shops
            </Link>

            {editing && (
              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 14 }}>
                <button
                  type="button"
                  className="btn danger full"
                  onClick={() => setConfirmDelete(true)}
                >
                  <Trash2 size={15} aria-hidden="true" />
                  <span>Delete business</span>
                </button>
              </div>
            )}
          </section>
        </aside>
      </form>

      <ConfirmDialog
        open={confirmResetScans}
        title="Reset shop scan count?"
        message={`This will reset scans for ${form.name || "this shop"} to 0 and clear its last scanned timestamp and scan logs.`}
        confirmLabel="Reset scan count"
        retryLabel="Retry reset"
        busy={resettingScans}
        error={resetError}
        onConfirm={resetScans}
        onCancel={() => {
          if (!resettingScans) {
            setResetError("");
            setConfirmResetScans(false);
          }
        }}
      />

      <ConfirmDialog
        open={confirmDelete}
        title={`Delete ${form.name || "business"}?`}
        message="This permanently deletes this business, its links, and all scan history. Printed QR codes and NFC tags for this shop will stop working."
        confirmLabel="Delete business"
        busy={deleting}
        onConfirm={deleteBusiness}
        onCancel={() => !deleting && setConfirmDelete(false)}
      />
    </>
  );
}
