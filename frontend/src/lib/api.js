
import axios from "axios";

const hostname =
  typeof window !== "undefined"
    ? window.location.hostname.toLowerCase()
    : "";

const isLocal =
  hostname === "localhost" ||
  hostname === "127.0.0.1";

const isQA =
  hostname.includes("qa") ||
  hostname.includes("testing");

const BACKEND_URL = isLocal
  ? "http://127.0.0.1:8010"
  : isQA
    ? "https://cueops-testing-production.up.railway.app"
    : process.env.REACT_APP_BACKEND_URL || "https://cueops.up.railway.app";

export const API = `${BACKEND_URL}/api`;
export { BACKEND_URL };

const DEVICE_ID_KEY = "cueops_device_id";

export const getDeviceId = () => {
  let id = localStorage.getItem(DEVICE_ID_KEY);
  if (!id) {
    id = typeof crypto !== "undefined" && crypto.randomUUID
      ? crypto.randomUUID()
      : `dev-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    localStorage.setItem(DEVICE_ID_KEY, id);
  }
  return id;
};

export const getDeviceName = () => {
  const ua = navigator.userAgent || "";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "Device";
  return `${os} · ${browser}`;
};

const api = axios.create({ baseURL: API });

// Support both persistent and session-only login.
export const getStoredToken = () =>
  localStorage.getItem("snk_token") ||
  sessionStorage.getItem("snk_token");

// Share identical GET requests while they are in flight. This prevents two
// mounted components from issuing duplicate reads for the same resource.
// Completed responses are not cached: callers always get fresh data next time.
const inFlightGetRequests = new Map();
const axiosGet = api.get.bind(api);
api.get = (url, config = {}) => {
  // Requests with cancellation are intentionally left untouched because they
  // have caller-specific cancellation lifecycles.
  if (config.signal || config.cancelToken) return axiosGet(url, config);

  let paramsKey = "";
  try {
    paramsKey = JSON.stringify(config.params || {});
  } catch {
    return axiosGet(url, config);
  }

  const token = getStoredToken() || "";
  const key = `${String(url)}|${paramsKey}|${token}`;
  const existing = inFlightGetRequests.get(key);
  if (existing) return existing;

  const request = axiosGet(url, config).finally(() => {
    if (inFlightGetRequests.get(key) === request) {
      inFlightGetRequests.delete(key);
    }
  });
  inFlightGetRequests.set(key, request);
  return request;
};

export const clearStoredToken = () => {
  localStorage.removeItem("snk_token");
  sessionStorage.removeItem("snk_token");
};

export const storeToken = (token, remember = true) => {
  clearStoredToken();

  if (remember) {
    localStorage.setItem("snk_token", token);
  } else {
    sessionStorage.setItem("snk_token", token);
  }
};

api.interceptors.request.use((cfg) => {
  const token = getStoredToken();

  if (token) {
    cfg.headers = cfg.headers || {};
    cfg.headers.Authorization = `Bearer ${token}`;
  }

  return cfg;
});

export default api;

export function formatApiErrorDetail(detail) {
  if (detail == null) {
    return "Something went wrong. Please try again.";
  }

  if (typeof detail === "string") return detail;

  if (Array.isArray(detail)) {
    return detail
      .map((e) =>
        e && typeof e.msg === "string" ? e.msg : JSON.stringify(e)
      )
      .filter(Boolean)
      .join(" ");
  }

  if (typeof detail.msg === "string") return detail.msg;

  return String(detail);
}

// Display currency with exact paise.
export const inr = (n) =>
  `₹${Number(n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export const inrRounded = (n) =>
  `₹${Number(n || 0).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
