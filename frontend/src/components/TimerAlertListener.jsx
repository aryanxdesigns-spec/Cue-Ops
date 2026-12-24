import { useEffect, useRef, useState } from "react";
import api, { BACKEND_URL, getStoredToken } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const SOUND_KEY = "cueops_timer_alert_sound";
const RECONNECT_DELAY = 2000;
const SEEN_ALERTS_PREFIX = "cueops_seen_timer_alerts:";

function getStoredSeenAlerts(userId) {
  try {
    const value = JSON.parse(localStorage.getItem(`${SEEN_ALERTS_PREFIX}${userId}`) || "[]");
    return new Set(Array.isArray(value) ? value : []);
  } catch {
    return new Set();
  }
}

function persistSeenAlert(userId, alertId) {
  try {
    const key = `${SEEN_ALERTS_PREFIX}${userId}`;
    const current = getStoredSeenAlerts(userId);
    current.add(alertId);
    // Keep storage bounded while retaining enough recent IDs to survive refreshes.
    localStorage.setItem(key, JSON.stringify([...current].slice(-300)));
  } catch (error) {
    console.error("Could not persist seen timer alert:", error);
  }
}

function playAlertSound() {
  if (localStorage.getItem(SOUND_KEY) === "false") return;

  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;

    const audio = new AudioContext();
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = "sine";
    oscillator.frequency.setValueAtTime(880, audio.currentTime);
    oscillator.frequency.setValueAtTime(660, audio.currentTime + 0.2);
    gain.gain.setValueAtTime(0.2, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.7);
    oscillator.connect(gain);
    gain.connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + 0.7);
    oscillator.onended = () => audio.close();
  } catch (error) {
    console.error("Timer alert sound failed:", error);
  }
}

function showBrowserNotification(title, body, tag) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    const notification = new Notification(title, { body, tag, requireInteraction: true });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch (error) {
    console.error("Browser notification failed:", error);
  }
}

function getWebSocketUrl() {
  const url = new URL(BACKEND_URL);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return `${url.origin}/api/ws/alerts`;
}

