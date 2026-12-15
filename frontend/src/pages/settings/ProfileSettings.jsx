import { useEffect, useState } from "react";
import { UserRound, LockKeyhole, Save, Building2, Upload, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import api, { formatApiErrorDetail } from "@/lib/api";
import { useAuth } from "@/lib/auth";

const fieldClass = "w-full rounded-xl border border-theme bg-[var(--surface-input)] px-4 py-3 text-sm text-white outline-none focus:border-green-600";
const labelClass = "mb-2 block text-xs font-medium text-theme-muted";

export default function ProfileSettings() {
  const { user, setUser } = useAuth();
  const [name, setName] = useState(user?.name || "");
  const [savedName, setSavedName] = useState(user?.name || "");
  const [saving, setSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [changingPassword, setChangingPassword] = useState(false);
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [club, setClub] = useState({ name: "", address: "", city: "", state: "", postal_code: "", country: "India", logo_data_url: null });
  const [clubLoading, setClubLoading] = useState(true);
  const [savedClub, setSavedClub] = useState(null);
  const [clubSaving, setClubSaving] = useState(false);

  useEffect(() => {
    let active = true;
    api.get("/club/me").then(({ data }) => {
      if (!active) return;
      const details = data?.club || data || {};
      const nextClub = {
        name: details.name || details.club_name || "",
        address: details.address || "",
        city: details.city || "",
        state: details.state || "",
        postal_code: details.postal_code || "",
        country: details.country || "India",
        logo_data_url: details.logo_data_url || null,
      };
      setClub(nextClub);
      setSavedClub(nextClub);
    }).catch((error) => toast.error(formatApiErrorDetail(error.response?.data?.detail)))
      .finally(() => { if (active) setClubLoading(false); });
    return () => { active = false; };
  }, []);

  const updateClub = (key, value) => setClub((current) => ({ ...current, [key]: value }));
  const profileHasChanges = name.trim() !== (savedName || "").trim();
  const clubHasChanges = Boolean(savedClub) && Object.keys(savedClub).some((key) => club[key] !== savedClub[key]);
  const passwordFormReady = Boolean(currentPassword && newPassword && confirmPassword && newPassword === confirmPassword && newPassword.length >= 8);

  const handleLogo = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      toast.error("Choose a PNG, JPG or WebP image.");
      event.target.value = "";
      return;
    }
    if (file.size > 1024 * 1024) {
      toast.error("Logo must be 1 MB or smaller.");
      event.target.value = "";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => updateClub("logo_data_url", String(reader.result));
    reader.readAsDataURL(file);
  };

  const saveClub = async (event) => {
    event.preventDefault();
    setClubSaving(true);
    try {
      const { data } = await api.patch("/club/me", club);
      const updatedClub = { ...club, ...data };
      setClub(updatedClub);
      setSavedClub(updatedClub);
      toast.success("Club details updated.");
      window.dispatchEvent(new CustomEvent("cueops:club-updated", { detail: data }));
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail));
    } finally { setClubSaving(false); }
  };

  useEffect(() => {
    const currentName = user?.name || "";
    setName(currentName);
    setSavedName(currentName);
  }, [user?.name]);

  const saveProfile = async (event) => {
    event.preventDefault();
    setSaving(true);
    try {
      const { data } = await api.put("/profile/me", { name });
      setUser(current => ({ ...current, ...data }));
      const updatedName = data?.name || name.trim();
      setName(updatedName);
      setSavedName(updatedName);
      toast.success("Profile updated successfully.");
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail));
    } finally { setSaving(false); }
  };

  const changePassword = async (event) => {
    event.preventDefault();
    if (newPassword !== confirmPassword) return toast.error("New passwords do not match.");
    setChangingPassword(true);
    try {
      await api.put("/auth/change-password", { current_password: currentPassword, new_password: newPassword });
      setCurrentPassword(""); setNewPassword(""); setConfirmPassword("");
      toast.success("Password changed successfully.");
    } catch (error) {
      toast.error(formatApiErrorDetail(error.response?.data?.detail));
    } finally { setChangingPassword(false); }
  };

  return <div className="cueops-page mx-auto max-w-4xl space-y-6 pb-10">
    <div><div className="flex items-center gap-3"><UserRound className="h-6 w-6 text-green-400"/><h1 className="text-2xl font-bold text-white">My Profile</h1></div><p className="mt-2 text-sm text-theme-muted">Manage your personal account details and password.</p></div>
    <form onSubmit={saveProfile} className="space-y-5 rounded-2xl border border-theme bg-[var(--surface-card)] p-5">
      <h2 className="text-lg font-bold text-white">Personal information</h2>
      <div><label className={labelClass}>Full name</label><input className={fieldClass} value={name} onChange={e=>setName(e.target.value)} maxLength={60} required /></div>
      <div><label className={labelClass}>Email address</label><input className={`${fieldClass} cursor-not-allowed text-theme-subtle`} value={user?.email || ""} readOnly/><p className="mt-1 text-xs text-theme-subtle">Email changes are disabled here because it is used for account sign-in.</p></div>
      <div><label className={labelClass}>Role</label><input className={`${fieldClass} cursor-not-allowed capitalize text-theme-subtle`} value={user?.role || "User"} readOnly /></div>
      <div className="flex items-center justify-end gap-3"><span className="text-xs text-theme-subtle">{profileHasChanges ? "Unsaved changes" : "All changes saved"}</span><button disabled={saving || !profileHasChanges || !name.trim()} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-40"><Save size={16}/>{saving ? "Saving..." : profileHasChanges ? "Save changes" : "Saved"}</button></div>
    </form>
    {user?.role === "admin" || user?.role === "club_admin" ? (
      <form onSubmit={saveClub} className="space-y-5 rounded-2xl border border-theme bg-[var(--surface-card)] p-5">
        <div className="flex items-center gap-3"><Building2 className="h-5 w-5 text-green-400"/><div><h2 className="text-lg font-bold text-white">Club information</h2><p className="text-xs text-theme-subtle">These details identify your club across CueOps.</p></div></div>
        <div className="flex items-center gap-4">
          <div className="grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl border border-theme bg-[var(--surface-input)]">
            {club.logo_data_url ? <img src={club.logo_data_url} alt="Club logo" className="h-full w-full object-contain"/> : <Building2 className="h-7 w-7 text-theme-subtle"/>}
          </div>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-theme px-3 py-2 text-sm text-theme-secondary hover:border-green-500"><Upload size={15}/> Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={handleLogo}/></label>
          <span className="text-xs text-theme-subtle">PNG, JPG or WebP · max 1 MB</span>
        </div>
        <div><label className={labelClass}>Club name</label><input className={fieldClass} value={club.name} onChange={(e)=>updateClub("name",e.target.value)} maxLength={120} required disabled={clubLoading}/></div>
        <div><label className={labelClass}>Street address</label><input className={fieldClass} value={club.address} onChange={(e)=>updateClub("address",e.target.value)} maxLength={240} disabled={clubLoading} placeholder="Building, street, area"/></div>
        <div className="grid gap-4 sm:grid-cols-2"><div><label className={labelClass}>City</label><input className={fieldClass} value={club.city} onChange={(e)=>updateClub("city",e.target.value)} maxLength={100} disabled={clubLoading}/></div><div><label className={labelClass}>State</label><input className={fieldClass} value={club.state} onChange={(e)=>updateClub("state",e.target.value)} maxLength={100} disabled={clubLoading}/></div><div><label className={labelClass}>Postal code</label><input className={fieldClass} value={club.postal_code} onChange={(e)=>updateClub("postal_code",e.target.value)} maxLength={20} disabled={clubLoading}/></div><div><label className={labelClass}>Country</label><input className={fieldClass} value={club.country} onChange={(e)=>updateClub("country",e.target.value)} maxLength={80} disabled={clubLoading}/></div></div>
        <div className="flex items-center justify-end gap-3"><span className="text-xs text-theme-subtle">{clubHasChanges ? "Unsaved changes" : clubLoading ? "Loading club details..." : "All changes saved"}</span><button disabled={clubLoading || clubSaving || !clubHasChanges || !club.name.trim()} className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-500 disabled:cursor-not-allowed disabled:opacity-40"><Save size={16}/>{clubSaving ? "Saving..." : clubHasChanges ? "Save changes" : "Saved"}</button></div>
      </form>
    ) : null}
    <form onSubmit={changePassword} className="space-y-5 rounded-2xl border border-theme bg-[var(--surface-card)] p-5">
      <div className="flex items-center gap-3"><LockKeyhole className="h-5 w-5 text-green-400"/><h2 className="text-lg font-bold text-white">Change password</h2></div>
      <div className="grid gap-4 sm:grid-cols-2"><div className="sm:col-span-2"><label className={labelClass}>Current password</label><div className="relative"><input className={`${fieldClass} pr-12`} type={showCurrent ? "text" : "password"} autoComplete="current-password" value={currentPassword} onChange={e=>setCurrentPassword(e.target.value)} required/><button type="button" onClick={()=>setShowCurrent(v=>!v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-muted">{showCurrent ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></div><div><label className={labelClass}>New password</label><div className="relative"><input className={`${fieldClass} pr-12`} type={showNew ? "text" : "password"} autoComplete="new-password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} minLength={8} required/><button type="button" onClick={()=>setShowNew(v=>!v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-muted">{showNew ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div><p className="mt-1 text-xs text-theme-subtle">At least 8 characters, including a letter, number and symbol.</p></div><div><label className={labelClass}>Confirm new password</label><div className="relative"><input className={`${fieldClass} pr-12`} type={showConfirm ? "text" : "password"} autoComplete="new-password" value={confirmPassword} onChange={e=>setConfirmPassword(e.target.value)} minLength={8} required/><button type="button" onClick={()=>setShowConfirm(v=>!v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-theme-muted">{showConfirm ? <EyeOff size={17}/> : <Eye size={17}/>}</button></div></div></div>
      <div className="flex items-center justify-end gap-3"><span className="text-xs text-theme-subtle">{passwordFormReady ? "Ready to update" : "Enter all fields; passwords must match"}</span><button disabled={changingPassword || !passwordFormReady} className="rounded-lg border border-green-700/50 bg-green-700/15 px-4 py-2.5 text-sm font-semibold text-green-300 hover:bg-green-700/25 disabled:cursor-not-allowed disabled:opacity-40">{changingPassword ? "Updating..." : "Update password"}</button></div>
    </form>
  </div>;
}
