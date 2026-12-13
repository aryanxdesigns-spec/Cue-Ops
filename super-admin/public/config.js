const hostname = window.location.hostname.toLowerCase();

const isLocal =
  hostname === "localhost" ||
  hostname === "127.0.0.1";

const isQA =
  hostname.includes("qa") ||
  hostname.includes("testing");

window.CUEOPS_API_BASE = isLocal
  ? "http://127.0.0.1:8010"
  : isQA
    ? "https://cueops-testing-production.up.railway.app"
    : "https://cueops.up.railway.app";

    