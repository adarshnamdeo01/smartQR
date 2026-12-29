import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowRight, AlertCircle, ShieldCheck } from "lucide-react";
import api, { API_URL, isValidBusinessId } from "../api";

export default function Identify() {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const inputRef = useRef(null);
  const navigate = useNavigate();

  // Pre-wake sleeping Render/hosted API immediately while customer types the 4-digit PIN.
  useEffect(() => {
    const controller = new AbortController();
    fetch(`${API_URL}/health`, {
      mode: "cors",
      cache: "no-store",
      signal: controller.signal
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  async function findShop(event) {
    event.preventDefault();
    if (code.length !== 4) {
      setError("Please enter the 4-digit shop ID.");
      inputRef.current?.focus();
      return;
    }
    setError("");
    setLoading(true);
    try {
      const { data } = await api.post("/public/verify-code", { code });
      if (!isValidBusinessId(data?.businessId)) {
        throw new Error("Invalid shop response");
      }
      try {
        sessionStorage.setItem(`smartqr_shop_${data.businessId}`, JSON.stringify(data));
      } catch {
        // Ignore storage quota or private browsing errors
      }
      navigate(`/business/${encodeURIComponent(data.businessId)}`, { state: { business: data } });
    } catch (err) {
      const msg = !err.response
        ? "Unable to connect right now. Please check your internet connection and try again."
        : err.response?.data?.message || "Shop not found. Check the 4-digit ID and try again.";
      setError(msg);
      inputRef.current?.focus();
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="luxe-shell luxe-centered">
      <div className="luxe-container" style={{ maxInlineSize: 400 }}>
        <section className="luxe-card luxe-identify-card">
          <span className="luxe-kicker">Business Directory</span>
          <h1 className="luxe-serif-title">Enter your shop code</h1>
          <p className="luxe-desc" style={{ marginBottom: 22 }}>
            Type the 4-digit ID printed on the shop card to open its official links and review page.
          </p>

          <form onSubmit={findShop} className="form-stack" noValidate>
            <div className="field-group">
              <label htmlFor="shop-code" style={{ textAlign: "center" }}>
                4-digit shop ID
              </label>
              <input
                ref={inputRef}
                id="shop-code"
                name="code"
                type="text"
                className="luxe-pin-input"
                inputMode="numeric"
                pattern="\d{4}"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                enterKeyHint="go"
                maxLength={4}
                value={code}
                aria-invalid={error ? "true" : "false"}
                aria-describedby={error ? "shop-code-error" : undefined}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, "").slice(0, 4));
                  if (error) setError("");
                }}
                placeholder="0000"
                required
              />
            </div>

            {error && (
              <div id="shop-code-error" className="error-box" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" className="luxe-btn-dark" style={{ width: "100%", minBlockSize: 50 }} disabled={loading}>
              <span>{loading ? "Opening shop…" : "Open shop page"}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>

          <div
            style={{
              marginTop: 20,
              paddingTop: 16,
              borderTop: "1px solid var(--luxe-border)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              fontSize: 12,
              color: "var(--luxe-muted)"
            }}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            <span>No app or customer sign-in required</span>
          </div>
        </section>

        <footer className="luxe-footer">Curated via Growwvia</footer>
      </div>
    </main>
  );
}
