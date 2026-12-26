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
} from "lucide-react";

export default function DashboardSettingsPage() {
  const router = useRouter();
  const supabase = createClient();

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);

  const [userEmail, setUserEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [company, setCompany] = useState("");
  const [phone, setPhone] = useState("");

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
    setTimeout(() => setFeedback(null), 4000);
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

  const handlePasswordReset = async () => {
    if (!userEmail) return;
    setResetting(true);
    setFeedback(null);

    const { error } = await supabase.auth.resetPasswordForEmail(userEmail, {
      redirectTo: `${window.location.origin}/login`,
    });

    setResetting(false);

    if (error) {
      showFeedback("error", `Passwort-Reset fehlgeschlagen: ${error.message}`);
      return;
    }

    showFeedback(
      "success",
      `Wir haben einen Reset-Link an ${userEmail} gesendet.`,
    );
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

      {/* Sicherheit & Sitzung */}
      <div className="bg-white border border-gray-200/60 rounded-3xl p-6 shadow-sm space-y-5">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-indigo-500" />
          <h2 className="font-bold text-gray-900 text-lg">
            Sicherheit & Sitzung
          </h2>
        </div>

        <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 pb-4 border-b border-gray-100">
          <div>
            <h3 className="font-bold text-gray-800 text-sm">Passwort ändern</h3>
            <p className="text-xs text-gray-500">
              Wir senden dir einen sicheren Link zum Zurücksetzen an deine
              E-Mail-Adresse.
            </p>
          </div>
          <button
            type="button"
            onClick={handlePasswordReset}
            disabled={resetting}
            className="px-4 py-2 bg-gray-50 hover:bg-gray-100 disabled:opacity-60 text-gray-700 border border-gray-200 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 whitespace-nowrap"
          >
            <KeyRound className="w-4 h-4" />
            {resetting ? "Wird gesendet..." : "Reset-Link senden"}
          </button>
        </div>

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
