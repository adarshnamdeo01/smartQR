import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Store, Activity, ScanLine, Plus, ArrowUpRight, Copy, Check, CheckCircle2, PauseCircle, AlertCircle, RotateCcw } from "lucide-react";
import QRCode from "qrcode";
import api, { PUBLIC_BASE } from "../api";
import ShopAvatar from "../components/ShopAvatar";
import ConfirmDialog from "../components/ConfirmDialog";
import { formatScanDateTime } from "../utils/formatDateTime";

export default function Dashboard() {
  const [stats, setStats] = useState({ businesses: 0, active: 0, scans: 0, lastScannedAt: null });
  const [recent, setRecent] = useState([]);
  const [loadingMetrics, setLoadingMetrics] = useState(true);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copyError, setCopyError] = useState("");
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [resettingAll, setResettingAll] = useState(false);
  const [resetError, setResetError] = useState("");
  const [universalQr, setUniversalQr] = useState("");
  const resetStartedRef = useRef(false);

  const universal = `${PUBLIC_BASE}/identify`;

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.get("/businesses/stats/overview"), api.get("/businesses", { params: { limit: 5 } })])
      .then(([statsRes, listRes]) => {
        if (cancelled || resetStartedRef.current) return;
        setStats(statsRes.data);
        setRecent(listRes.data.slice(0, 5));
      })
      .catch((err) => {
        if (!cancelled && !resetStartedRef.current) {
          setError(err.response?.data?.message || "Could not load dashboard metrics.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMetrics(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(universal, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 240,
      color: { dark: "#0f172a", light: "#ffffff" }
    })
      .then((url) => {
        if (!cancelled) setUniversalQr(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [universal]);

  async function copy() {
    setCopyError("");
    try {
      await navigator.clipboard.writeText(universal);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopyError("Clipboard access failed. Please copy the universal URL manually.");
    }
  }

  async function handleResetAllScans() {
    resetStartedRef.current = true;
    setResettingAll(true);
    setResetError("");
    setNotice("");
    try {
      await api.post("/businesses/reset-scans");
      setStats((prev) => ({ ...prev, scans: 0, lastScannedAt: null }));
      setRecent((prev) => prev.map((b) => ({ ...b, scans: 0, lastScannedAt: null })));
      setNotice("All scan counts and history have been reset.");
      setConfirmResetAll(false);
    } catch (err) {
      setResetError(err.response?.data?.message || "Could not reset scan counts.");
    } finally {
      setResettingAll(false);
    }
  }

  const lastOverviewScan = formatScanDateTime(stats.lastScannedAt);

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Network overview</h1>
          <p>Monitor your registered businesses, active links, and scan activity.</p>
        </div>
        <div className="heading-actions">
          <button
            type="button"
            className="btn secondary"
            disabled={loadingMetrics || resettingAll}
            onClick={() => {
              setResetError("");
              setConfirmResetAll(true);
            }}
          >
            <RotateCcw size={16} aria-hidden="true" />
            <span>Reset all scans</span>
          </button>
          <Link className="btn primary" to="/admin/businesses/new">
            <Plus size={17} aria-hidden="true" />
            <span>Add business</span>
          </Link>
        </div>
      </div>

      {notice && (
        <div className="success-note" role="status" style={{ marginBottom: 16 }}>
          {notice}
        </div>
      )}

      {error && (
        <div className="error-box" role="alert" style={{ marginBottom: 16 }}>
          <AlertCircle size={16} aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      <div className="stats-grid">
        <Stat icon={<Store size={18} aria-hidden="true" />} label="Total businesses" value={stats.businesses} />
        <Stat icon={<Activity size={18} aria-hidden="true" />} label="Active shops" value={stats.active} />
        <Stat
          icon={<ScanLine size={18} aria-hidden="true" />}
          label="Total scans"
          value={stats.scans}
          sub={
            lastOverviewScan ? (
              <>
                Last: <time dateTime={lastOverviewScan.iso}>{lastOverviewScan.label}</time>
              </>
            ) : (
              "No scans recorded yet"
            )
          }
        />
      </div>

      <div className="content-grid">
        <section className="card">
          <div className="panel-head">
            <div>
              <h2>Recent businesses</h2>
              <p>Latest onboarded shops in your directory</p>
            </div>
            <Link to="/admin/businesses" className="text-link">
              <span>View all</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
          </div>

          {recent.length ? (
            recent.map((b) => {
              const lastScan = formatScanDateTime(b.lastScannedAt);
              return (
                <Link className="business-row" to={`/admin/businesses/${b.businessId}`} key={b.businessId}>
                  <ShopAvatar name={b.name} logoUrl={b.logoUrl} />
                  <div className="row-main">
                    <b>{b.name}</b>
                    <small>
                      <span className="mono">{b.shopCode}</span> · {b.scans || 0} scans
                      {lastScan ? (
                        <>
                          {" · Last: "}
                          <time dateTime={lastScan.iso}>{lastScan.label}</time>
                        </>
                      ) : (
                        ""
                      )}
                    </small>
                  </div>
                  <span className={`status ${b.active ? "active" : "inactive"}`}>
                    {b.active ? <CheckCircle2 size={13} aria-hidden="true" /> : <PauseCircle size={13} aria-hidden="true" />}
                    <span>{b.active ? "Active" : "Inactive"}</span>
                  </span>
                  <ArrowUpRight size={16} className="muted" aria-hidden="true" />
                </Link>
              );
            })
          ) : (
            <div className="empty-state">No businesses yet. Add your first customer to get started.</div>
          )}
        </section>

        <section className="card qr-rail">
          <div className="panel-head" style={{ marginBottom: 0 }}>
            <div>
              <h2>Universal QR card</h2>
              <p>Print once for all shops; customers enter a 4-digit ID.</p>
            </div>
          </div>

          {universalQr && (
            <div className="qr-rail-box">
              <img src={universalQr} alt="Universal SmartQR code for /identify" />
            </div>
          )}

          <div className="url-box">{universal}</div>

          {copyError && (
            <div className="error-box" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{copyError}</span>
            </div>
          )}

          <button type="button" className="btn secondary full" onClick={copy}>
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            <span>{copied ? "Copied to clipboard" : "Copy universal URL"}</span>
          </button>
        </section>
      </div>

      <ConfirmDialog
        open={confirmResetAll}
        title="Reset all scan counts?"
        message="This will reset every business's scan count to 0 and clear all recorded scan timestamps and history."
        confirmLabel="Reset all scans"
        retryLabel="Retry reset"
        busy={resettingAll}
        error={resetError}
        onConfirm={handleResetAllScans}
        onCancel={() => {
          if (!resettingAll) {
            setResetError("");
            setConfirmResetAll(false);
          }
        }}
      />
    </>
  );
}

function Stat({ icon, label, value, sub = "All time" }) {
  return (
    <div className="stat-card">
      <div className="stat-head">
        <span>{label}</span>
        <div className="stat-icon">{icon}</div>
      </div>
      <strong>{Number(value).toLocaleString()}</strong>
      <small>{sub}</small>
    </div>
  );
}
