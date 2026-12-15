
import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Loader2, Mail, CheckCircle2 } from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail } from "@/lib/api";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [clubCode, setClubCode] = useState("");
  const [showClubCode, setShowClubCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const submit = async (e) => {
    e.preventDefault();

    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail) {
      toast.error("Please enter your email address.");
      return;
    }

    setBusy(true);

    try {
      await api.post("/auth/forgot-password", {
        email: cleanEmail,
        club_code: clubCode.trim().toLowerCase() || undefined,
      });

      // Always show the same confirmation to avoid revealing
      // whether an email address has an account.
      setSubmitted(true);
    } catch (error) {
      toast.error(
        formatApiErrorDetail(error.response?.data?.detail) ||
        "Unable to process your request. Please try again."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#0A0A0A] px-5 py-10 text-white">
      <div className="w-full max-w-md">

        {/* Brand */}
        <div className="flex items-center gap-3 mb-10">
          <div className="w-11 h-11 rounded-full bg-green-700 flex items-center justify-center">
            <span className="text-lg font-bold">C</span>
          </div>

          <div>
            <div className="text-xs uppercase tracking-[0.25em] text-green-400 font-bold">
              CueOps
            </div>
            <div className="text-sm text-gray-400">
              Account security
            </div>
          </div>
        </div>

        {!submitted ? (
          <>
            <div className="w-12 h-12 rounded-xl bg-green-900/30 border border-green-800/40 flex items-center justify-center mb-6">
              <Mail className="w-5 h-5 text-green-400" />
            </div>

            <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-3">
              Password recovery
            </div>

            <h1 className="text-3xl font-bold tracking-tight mb-3">
              Forgot your password?
            </h1>

            <p className="text-sm text-gray-400 leading-relaxed mb-8">
              Enter the email address associated with your account.
              If an account exists, we'll send you a link to reset
              your password. If this email is registered with multiple clubs,
              you may need to provide your club code.
            </p>

            <form onSubmit={submit} className="space-y-5">
              <div>
                <label className="text-xs uppercase tracking-wider text-gray-400 font-semibold">
                  Email address
                </label>

                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                  required
                  maxLength={254}
                  placeholder="Enter your registered email"
                  className="w-full h-12 mt-2 px-4 rounded-lg bg-[#0f0f0f] border border-[#262626] text-white placeholder-gray-600 focus:outline-none focus:border-green-700 focus:ring-1 focus:ring-green-700"
                />
              </div>

              <div>
                <button
                  type="button"
                  onClick={() => setShowClubCode((value) => !value)}
                  className="text-sm text-green-400 hover:text-green-300 transition-colors"
                >
                  {showClubCode ? "Hide club code" : "Email used with multiple clubs?"}
                </button>
                {showClubCode && (
                  <input
                    type="text"
                    value={clubCode}
                    onChange={(e) => setClubCode(e.target.value)}
                    autoComplete="off"
                    maxLength={80}
                    placeholder="Enter your club code"
                    className="w-full h-12 mt-3 px-4 rounded-lg bg-[#0f0f0f] border border-[#262626] text-white placeholder-gray-600 focus:outline-none focus:border-green-700 focus:ring-1 focus:ring-green-700"
                  />
                )}
              </div>

              <button
                type="submit"
                disabled={busy || !email.trim()}
                className="w-full h-12 rounded-xl bg-green-700 hover:bg-green-800 text-white font-semibold flex items-center justify-center gap-2 transition-all disabled:opacity-50"
              >
                {busy ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Sending...
                  </>
                ) : (
                  "Send reset link"
                )}
              </button>
            </form>
          </>
        ) : (
          <div>
            <div className="w-12 h-12 rounded-xl bg-green-900/30 border border-green-800/40 flex items-center justify-center mb-6">
              <CheckCircle2 className="w-6 h-6 text-green-400" />
            </div>

            <div className="text-xs uppercase tracking-[0.25em] text-green-500 font-bold mb-3">
              Request submitted
            </div>

            <h1 className="text-3xl font-bold tracking-tight mb-3">
              Check your email.
            </h1>

            <p className="text-sm text-gray-400 leading-relaxed mb-3">
              If an account exists with the email address you entered,
              a password reset link will be sent.
            </p>

            <p className="text-sm text-gray-500 mb-8 break-all">
              {email.trim().toLowerCase()}
            </p>

            <button
              type="button"
              onClick={() => {
                setSubmitted(false);
                setEmail("");
              }}
              className="w-full h-12 rounded-xl border border-[#303030] hover:bg-[#171717] font-semibold transition-colors"
            >
              Try another email
            </button>
          </div>
        )}

        <div className="mt-8 pt-6 border-t border-[#222222]">
          <Link
            to="/login"
            className="inline-flex items-center gap-2 text-sm text-gray-400 hover:text-green-400 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to sign in
          </Link>
        </div>

      </div>
    </div>
  );
}
