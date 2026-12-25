"use client";

import React, { useState } from "react";
import { FileText, Loader2 } from "lucide-react";

function extractFilename(contentDisposition: string | null, fallback: string) {
  if (!contentDisposition) return fallback;
  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1]);
    } catch {
      // Fallback unten nutzen
    }
  }
  const plainMatch = contentDisposition.match(/filename="?([^";]+)"?/i);
  return plainMatch?.[1] || fallback;
}

export function ExportButton({ dealId }: { dealId?: string }) {
  const [exporting, setExporting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleExport = async () => {
    setErrorMsg(null);

    if (!dealId) {
      window.print();
      return;
    }

    setExporting(true);
    try {
      const res = await fetch(
        `/api/export-pdf?dealId=${encodeURIComponent(dealId)}`,
        { cache: "no-store" },
      );

      if (!res.ok) {
        let message = "PDF-Export fehlgeschlagen.";
        try {
          const data = await res.json();
          if (data?.error) message = data.error;
        } catch {
          // Kein JSON-Body
        }
        setErrorMsg(message);
        return;
      }

      const blob = await res.blob();
      const filename = extractFilename(
        res.headers.get("Content-Disposition"),
        `DealPilot_Bericht_${dealId}.pdf`,
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      console.error("Export Fehler:", err);
      setErrorMsg("Netzwerkfehler beim PDF-Export.");
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="inline-flex flex-col items-start gap-1.5">
      <button
        type="button"
        onClick={handleExport}
        disabled={exporting}
        className="inline-flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-gray-50 disabled:opacity-60 text-gray-800 font-bold rounded-2xl text-xs border border-gray-200/80 transition-all shadow-sm cursor-pointer"
      >
        {exporting ? (
          <Loader2 className="w-4 h-4 animate-spin text-indigo-600" />
        ) : (
          <FileText className="w-4 h-4 text-indigo-600" />
        )}
        <span>
          {exporting ? "PDF wird erstellt..." : "PDF-Report exportieren"}
        </span>
      </button>

      {errorMsg && (
        <p role="alert" className="text-xs font-medium text-red-600">
          {errorMsg}
        </p>
      )}
    </div>
  );
}
