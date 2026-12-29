import { NavLink, useNavigate } from "react-router-dom";
import { LayoutDashboard, Store, LogOut, ExternalLink } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { PUBLIC_BASE } from "../api";
import BrandMark from "./BrandMark";

export default function Layout({ children }) {
  const { logout } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Navigation">
        <div className="brand">
          <BrandMark size={24} />
          <div>
            <b>SmartQR</b>
            <small>Business platform</small>
          </div>
        </div>

        <div className="side-label">Workspace</div>
        <nav className="nav-list" aria-label="Primary">
          <NavLink to="/admin" end className="nav-link" title="Overview">
            <LayoutDashboard size={18} aria-hidden="true" />
            <span>Overview</span>
          </NavLink>
          <NavLink to="/admin/businesses" className="nav-link" title="Businesses">
            <Store size={18} aria-hidden="true" />
            <span>Businesses</span>
          </NavLink>
        </nav>

        <div className="side-bottom">
          <a
            className="nav-link"
            href={`${PUBLIC_BASE}/identify`}
            target="_blank"
            rel="noopener noreferrer"
            title="Universal QR page"
          >
            <ExternalLink size={18} aria-hidden="true" />
            <span>QR Page</span>
          </a>
          <button
            type="button"
            className="nav-link"
            title="Sign out"
            onClick={() => {
              logout();
              navigate("/admin/login");
            }}
          >
            <LogOut size={18} aria-hidden="true" />
            <span>Sign out</span>
          </button>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <span className="mobile-brand">
              <BrandMark size={20} />
            </span>
            <span className="topbar-title">Admin Workspace</span>
          </div>
          <span className="admin-chip">
            <span className="online-dot" aria-hidden="true" />
            <span>Admin</span>
          </span>
        </header>
        <div className="page-content">{children}</div>
      </main>
    </div>
  );
}
