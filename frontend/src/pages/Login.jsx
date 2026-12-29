import { useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { LockKeyhole, ArrowRight, Eye, EyeOff, AlertCircle } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import BrandMark from "../components/BrandMark";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { token, verifying, verified, login } = useAuth();
  const navigate = useNavigate();

  if (!verifying && verified && token) {
    return <Navigate to="/admin" replace />;
  }

  async function submit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      await login(email, password);
      navigate("/admin");
    } catch (err) {
      setError(
        !err.response
          ? "Cannot reach the API server. Make sure the backend is running."
          : err.response?.data?.message || "Invalid email or password."
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="bento-shell">
      <div className="bento-stack">
        <div className="bento-topbar">
          <div className="brand">
            <BrandMark size={22} />
            <b>SmartQR</b>
          </div>
          <span className="bento-pill">Admin</span>
        </div>

        <section className="bento-card bento-hero">
          <div className="bento-hero-badge" aria-hidden="true">
            <LockKeyhole size={24} />
          </div>
          <h1>Welcome back</h1>
          <p>Sign in to manage businesses, QR codes, and NFC links.</p>

          <form onSubmit={submit} className="form-stack">
            <div className="field-group">
              <label htmlFor="admin-email">Email address</label>
              <input
                id="admin-email"
                name="email"
                type="email"
                autoComplete="username"
                spellCheck={false}
                enterKeyHint="next"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@example.com"
                required
              />
            </div>

            <div className="field-group">
              <label htmlFor="admin-password">Password</label>
              <div className="password-wrap">
                <input
                  id="admin-password"
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  enterKeyHint="done"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter admin password"
                  required
                />
                <button
                  type="button"
                  className="password-toggle"
                  aria-pressed={showPassword}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  onClick={() => setShowPassword((prev) => !prev)}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="error-box" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" className="btn primary full" disabled={loading || verifying}>
              <span>{loading ? "Signing in..." : "Sign in"}</span>
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>
        </section>

        <div className="bento-footer"> Protected administrator workspace </div>
      </div>
    </main>
  );
}