export default function TimerAlertListener() {
  const { user, can } = useAuth();
  const [activeAlert, setActiveAlert] = useState(null);
  const repeatTimerRef = useRef(null);

  useEffect(() => {
    if (!user?.id || !can("view_sessions")) return undefined;
    let socket = null;
    let reconnectTimer = null;
    let disposed = false;
    const seenWarnings = getStoredSeenAlerts(user.id);
    const seenEndedSessions = new Set();

    const showWarning = (alert) => {
      setActiveAlert({ ...alert, kind: "warning" });
    };

    const handleWarning = (alert) => {
      if (localStorage.getItem("cueops_timer_alerts_enabled") === "false") return;
      if (!alert?.id || seenWarnings.has(alert.id)) return;

      // Show the alert immediately. Claiming it must not block the popup.
      seenWarnings.add(alert.id);
      persistSeenAlert(user.id, alert.id);
      playAlertSound();
      showBrowserNotification(
        "5 minutes remaining",
        `${alert.game_type || "Session"} · ${alert.table_number || "Unknown table"}`,
        `cueops-timer-${alert.id}`
      );
      showWarning(alert);

      // Record delivery in the background; WebSocket and pending-alert polling
      // may report the same alert, so seenWarnings prevents duplicate popups.
      api.post(`/timer-alerts/${alert.id}/claim`).catch((error) => {
        // The local seen-ID record prevents refresh/reconnect loops if the
        // acknowledgement request fails after the popup has already appeared.
        console.error("Could not acknowledge timer alert:", error);
      });
    };

    const handleSessionEnded = async (alert) => {
      if (!alert?.id || seenEndedSessions.has(alert.id)) return;

      // Timer-ended events can arrive after staff have already generated the
      // final bill. Only show the popup while the referenced session is active.
      const sessionId = alert.session_id || alert.session?.id;
      if (sessionId) {
        try {
          const { data } = await api.get("/sessions/active");
          if (disposed || !Array.isArray(data) || !data.some((item) => item.id === sessionId)) {
            seenEndedSessions.add(alert.id);
            return;
          }
        } catch (error) {
          // If the status check fails, don't discard a legitimate timer alert.
          console.warn("Could not verify ended session status:", error);
        }
      }

      if (disposed || seenEndedSessions.has(alert.id)) return;
      if (repeatTimerRef.current) {
        window.clearTimeout(repeatTimerRef.current);
        repeatTimerRef.current = null;
      }
      seenEndedSessions.add(alert.id);
      playAlertSound();
      showBrowserNotification(
        "Session ended",
        `${alert.game_type || "Session"} · ${alert.table_number || "Unknown table"}`,
        `cueops-ended-${alert.id}`
      );
      setActiveAlert({ ...alert, kind: "ended" });
    };

    let pendingCheckInFlight = false;
    const checkPendingAlerts = async () => {
      if (disposed || pendingCheckInFlight) return;
      pendingCheckInFlight = true;
      try {
        const { data } = await api.get("/timer-alerts/pending");
        if (disposed || !Array.isArray(data)) return;
        data.forEach(handleWarning);
      } catch (error) {
        // WebSocket remains the primary live path; polling is a recovery path.
        console.error("Could not check pending timer alerts:", error);
      } finally {
        pendingCheckInFlight = false;
      }
    };

    const connect = () => {
      if (disposed) return;
      const token = getStoredToken();
      if (!token) {
        reconnectTimer = window.setTimeout(connect, RECONNECT_DELAY);
        return;
      }

      try {
        socket = new WebSocket(getWebSocketUrl());
      } catch (error) {
        console.error("Could not create timer-alert WebSocket:", error);
        reconnectTimer = window.setTimeout(connect, RECONNECT_DELAY);
        return;
      }

      socket.onopen = () => {
        socket.send(JSON.stringify({ type: "authenticate", token }));
        // Recover alerts created before this WebSocket connection was ready.
        checkPendingAlerts();
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data);
          if (message.type === "timer_warning") handleWarning(message.alert);
          if (message.type === "session_ended") handleSessionEnded(message.alert);
        } catch (error) {
          console.error("Invalid staff alert message:", error);
        }
      };
      socket.onerror = () => {
        try { socket.close(); } catch {}
      };
      socket.onclose = () => {
        if (!disposed) reconnectTimer = window.setTimeout(connect, RECONNECT_DELAY);
      };
    };

    const handleSessionFinalized = (event) => {
      const finalizedId = event?.detail?.sessionId;
      if (!finalizedId) return;
      setActiveAlert((current) => {
        if (!current || current.kind !== "ended") return current;
        const alertSessionId = current.session_id || current.session?.id;
        return alertSessionId === finalizedId ? null : current;
      });
    };
    window.addEventListener("cueops:session-finalized", handleSessionFinalized);

    // Check immediately on mount, then periodically to recover any missed
    // WebSocket messages without requiring the user to refresh the page.
    checkPendingAlerts();
    const pendingPollTimer = window.setInterval(checkPendingAlerts, 5000);
    connect();
    return () => {
      disposed = true;
      window.removeEventListener("cueops:session-finalized", handleSessionFinalized);
      window.clearInterval(pendingPollTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (repeatTimerRef.current) window.clearTimeout(repeatTimerRef.current);
      if (socket && socket.readyState <= WebSocket.OPEN) socket.close();
    };
  }, [user?.id, can]);

  const dismissAlert = () => setActiveAlert(null);

  const closeAndRemind = () => {
    const alert = activeAlert;
    setActiveAlert(null);
    if (!alert || alert.kind !== "warning") return;
    if (repeatTimerRef.current) window.clearTimeout(repeatTimerRef.current);
    repeatTimerRef.current = window.setTimeout(() => {
      setActiveAlert((current) => current ? current : { ...alert, kind: "warning" });
      playAlertSound();
      repeatTimerRef.current = null;
    }, 10000);
  };

  if (!activeAlert) return null;

  const isEnded = activeAlert.kind === "ended";
  const table = activeAlert.table_number || activeAlert.table_name || "Unknown table";
  const game = activeAlert.game_type || "Session";

  return (
    <div className="cueops-alert-backdrop" role="presentation">
      <style>{`
        .cueops-alert-backdrop{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:20px;background:rgba(8,12,20,.68);backdrop-filter:blur(5px);animation:cueopsFade .18s ease-out}
        .cueops-alert-modal{width:min(460px,100%);overflow:hidden;border:1px solid rgba(255,255,255,.12);border-radius:22px;background:#fff;color:#172033;box-shadow:0 28px 90px rgba(0,0,0,.38);font-family:inherit;animation:cueopsPop .22s cubic-bezier(.2,.8,.2,1)}
        .cueops-alert-top{padding:25px 26px 20px;text-align:center;background:linear-gradient(145deg,#fff7ed,#fff)}
        .cueops-alert-ended .cueops-alert-top{background:linear-gradient(145deg,#ecfdf5,#fff)}
        .cueops-alert-icon{width:58px;height:58px;margin:0 auto 14px;display:grid;place-items:center;border-radius:18px;background:#ffedd5;color:#c2410c;font-size:29px;font-weight:800}
        .cueops-alert-ended .cueops-alert-icon{background:#d1fae5;color:#047857}
        .cueops-alert-eyebrow{font-size:11px;font-weight:800;letter-spacing:1.5px;text-transform:uppercase;color:#c2410c}
        .cueops-alert-ended .cueops-alert-eyebrow{color:#047857}
        .cueops-alert-heading{margin:7px 0 5px;font-size:25px;line-height:1.2;font-weight:800;color:#111827}
        .cueops-alert-subtitle{margin:0;color:#667085;font-size:14px}
        .cueops-alert-details{padding:20px 26px 23px}
        .cueops-alert-table{padding:14px 16px;border:1px solid #e5e7eb;border-radius:14px;background:#f9fafb;text-align:center}
        .cueops-alert-table-label{font-size:11px;letter-spacing:1px;text-transform:uppercase;color:#667085;font-weight:700}
        .cueops-alert-table-name{margin-top:4px;font-size:22px;font-weight:800;color:#111827}
        .cueops-alert-game{margin-top:4px;font-size:13px;color:#667085;text-transform:capitalize}
        .cueops-alert-time{margin-top:16px;text-align:center}
        .cueops-alert-time strong{display:block;font-size:38px;line-height:1.1;letter-spacing:-1.5px;color:#c2410c;font-variant-numeric:tabular-nums}
        .cueops-alert-ended .cueops-alert-time strong{color:#047857;font-size:25px;letter-spacing:0}
        .cueops-alert-time span{display:block;margin-top:5px;color:#667085;font-size:13px}
        .cueops-alert-actions{display:flex;gap:10px;margin-top:21px}
        .cueops-alert-btn{flex:1;min-height:47px;border:0;border-radius:12px;padding:0 16px;font-size:14px;font-weight:750;cursor:pointer;transition:transform .12s ease,filter .12s ease}
        .cueops-alert-btn:active{transform:scale(.97)}
        .cueops-alert-btn-secondary{background:#f1f5f9;color:#344054}
        .cueops-alert-btn-primary{background:#c2410c;color:#fff;box-shadow:0 5px 14px rgba(194,65,12,.22)}
        .cueops-alert-ended .cueops-alert-btn-primary{background:#047857;box-shadow:0 5px 14px rgba(4,120,87,.2)}
        @keyframes cueopsFade{from{opacity:0}to{opacity:1}}
        @keyframes cueopsPop{from{opacity:0;transform:translateY(10px) scale(.97)}to{opacity:1;transform:translateY(0) scale(1)}}
        @media(max-width:480px){.cueops-alert-backdrop{padding:14px}.cueops-alert-top{padding:22px 18px 17px}.cueops-alert-details{padding:17px 18px 19px}.cueops-alert-heading{font-size:22px}.cueops-alert-time strong{font-size:34px}}
      `}</style>
      <section
        className={`cueops-alert-modal${isEnded ? " cueops-alert-ended" : ""}`}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="cueops-alert-heading"
        aria-describedby="cueops-alert-description"
      >
        <div className="cueops-alert-top">
          <div className="cueops-alert-icon" aria-hidden="true">{isEnded ? "✓" : "!"}</div>
          <div className="cueops-alert-eyebrow">{isEnded ? "Session completed" : "Timer alert"}</div>
          <h2 className="cueops-alert-heading" id="cueops-alert-heading">
            {isEnded ? "Session has ended" : "5 minutes remaining"}
          </h2>
          <p className="cueops-alert-subtitle" id="cueops-alert-description">
            {isEnded ? "Please close the session and prepare the final bill." : "This session is nearing its end. Please inform the customer."}
          </p>
        </div>
        <div className="cueops-alert-details">
          <div className="cueops-alert-table">
            <div className="cueops-alert-table-label">Table</div>
            <div className="cueops-alert-table-name">{table}</div>
            <div className="cueops-alert-game">{game}</div>
          </div>
          <div className="cueops-alert-time">
            <strong>{isEnded ? "TIME UP" : (activeAlert.remaining_display || "05:00")}</strong>
            <span>{isEnded ? (activeAlert.customer_name ? `Customer: ${activeAlert.customer_name}` : "The session timer has finished") : "Time left in this session"}</span>
          </div>
          <div className="cueops-alert-actions">
            {isEnded ? (
              <button type="button" className="cueops-alert-btn cueops-alert-btn-primary" onClick={dismissAlert}>Close</button>
            ) : (
              <>
                <button type="button" className="cueops-alert-btn cueops-alert-btn-secondary" onClick={closeAndRemind}>Close</button>
                <button type="button" className="cueops-alert-btn cueops-alert-btn-primary" onClick={dismissAlert}>Seen</button>
              </>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
