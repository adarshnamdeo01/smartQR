import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Search, Plus, ArrowUpRight, Store, CheckCircle2, PauseCircle, AlertCircle, RotateCcw } from "lucide-react";
import api from "../api";
import ShopAvatar from "../components/ShopAvatar";
import ConfirmDialog from "../components/ConfirmDialog";
import { formatScanDateTime } from "../utils/formatDateTime";

export default function Businesses() {
  const [rows, setRows] = useState([]);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [resetTarget, setResetTarget] = useState(null);
  const [confirmResetAll, setConfirmResetAll] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await api.get("/businesses", { params: { q }, signal: controller.signal });
        setRows(data);
      } catch (err) {
        if (err.name !== "CanceledError" && err.code !== "ERR_CANCELED") {
          setError(err.response?.data?.message || "Could not load businesses.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [q]);

  const filtered = useMemo(() => {
    if (tab === "active") return rows.filter((b) => b.active);
    if (tab === "inactive") return rows.filter((b) => !b.active);
    return rows;
  }, [rows, tab]);

  async function confirmSingleReset() {
    if (!resetTarget) return;
    setResetting(true);
    setError("");
    setNotice("");
    try {
      await api.post(`/businesses/${resetTarget.businessId}/reset-scans`);
      setRows((prev) =>
        prev.map((row) =>
          row.businessId === resetTarget.businessId
            ? { ...row, scans: 0, lastScannedAt: null }
            : row
        )
      );
      setNotice(`Scan count reset for ${resetTarget.name}.`);
      setResetTarget(null);
    } catch (err) {
      setError(err.response?.data?.message || "Could not reset scan count.");
    } finally {
      setResetting(false);
    }
  }

  async function confirmGlobalReset() {
    setResetting(true);
    setError("");
    setNotice("");
    try {
      await api.post("/businesses/reset-scans");
      setRows((prev) => prev.map((row) => ({ ...row, scans: 0, lastScannedAt: null })));
      setNotice("All business scan counts and history have been reset.");
      setConfirmResetAll(false);
    } catch (err) {
      setError(err.response?.data?.message || "Could not reset scan counts.");
    } finally {
      setResetting(false);
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Businesses</h1>
          <p>Register shops, manage business links, QR codes, and NFC setup.</p>
        </div>
        <div className="heading-actions">
          <button
            type="button"
            className="btn secondary"
            disabled={resetting}
            onClick={() => setConfirmResetAll(true)}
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

      <section className="card">
        <div className="toolbar">
          <div className="tab-bar" role="tablist" aria-label="Filter businesses by status" style={{ marginBottom: 0 }}>
            {[
              ["all", "All"],
              ["active", "Active"],
              ["inactive", "Inactive"]
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                className="tab-btn"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <search>
            <div className="searchbox">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                name="q"
                aria-label="Search business name or 4-digit code"
                autoComplete="off"
                spellCheck={false}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search name or 4-digit ID..."
              />
            </div>
          </search>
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

        {loading ? (
          <div className="empty-state" role="status" aria-live="polite">
            Loading businesses…
          </div>
        ) : filtered.length ? (
          <div tabIndex={0} role="region" aria-labelledby="businesses-table-caption" className="table-wrapper">
            <table>
              <caption id="businesses-table-caption" className="visually-hidden">
                Registered businesses directory
              </caption>
              <thead>
                <tr>
                  <th scope="col">Business</th>
                  <th scope="col">Shop ID</th>
                  <th scope="col" className="num">
                    Active links
                  </th>
                  <th scope="col" className="num">
                    Scans
                  </th>
                  <th scope="col">Last scanned</th>
                  <th scope="col">Status</th>
                  <th scope="col">
                    <span className="visually-hidden">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((b) => {
                  const lastScan = formatScanDateTime(b.lastScannedAt);
                  return (
                    <tr key={b.businessId}>
                      <th scope="row">
                        <div className="table-business">
                          <ShopAvatar name={b.name} logoUrl={b.logoUrl} />
                          <div>
                            <b>{b.name}</b>
                            <small>{b.address || "No address added"}</small>
                          </div>
                        </div>
                      </th>
                      <td data-label="Shop ID">
                        <code className="code-badge">{b.shopCode}</code>
                      </td>
                      <td data-label="Active links" className="num mono">
                        {b.links?.filter((x) => x.active).length || 0}
                      </td>
                      <td data-label="Scans" className="num mono">
                        {b.scans || 0}
                      </td>
                      <td data-label="Last scanned">
                        {lastScan ? (
                          <time dateTime={lastScan.iso}>{lastScan.label}</time>
                        ) : (
                          <span className="muted">Never</span>
                        )}
                      </td>
                      <td data-label="Status">
                        <span className={`status ${b.active ? "active" : "inactive"}`}>
                          {b.active ? (
                            <CheckCircle2 size={13} aria-hidden="true" />
                          ) : (
                            <PauseCircle size={13} aria-hidden="true" />
                          )}
                          <span>{b.active ? "Active" : "Inactive"}</span>
                        </span>
                      </td>
                      <td data-label="Actions">
                        <div className="table-actions">
                          <button
                            type="button"
                            className="icon-btn"
                            aria-label={`Reset scan count for ${b.name}`}
                            disabled={resetting}
                            onClick={() => setResetTarget(b)}
                          >
                            <RotateCcw size={16} aria-hidden="true" />
                          </button>
                          <Link
                            className="icon-link"
                            to={`/admin/businesses/${b.businessId}`}
                            aria-label={`Configure ${b.name}`}
                          >
                            <ArrowUpRight size={17} aria-hidden="true" />
                          </Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="empty-state">
            <Store size={26} aria-hidden="true" />
            <b>No businesses found</b>
            <span>Try clearing the search or add a new shop.</span>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(resetTarget)}
        title={`Reset scans for ${resetTarget?.name || "this shop"}?`}
        message="This will set the shop's scan count to 0 and clear its last scanned timestamp and scan logs."
        confirmLabel="Reset scans"
        busy={resetting}
        onConfirm={confirmSingleReset}
        onCancel={() => !resetting && setResetTarget(null)}
      />

      <ConfirmDialog
        open={confirmResetAll}
        title="Reset all scan counts?"
        message="This will set every shop's scan count to 0 and clear all recorded scan timestamps and history."
        confirmLabel="Reset all scans"
        busy={resetting}
        onConfirm={confirmGlobalReset}
        onCancel={() => !resetting && setConfirmResetAll(false)}
      />
    </>
  );
}
