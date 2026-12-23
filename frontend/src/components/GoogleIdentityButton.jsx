import { useEffect, useRef, useState } from "react";
import api from "@/lib/api";

export default function GoogleIdentityButton({ onCredential, disabled = false, text = "signin_with" }) {
  const buttonRef = useRef(null);
  const callbackRef = useRef(onCredential);
  const [clientId, setClientId] = useState("");
  const [configLoaded, setConfigLoaded] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => { callbackRef.current = onCredential; }, [onCredential]);

  useEffect(() => {
    let cancelled = false;
    api.get("/auth/google-config")
      .then(({ data }) => {
        if (!cancelled) {
          if (data?.enabled && data?.client_id) setClientId(data.client_id);
          setConfigLoaded(true);
        }
      })
      .catch(() => { if (!cancelled) { setError("Could not check Google sign-in configuration."); setConfigLoaded(true); } });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    if (!clientId) return undefined;
    let cancelled = false;
    const render = () => {
      if (cancelled || !window.google?.accounts?.id || !buttonRef.current) return;
      window.google.accounts.id.initialize({
        client_id: clientId,
        callback: (response) => {
          if (response?.credential) callbackRef.current?.(response.credential);
        },
      });
      buttonRef.current.innerHTML = "";
      window.google.accounts.id.renderButton(buttonRef.current, {
        theme: "outline", size: "large", width: 380, text, shape: "rectangular",
      });
      setReady(true);
    };
    if (window.google?.accounts?.id) {
      render();
    } else {
      let script = document.querySelector('script[src="https://accounts.google.com/gsi/client"]');
      if (!script) {
        script = document.createElement("script");
        script.src = "https://accounts.google.com/gsi/client";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
      script.addEventListener("load", render, { once: true });
      script.addEventListener("error", () => setError("Could not load Google sign-in."), { once: true });
    }
    return () => { cancelled = true; };
  }, [clientId, text]);

  if (!clientId) {
    if (!configLoaded) return null;
    return <p className="text-xs text-theme-secondary text-center">{error || "Google sign-in will be available after the Google Client ID is configured."}</p>;
  }
  return <div className={`w-full flex justify-center ${disabled || !ready ? "opacity-60 pointer-events-none" : ""}`} ref={buttonRef} aria-label="Continue with Google" />;
}
