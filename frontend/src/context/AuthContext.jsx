import { createContext, useContext, useEffect, useRef, useState } from "react";
import api from "../api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => localStorage.getItem("smartqr_token"));
  const [verifying, setVerifying] = useState(() => Boolean(localStorage.getItem("smartqr_token")));
  const [verified, setVerified] = useState(false);
  const authEpochRef = useRef(0);
  const verifyAbortRef = useRef(null);

  useEffect(() => {
    const onStorage = (e) => {
      if (e.key === "smartqr_token") {
        authEpochRef.current += 1;
        verifyAbortRef.current?.abort();
        const next = e.newValue;
        setToken(next);
        setVerified(false);
        setVerifying(Boolean(next));
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  useEffect(() => {
    const stored = localStorage.getItem("smartqr_token");
    if (!stored) {
      setVerifying(false);
      setVerified(false);
      return;
    }
    const epoch = authEpochRef.current;
    const controller = new AbortController();
    verifyAbortRef.current = controller;

    api
      .get("/auth/me", { signal: controller.signal })
      .then(() => {
        if (authEpochRef.current !== epoch) return;
        setToken(stored);
        setVerified(true);
      })
      .catch((err) => {
        if (authEpochRef.current !== epoch || controller.signal.aborted) return;
        const status = err.response?.status;
        if (status === 401 || status === 403) {
          localStorage.removeItem("smartqr_token");
          setToken(null);
        }
        setVerified(false);
      })
      .finally(() => {
        if (authEpochRef.current === epoch && !controller.signal.aborted) {
          setVerifying(false);
        }
      });
    return () => controller.abort();
  }, [token]);

  async function login(email, password) {
    authEpochRef.current += 1;
    verifyAbortRef.current?.abort();
    const { data } = await api.post("/auth/login", { email, password });
    if (typeof data?.token !== "string" || !data.token.trim()) {
      throw new Error("Invalid authentication response");
    }
    localStorage.setItem("smartqr_token", data.token);
    setToken(data.token);
    setVerifying(false);
    setVerified(true);
  }

  function logout() {
    authEpochRef.current += 1;
    verifyAbortRef.current?.abort();
    const current = localStorage.getItem("smartqr_token");
    if (current) {
      api.post("/auth/logout").catch(() => {});
    }
    localStorage.removeItem("smartqr_token");
    setToken(null);
    setVerifying(false);
    setVerified(false);
  }

  return <AuthContext.Provider value={{ token, verifying, verified, login, logout }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
