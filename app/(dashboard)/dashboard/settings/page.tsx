"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/utils/supabase/client";
import {
  User,
  Building2,
  ShieldCheck,
  LogOut,
  Save,
  Sparkles,
  KeyRound,
  CheckCircle2,
  Eye,
  EyeOff,
} from "lucide-react";

export default function DashboardSettingsPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [changingPassword, setChangingPassword] = useState(false);

  const [userEmail, setUserEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [company, setCompany] = useState("");
  const [phone, setPhone] = useState("");

  // Passwort-Änderung (Option 1 mit Re-Auth & erzwungenem Re-Login)
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);

  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  useEffect(() => {
    async function loadUser() {
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        router.push("/login");
        return;
      }

      setUserEmail(user.email || "");
      const meta = user.user_metadata || {};
      setFullName(meta.full_name || "");
      setCompany(meta.company || "");
      setPhone(meta.phone || "");
      setLoading(false);
    }

    loadUser();
  }, [router, supabase]);

  const showFeedback = (type: "success" | "error", text: string) => {
    setFeedback({ type, text });
    setTimeout(() => setFeedback(null), 5000);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);

    const { error } = await supabase.auth.updateUser({
      data: {
        full_name: fullName.trim(),
        company: company.trim(),
        phone: phone.trim(),
      },
    });

    setSaving(false);

    if (error) {
      showFeedback("error", `Speichern fehlgeschlagen: ${error.message}`);
      return;
    }

    showFeedback("success", "Profil-Einstellungen wurden gespeichert.");
  };

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!currentPassword || !newPassword || !confirmPassword) {
      showFeedback("error", "Bitte fülle alle drei Passwort-Felder aus.");
      return;
    }

    if (newPassword.length < 8) {
      showFeedback(
        "error",
        "Das neue Passwort muss mindestens 8 Zeichen lang sein.",
      );
      return;
    }

    if (newPassword !== confirmPassword) {
      showFeedback(
        "error",
        "Das neue Passwort und die Bestätigung stimmen nicht überein.",
      );
      return;
    }

    if (currentPassword === newPassword) {
      showFeedback(
        "error",
        "Das neue Passwort muss sich vom aktuellen Passwort unterscheiden.",
      );
      return;
    }

    setChangingPassword(true);

    // 1. Aktuelles Passwort zur Sicherheit erneut prüfen
    const { error: verifyError } = await supabase.auth.signInWithPassword({
      email: userEmail,
      password: currentPassword,
    });

    if (verifyError) {
      setChangingPassword(false);
      showFeedback("error", "Das aktuelle Passwort ist nicht korrekt.");
      return;
    }

    // 2. Neues Passwort in Supabase setzen
    const { error: updateError } = await supabase.auth.updateUser({
      password: newPassword,
    });

    if (updateError) {
      setChangingPassword(false);
      showFeedback(
        "error",
        `Passwort konnte nicht geändert werden: ${updateError.message}`,
      );
      return;
    }

    // 3. Felder leeren & Sitzung sauber beenden (erzwungener Re-Login)
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");

    await supabase.auth.signOut();
    router.push("/login?passwordChanged=1");
  };

  const handleLogout = async () => {
    await supabase.auth.signOut();
    router.push("/login");
  };

  if (loading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Sparkles className="w-6 h-6 text-indigo-600 animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-[820px] mx-auto pb-24 p-6 md:p-8 space-y-6 animate-fade-in-up">
      {/* Header */}
      <div className="space-y-1.5">
        <h1 className="text-3xl font-black text-gray-900 tracking-tight">
          Einstellungen
        </h1>
        <p className="text-gray-500 text-sm">
          Verwalte dein Makler-Profil, deine Firmendaten und die
          Sicherheitseinstellungen deines Accounts.
        </p>
      </div>

      {feedback && (
        <div
          role="alert"
          className={`p-4 rounded-2xl border text-xs font-semibold flex items-center gap-2 ${
            feedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800"
              : "bg-rose-50 border-rose-200 text-rose-700"
          }`}
        >
          {feedback.type === "success" && (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Profil & Firma */}
      <form
        onSubmit={handleSaveProfile}
        className="bg-white border border-gray-200/60 rounded-3xl p-6 shadow-sm space-y-5"
      >
        <div className="flex items-center gap-2">
          <User className="w-5 h-5 text-indigo-500" />
          <h2 className="font-bold text-gray-900 text-lg">
            Profil & Maklerbüro
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-gray-500 uppercase tracking-wider mb-1">
              Login-E-Mail-Adresse
            </label>
            <input
              type="email"
              disabled
              value={userEmail}
              className="w-full px-4 py-3 text-xs text-gray-500 bg-gray-50 border border-gray-200 rounded-xl cursor-not-allowed"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
              Vollständiger Name
            </label>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="z. B. Max Mustermann"
              className="w-full px-4 py-3 text-xs text-gray-800 bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
            />
          </div>

          <div>
            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
              Telefon (optional)
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="z. B. +49 170 1234567"
              className="w-full px-4 py-3 text-xs text-gray-800 bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-gray-400" /> Firma /
              Maklerbüro
            </label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="z. B. Muster Immobilien GmbH"
              className="w-full px-4 py-3 text-xs text-gray-800 bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition-all shadow-md cursor-pointer flex items-center gap-2"
          >
            <Save className="w-4 h-4" />
            {saving ? "Speichert..." : "Einstellungen speichern"}
          </button>
        </div>
      </form>

      {/* Sicherheit & Passwort ändern */}
      <div className="bg-white border border-gray-200/60 rounded-3xl p-6 shadow-sm space-y-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-indigo-500" />
            <h2 className="font-bold text-gray-900 text-lg">
              Sicherheit & Sitzung
            </h2>
          </div>
          <button
            type="button"
            onClick={() => setShowPasswords((prev) => !prev)}
            className="text-xs font-semibold text-gray-500 hover:text-indigo-600 flex items-center gap-1 cursor-pointer"
          >
            {showPasswords ? (
              <>
                <EyeOff className="w-3.5 h-3.5" /> Verbergen
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5" /> Anzeigen
              </>
            )}
          </button>
        </div>

        <form
          onSubmit={handlePasswordChange}
          className="space-y-4 pb-5 border-b border-gray-100"
        >
          <div>
            <h3 className="font-bold text-gray-800 text-sm">Passwort ändern</h3>
            <p className="text-xs text-gray-500">
              Aus Sicherheitsgründen wirst du nach der Änderung automatisch
              abgemeldet und musst dich mit deinem neuen Passwort neu anmelden.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                Aktuelles Passwort
              </label>
              <input
                type={showPasswords ? "text" : "password"}
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Aktuelles Passwort eingeben"
                autoComplete="current-password"
                className="w-full px-4 py-3 text-xs text-gray-800 bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                Neues Passwort
              </label>
              <input
                type={showPasswords ? "text" : "password"}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Mind. 8 Zeichen"
                autoComplete="new-password"
                className="w-full px-4 py-3 text-xs text-gray-800 bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-gray-700 uppercase tracking-wider mb-1">
                Neues Passwort bestätigen
              </label>
              <input
                type={showPasswords ? "text" : "password"}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Passwort wiederholen"
                autoComplete="new-password"
                className="w-full px-4 py-3 text-xs text-gray-800 bg-gray-50/50 border border-gray-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={changingPassword}
              className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white rounded-xl text-xs font-bold transition-all shadow-md cursor-pointer flex items-center gap-2 whitespace-nowrap"
            >
              <KeyRound className="w-4 h-4" />
              {changingPassword ? "Wird geändert..." : "Passwort ändern"}
            </button>
          </div>
        </form>

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
          <div>
            <h3 className="font-bold text-gray-800 text-sm">Ausloggen</h3>
            <p className="text-xs text-gray-500">
              Beende deine aktuelle Sitzung auf diesem Gerät.
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            Abmelden
          </button>
        </div>
      </div>
    </div>
  );
}
