import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Circle, Eye, EyeOff, Loader2, CheckCircle2 } from "lucide-react";
import GoogleIdentityButton from "@/components/GoogleIdentityButton";
import api from "@/lib/api";

export default function RegisterClub() {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [otpSent, setOtpSent] = useState(false);
  const [otp, setOtp] = useState("");
  const [resendAfter, setResendAfter] = useState(0);
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    if (resendAfter <= 0) return undefined;
    const timer = setTimeout(() => setResendAfter(value => Math.max(0, value - 1)), 1000);
    return () => clearTimeout(timer);
  }, [resendAfter]);

  const sendOtp = async () => {
    if (busy) return;
    if (!firstName.trim() || !lastName.trim() || !email.trim()) {
      toast.error("Enter your first name, last name and email."); return;
    }
    const passwordRules = [password.length >= 8, /[A-Z]/.test(password), /[a-z]/.test(password), /[0-9]/.test(password), /[^A-Za-z0-9]/.test(password)];
    if (!passwordRules.every(Boolean)) { toast.error("Please meet all password requirements."); return; }
    setBusy(true);
    try {
      const { data } = await api.post("/auth/registration/send-otp", {
        first_name: firstName.trim(), last_name: lastName.trim(),
        owner_email: email.trim().toLowerCase(), password,
      });
      setOtpSent(true);
      setResendAfter(data?.resend_after_seconds || 60);
      toast.success(data?.message || "Verification code sent.");
    } catch (error) {
      toast.error(error?.response?.data?.detail || "Could not send verification code.");
    } finally { setBusy(false); }
  };

  const verifyOtp = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (!/^\d{6}$/.test(otp)) { toast.error("Enter the 6-digit verification code."); return; }
    setBusy(true);
    try {
      const { data } = await api.post("/auth/registration/verify-otp", {
        owner_email: email.trim().toLowerCase(), otp,
      });
      if (data.registration_token) sessionStorage.setItem("cueops_registration_token", data.registration_token);
      setVerified(true);
      toast.success("Your email has been verified.");
    } catch (error) {
      toast.error(error?.response?.data?.detail || "Email verification failed.");
    } finally { setBusy(false); }
  };

  const verifyGoogle = async (idToken) => {
    if (busy) return;
    setBusy(true);
    try {
      const { data } = await api.post("/auth/registration/google-verify", {
        id_token: idToken,
      });
      setFirstName(data.first_name || "");
      setLastName(data.last_name || "");
      setEmail(data.email || "");
      if (data.registration_token) sessionStorage.setItem("cueops_registration_token", data.registration_token);
      setVerified(true);
      toast.success("Google email verified successfully.");
    } catch (error) {
      toast.error(error?.response?.data?.detail || "Google verification failed.");
    } finally { setBusy(false); }
  };

  return (
    <div className="cueops-page min-h-[100svh] flex items-center justify-center px-4 py-4 sm:py-6 bg-theme-app">
      <div className="w-full max-w-lg">
        <div className="flex items-center justify-center gap-3 mb-4">
          <div className="w-11 h-11 rounded-full bg-green-700 flex items-center justify-center"><Circle className="w-5 h-5 fill-white/20 text-white" /></div>
          <span className="text-xl font-bold">CueOps</span>
        </div>
        <div className="rounded-2xl border border-white/10 bg-theme-card p-5 sm:p-6 shadow-2xl">
          <p className="text-xs uppercase tracking-[0.22em] font-bold text-green-500 mb-2">Create your CueOps account</p>
          <h1 className="text-3xl font-bold tracking-tight">{verified ? "Email verified" : "Join CueOps"}</h1>
          <p className="text-sm text-theme-secondary mt-1.5 mb-4">
            {verified ? "Your account email has been confirmed." : "Create your account and verify your email address."}
          </p>

          {!verified && <>
            <form onSubmit={otpSent ? verifyOtp : (event) => { event.preventDefault(); sendOtp(); }} className="space-y-3">
              {!otpSent ? <>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="login-label text-xs uppercase tracking-wider font-semibold">First name</label>
                    <input required minLength={1} maxLength={60} autoComplete="given-name" value={firstName} onChange={e => setFirstName(e.target.value)} className="login-input mt-1.5 w-full h-11 px-4 rounded-lg border" placeholder="First name" />
                  </div>
                  <div>
                    <label className="login-label text-xs uppercase tracking-wider font-semibold">Last name</label>
                    <input required minLength={1} maxLength={60} autoComplete="family-name" value={lastName} onChange={e => setLastName(e.target.value)} className="login-input mt-1.5 w-full h-11 px-4 rounded-lg border" placeholder="Last name" />
                  </div>
                </div>
                <div>
                  <label className="login-label text-xs uppercase tracking-wider font-semibold">Email address</label>
                  <input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className="login-input mt-1.5 w-full h-11 px-4 rounded-lg border" placeholder="you@example.com" />
                </div>
                <div>
                  <label className="login-label text-xs uppercase tracking-wider font-semibold">Password</label>
                  <div className="relative mt-1.5">
                    <input required type={showPassword ? "text" : "password"} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="login-input w-full h-11 px-4 pr-12 rounded-lg border" placeholder="Create a strong password" />
                    <button type="button" onClick={() => setShowPassword(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 login-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
                  </div>
                  <div className="mt-3 rounded-lg border border-white/10 bg-black/10 p-3 space-y-2" aria-live="polite">
                    {[
                      { label: "At least 8 characters", valid: password.length >= 8 },
                      { label: "One uppercase letter (A–Z)", valid: /[A-Z]/.test(password) },
                      { label: "One lowercase letter (a–z)", valid: /[a-z]/.test(password) },
                      { label: "One number (0–9)", valid: /[0-9]/.test(password) },
                      { label: "One symbol (e.g. ! @ # $ %)", valid: /[^A-Za-z0-9]/.test(password) },
                    ].map((rule) => (
                      <div key={rule.label} className={`flex items-center gap-2 text-xs transition-all duration-300 ${rule.valid ? "text-green-400" : "text-theme-secondary"}`}>
                        <span className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-all duration-300 ${rule.valid ? "bg-green-500/15 scale-100" : "bg-white/5 scale-95"}`}>
                          {rule.valid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <span className="w-1.5 h-1.5 rounded-full bg-current opacity-50" />}
                        </span>
                        <span className={`transition-all duration-300 ${rule.valid ? "font-medium" : ""}`}>{rule.label}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </> : <div>
                <label className="login-label text-xs uppercase tracking-wider font-semibold">6-digit email verification code</label>
                <input required inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, "").slice(0, 6))} className="login-input mt-1.5 w-full h-12 px-4 rounded-lg border text-center tracking-[0.4em] text-xl" placeholder="000000" />
                <button type="button" disabled={busy || resendAfter > 0} onClick={sendOtp} className="mt-2 text-xs text-green-500 disabled:opacity-50">{resendAfter > 0 ? `Resend code in ${resendAfter}s` : "Resend code"}</button>
                <p className="text-xs text-theme-secondary mt-1">Sent to {email}</p>
              </div>}
              <button type="submit" disabled={busy} className="w-full h-11 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center justify-center gap-2 disabled:opacity-60">
                {busy ? <><Loader2 className="w-5 h-5 animate-spin" /> Please wait...</> : (otpSent ? "Verify email" : "Continue with email")}
              </button>
            </form>
            {!otpSent && <>
              <div className="flex items-center gap-3 my-3 text-xs text-theme-secondary"><span className="h-px flex-1 bg-white/10" />OR<span className="h-px flex-1 bg-white/10" /></div>
              <GoogleIdentityButton onCredential={verifyGoogle} disabled={busy} text="signup_with" />
            </>}
          </>}

          {verified && <div className="rounded-xl border border-green-500/30 bg-green-500/10 p-4 mt-4">
            <div className="flex items-center gap-2 text-green-500 font-semibold"><CheckCircle2 className="w-5 h-5" /> Email verified</div>
            <p className="text-sm mt-2">{firstName} {lastName} · {email}</p>
            <p className="text-sm text-theme-secondary mt-3">Your email verification is complete. You can continue with account setup when the next onboarding step is available.</p>
          </div>}
          <p className="text-center text-sm text-theme-secondary mt-4">Already have an account? <Link to="/login" className="text-green-500 font-semibold hover:text-green-400">Sign in</Link></p>
        </div>
        <p className="text-center text-xs text-theme-secondary mt-3">Your account details are only used to create and verify your CueOps account.</p>
      </div>
    </div>
  );
}
