import { lazy, Suspense } from "react";
import { Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider, useAuth } from "./context/AuthContext";
import Identify from "./pages/Identify";
import PublicBusiness from "./pages/PublicBusiness";

const Login = lazy(() => import("./pages/Login"));
const Layout = lazy(() => import("./components/Layout"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Businesses = lazy(() => import("./pages/Businesses"));
const BusinessForm = lazy(() => import("./pages/BusinessForm"));

function RouteFallback({ label = "Loading…" }) {
  return (
    <main className="luxe-shell luxe-centered">
      <div className="luxe-container" style={{ maxInlineSize: 400 }}>
        <div className="luxe-card luxe-identify-card" role="status" aria-live="polite">
          <p className="muted" style={{ margin: 0 }}>
            {label}
          </p>
        </div>
      </div>
    </main>
  );
}

function Protected({ children }) {
  const { token, verifying, verified } = useAuth();
  if (verifying) {
    return <RouteFallback label="Verifying administrator session…" />;
  }
  return token && verified ? (
    <Suspense fallback={<RouteFallback />}>
      <Layout>{children}</Layout>
    </Suspense>
  ) : (
    <Navigate to="/admin/login" replace />
  );
}

function AppRoutes() {
  return (
    <Suspense fallback={<RouteFallback />}>
      <Routes>
        <Route path="/" element={<Navigate to="/identify" replace />} />
        <Route path="/identify" element={<Identify />} />
        <Route path="/nfc/:businessId" element={<PublicBusiness method="nfc" />} />
        <Route path="/qr/:businessId" element={<PublicBusiness method="qr" />} />
        <Route path="/business/:businessId" element={<PublicBusiness method="direct" />} />
        <Route path="/admin/login" element={<Login />} />
        <Route path="/admin" element={<Protected><Dashboard /></Protected>} />
        <Route path="/admin/businesses" element={<Protected><Businesses /></Protected>} />
        <Route path="/admin/businesses/new" element={<Protected><BusinessForm /></Protected>} />
        <Route path="/admin/businesses/:id" element={<Protected><BusinessForm /></Protected>} />
        <Route path="*" element={<Navigate to="/identify" replace />} />
      </Routes>
    </Suspense>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <AppRoutes />
    </AuthProvider>
  );
}
