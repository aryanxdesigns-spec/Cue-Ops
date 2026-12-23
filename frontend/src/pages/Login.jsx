import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { Link, useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { Circle, Eye, EyeOff, Loader2 } from "lucide-react";
import GoogleIdentityButton from "@/components/GoogleIdentityButton";

export default function Login() {
  const { login, loginWithGoogle, user } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [clubCode, setClubCode] = useState("");
  const [needsClubCode, setNeedsClubCode] = useState(false);
  const [remember, setRemember] = useState(true);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pendingGoogleToken, setPendingGoogleToken] = useState("");

  if (user === undefined) return null;

  if (user) {
    navigate("/dashboard");
    return null;
  }

  const googleSignIn = async (idToken) => {
    if (busy) return;
    setBusy(true);
    try {
      const res = await loginWithGoogle(idToken, remember, clubCode);
      if (res.ok) {
        toast.success("Welcome back");
        navigate("/dashboard");
      } else if (/multiple clubs|club code/i.test(res.error || "")) {
        setPendingGoogleToken(idToken);
        setNeedsClubCode(true);
        toast.error("This Google email belongs to multiple clubs. Enter your club code.");
      } else {
        toast.error(res.error || "Google sign-in failed");
      }
    } finally { setBusy(false); }
  };

  const submitGoogleWithClubCode = async () => {
    if (!pendingGoogleToken || !clubCode.trim() || busy) return;
    setBusy(true);
    try {
      const res = await loginWithGoogle(pendingGoogleToken, remember, clubCode);
      if (res.ok) { toast.success("Welcome back"); navigate("/dashboard"); }
      else toast.error(res.error || "Google sign-in failed");
    } finally { setBusy(false); }
  };

  const submit = async (e) => {
    e.preventDefault();

    if (busy) return;

    setBusy(true);

    try {
      const res = await login(email, password, remember, clubCode);

      if (res.ok) {
        toast.success("Welcome back");
        navigate("/dashboard");
      } else if (/multiple clubs|club code/i.test(res.error || "")) {
        setNeedsClubCode(true);
        toast.error("This email is linked to more than one club. Enter your club code to continue.");
      } else {
        toast.error(res.error || "Login failed");
      }
    } catch (error) {
      toast.error("Unable to sign in. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="cueops-page login-screen min-h-screen flex flex-col lg:flex-row">
      {/* Left visual */}
      <div className="login-hero hidden lg:flex lg:w-1/2 relative overflow-hidden">
        <img
          src="https://images.unsplash.com/photo-1593070962926-4169ebeece92?auto=format&fit=crop&w=1600&h=900&q=75"
          alt="Snooker"
          width="1600"
          height="900"
          loading="eager"
          fetchPriority="high"
          decoding="async"
          className="absolute inset-0 w-full h-full object-cover opacity-60"
        />

        <div className="absolute inset-0 bg-gradient-to-tr from-black via-black/70 to-transparent" />

        <div className="relative z-10 p-12 flex flex-col justify-between w-full">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-green-700 flex items-center justify-center shadow-[0_0_30px_rgba(21,128,61,0.6)]">
              <Circle className="w-6 h-6 fill-white/20" />
            </div>

            <div>
              <div className="text-xs uppercase tracking-[0.3em] text-green-400 font-bold">
                Cue Ops
              </div>
              <div className="text-xl font-bold tracking-tight">
                Snooker Management Suite
              </div>
            </div>
          </div>

          <div>
            <h1 className="text-5xl xl:text-6xl font-bold tracking-tight leading-[1.05]">
              Run your <span className="text-green-500">snooker</span> club like
              a champion.
            </h1>

            <p className="mt-6 text-theme-secondary text-lg max-w-md">
              Live tables, locked rates, snack orders, instant billing. Every
              cue stroke accounted for.
            </p>
          </div>
        </div>
      </div>

      {/* Right form */}
      <div className="login-form-panel flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-md">
          {/* Mobile brand */}
          <div className="lg:hidden mb-8 flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-green-700 flex items-center justify-center">
              <Circle className="w-5 h-5 fill-white/20" />
            </div>

            <div className="text-lg font-bold text-white">CueOps</div>
          </div>

          <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-3">
            Welcome back
          </div>

          <h2 className="login-heading text-3xl sm:text-4xl font-bold tracking-tight mb-2">
            Sign in to your club
          </h2>

          <p className="login-subtitle mb-8 text-sm">
            Manage tables, sessions and revenue in real time.
          </p>

          <form
            onSubmit={submit}
            className="space-y-4"
            data-testid="login-form"
          >
            {/* Email */}
            <div>
              <label className="login-label text-xs uppercase tracking-wider font-semibold">
                Email
              </label>

              <input
                data-testid="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="login-input mt-2 w-full h-12 px-4 rounded-lg border placeholder-gray-500 focus:outline-none focus:border-green-600 focus:ring-1 focus:ring-green-600"
                placeholder="you@cuelounge.com"
              />
            </div>

            {needsClubCode && (
              <div>
                <label className="login-label text-xs uppercase tracking-wider font-semibold">
                  Club code
                </label>
                <input
                  data-testid="login-club-code"
                  type="text"
                  autoComplete="organization"
                  required
                  value={clubCode}
                  onChange={(e) => setClubCode(e.target.value)}
                  className="login-input mt-2 w-full h-12 px-4 rounded-lg border placeholder-gray-500 focus:outline-none focus:border-green-600 focus:ring-1 focus:ring-green-600"
                  placeholder="Enter your club code"
                />
                <p className="login-helper mt-2 text-xs">
                  This email is registered with multiple clubs. Your club code identifies the correct account.
                </p>
                {pendingGoogleToken && (
                  <button type="button" onClick={submitGoogleWithClubCode} disabled={busy || !clubCode.trim()} className="mt-3 w-full h-10 rounded-lg bg-green-700 text-white font-semibold disabled:opacity-50">Continue with Google</button>
                )}
              </div>
            )}

            {/* Password */}
            <div>
              <label className="login-label text-xs uppercase tracking-wider font-semibold">
                Password
              </label>

              <div className="relative mt-2">
                <input
                  data-testid="login-password"
                  type={show ? "text" : "password"}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="login-input w-full h-12 px-4 pr-12 rounded-lg border placeholder-gray-500 focus:outline-none focus:border-green-600 focus:ring-1 focus:ring-green-600"
                  placeholder="••••••••"
                />

                <button
                  type="button"
                  onClick={() => setShow((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 login-password-toggle"
                  aria-label={show ? "Hide password" : "Show password"}
                  data-testid="toggle-password-visibility"
                >
                  {show ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Remember me and password recovery */}
            <div className="flex items-center justify-between text-sm">
              <label className="inline-flex items-center gap-2 login-remember-label cursor-pointer">
                <input
                  data-testid="remember-me"
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                  className="w-4 h-4 accent-green-600"
                />
                Remember me
              </label>
              <Link
                to="/forgot-password"
                className="font-medium text-green-500 hover:text-green-400 transition-colors"
                data-testid="forgot-password-link"
              >
                Forgot password?
              </Link>
            </div>

            {/* Sign in */}
            <button
              data-testid="login-submit-btn"
              type="submit"
              disabled={busy}
              className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-60"
            >
              {busy ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" />
                  Signing in...
                </>
              ) : (
                "Sign in"
              )}
            </button>
          </form>

          <div className="flex items-center gap-3 my-5 text-xs text-theme-secondary"><span className="h-px flex-1 bg-white/10" />OR<span className="h-px flex-1 bg-white/10" /></div>
          <GoogleIdentityButton onCredential={googleSignIn} disabled={busy} text="signin_with" />
          <p className="text-center text-sm text-theme-secondary mt-6">New to CueOps? <Link to="/register" className="font-semibold text-green-500 hover:text-green-400">Register your club</Link></p>
        </div>
      </div>
    </div>
  );
}
