
const isLocal =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1";

window.CUEOPS_API_BASE = isLocal
  ? "http://127.0.0.1:8000"
  : "https://cueops.up.railway.app";
