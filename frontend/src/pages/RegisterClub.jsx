import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Circle, Eye, EyeOff, Loader2 } from "lucide-react";
import { useAuth } from "@/lib/auth";
import GoogleIdentityButton from "@/components/GoogleIdentityButton";

export default function RegisterClub() {
  const { registerClub, login, loginWithGoogle, user } = useAuth();
  const navigate = useNavigate();
  const [clubName, setClubName] = useState("");
  const [ownerName, setOwnerName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [remember] = useState(true);

  if (user === undefined) return null;
  if (user) { navigate("/dashboard", { replace: true }); return null; }

  const finishGoogleRegistration = async (idToken) => {
    if (busy) return;
    if (!clubName.trim() || !ownerName.trim() || !email.trim()) {
      toast.error("Enter your club name, owner name and email first.");
      return;
    }
    setBusy(true);
    try {
      const result = await registerClub({
        club_name: clubName.trim(), owner_name: ownerName.trim(),
        owner_email: email.trim().toLowerCase(), google_id_token: idToken,
        timezone: "Asia/Kolkata",
      });
      if (!result.ok) { toast.error(result.error || "Registration failed"); return; }
      const signedIn = await loginWithGoogle(idToken, remember, result.data.club_code);
      if (!signedIn.ok) {
        toast.success(`Club created. Your club code is ${result.data.club_code}. Sign in with Google to continue.`);
        navigate("/login", { replace: true });
        return;
      }
      toast.success(`Welcome to CueOps. Your club code is ${result.data.club_code}.`);
      navigate("/dashboard", { replace: true });
    } finally { setBusy(false); }
  };

  const submit = async (event) => {
    event.preventDefault();
    if (busy) return;
    if (password !== confirmPassword) { toast.error("Passwords do not match."); return; }
    if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      toast.error("Password must be 8+ characters and include a letter, number and symbol."); return;
    }
    setBusy(true);
    try {
      const result = await registerClub({
        club_name: clubName.trim(), owner_name: ownerName.trim(),
        owner_email: email.trim().toLowerCase(), password,
        timezone: "Asia/Kolkata",
      });
      if (!result.ok) { toast.error(result.error || "Registration failed"); return; }
      const signedIn = await login(email.trim(), password, remember, result.data.club_code);
      if (!signedIn.ok) {
        toast.success(`Club created. Your club code is ${result.data.club_code}. Please sign in.`);
        navigate("/login", { replace: true });
        return;
      }
      toast.success(`Club created. Your club code is ${result.data.club_code}.`);
      navigate("/dashboard", { replace: true });
    } finally { setBusy(false); }
  };

  return (
    <div className="cueops-page min-h-screen flex items-center justify-center px-5 py-10 bg-theme-app">
      <div className="w-full max-w-lg">
        <div className="flex items-center justify-center gap-3 mb-8">
          <div className="w-11 h-11 rounded-full bg-green-700 flex items-center justify-center"><Circle className="w-5 h-5 fill-white/20 text-white" /></div>
          <span className="text-xl font-bold">CueOps</span>
        </div>
        <div className="rounded-2xl border border-white/10 bg-theme-card p-6 sm:p-8 shadow-2xl">
          <p className="text-xs uppercase tracking-[0.22em] font-bold text-green-500 mb-2">Start your 14-day trial</p>
          <h1 className="text-3xl font-bold tracking-tight">Register your club</h1>
          <p className="text-sm text-theme-secondary mt-2 mb-6">Create your club workspace and owner account.</p>
          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="login-label text-xs uppercase tracking-wider font-semibold">Club name</label>
              <input required minLength={2} maxLength={120} value={clubName} onChange={e => setClubName(e.target.value)} className="login-input mt-2 w-full h-12 px-4 rounded-lg border" placeholder="Your Snooker Club" />
            </div>
            <div>
              <label className="login-label text-xs uppercase tracking-wider font-semibold">Owner name</label>
              <input required minLength={2} maxLength={80} autoComplete="name" value={ownerName} onChange={e => setOwnerName(e.target.value)} className="login-input mt-2 w-full h-12 px-4 rounded-lg border" placeholder="Your full name" />
            </div>
            <div>
              <label className="login-label text-xs uppercase tracking-wider font-semibold">Owner email</label>
              <input required type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} className="login-input mt-2 w-full h-12 px-4 rounded-lg border" placeholder="you@example.com" />
            </div>
            <div>
              <label className="login-label text-xs uppercase tracking-wider font-semibold">Password</label>
              <div className="relative mt-2">
                <input required type={showPassword ? "text" : "password"} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="login-input w-full h-12 px-4 pr-12 rounded-lg border" placeholder="Create a strong password" />
                <button type="button" onClick={() => setShowPassword(v => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 login-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}</button>
              </div>
              <p className="text-xs text-theme-secondary mt-1">At least 8 characters, with a letter, number and symbol.</p>
            </div>
            <div>
              <label className="login-label text-xs uppercase tracking-wider font-semibold">Confirm password</label>
              <input required type={showPassword ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={e => setConfirmPassword(e.target.value)} className="login-input mt-2 w-full h-12 px-4 rounded-lg border" placeholder="Re-enter password" />
            </div>
            <button type="submit" disabled={busy} className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center justify-center gap-2 disabled:opacity-60">
              {busy ? <><Loader2 className="w-5 h-5 animate-spin" /> Creating club...</> : "Create club"}
            </button>
          </form>
          <div className="flex items-center gap-3 my-5 text-xs text-theme-secondary"><span className="h-px flex-1 bg-white/10" />OR<span className="h-px flex-1 bg-white/10" /></div>
          <GoogleIdentityButton onCredential={finishGoogleRegistration} disabled={busy} text="signup_with" />
          <p className="text-center text-sm text-theme-secondary mt-6">Already have a club? <Link to="/login" className="text-green-500 font-semibold hover:text-green-400">Sign in</Link></p>
        </div>
        <p className="text-center text-xs text-theme-secondary mt-5">By registering, you create a new CueOps club workspace.</p>
      </div>
    </div>
  );
}
