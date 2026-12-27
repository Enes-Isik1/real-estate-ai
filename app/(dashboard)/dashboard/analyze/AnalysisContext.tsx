"use client";

import React, { createContext, useContext, useState, useEffect } from "react";
import { AnalysisResponse, Risk, PropertyAsset } from "@/lib/types/analysis";
import { DocumentChunk } from "@/types/knowledge";
import { createClient } from "@/lib/utils/supabase/client";
import { FileSearch, Brain, Database, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";

interface AnalysisContextType {
  isLoading: boolean;
  error: string | null;
  loadingStep: number;
  loadingSteps: Array<{ text: string; icon: React.ReactNode }>;
  uploadedData: AnalysisResponse | null;
  property: PropertyAsset | null;
  chunks: DocumentChunk[];
  selectedFiles: File[];
  setSelectedFiles: React.Dispatch<React.SetStateAction<File[]>>;
  startAnalysis: () => Promise<void>;
  resetAnalysis: () => void;
  handleScrollToSource: (pageNumber: number) => void;
  analysis: any;
  risks: Risk[];
  missingDocuments: any[];
  sellerQuestions: any[];
  positiveFindingsStrings: string[];
  recommendationStrings: string[];
}

const AnalysisContext = createContext<AnalysisContextType | undefined>(
  undefined,
);

const STORAGE_BUCKET = "deal-documents";
const MAX_FILE_SIZE = 25 * 1024 * 1024; // 25 MB pro Datei über Supabase Storage

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function getFriendlyApiError(status: number, serverMessage?: string): string {
  if (status === 413) {
    return "Die ausgewählten Dateien sind zusammen zu groß für den direkten Upload. Bitte verkleinere die PDFs oder lade sie einzeln hoch.";
  }
  if (status === 401 || status === 403) {
    return "Deine Anmeldung ist abgelaufen oder nicht berechtigt. Bitte melde dich erneut an und starte die Analyse noch einmal.";
  }
  if (status === 408 || status === 504) {
    return "Zeitüberschreitung bei der Analyse. Die Verarbeitung hat zu lange gedauert – bitte versuche es mit weniger Seiten oder einzeln.";
  }
  if (status === 429) {
    return "Es laufen gerade zu viele Anfragen gleichzeitig. Bitte warte kurz und versuche es erneut.";
  }
  if (status >= 500) {
    return (
      serverMessage ||
      "Auf dem Server ist ein unerwarteter Fehler aufgetreten. Bitte versuche es in einem Moment erneut."
    );
  }
  return (
    serverMessage ||
    "Die Analyse konnte nicht gestartet werden. Bitte prüfe deine Dateien und versuche es erneut."
  );
}

export function AnalysisProvider({
  children,
  existingDealId,
}: {
  children: React.ReactNode;
  existingDealId?: string;
}) {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadingStep, setLoadingStep] = useState(0);
  const [uploadedData, setUploadedData] = useState<AnalysisResponse | null>(
    null,
  );
  const [property, setProperty] = useState<PropertyAsset | null>(null);
  const [chunks, setChunks] = useState<DocumentChunk[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);

  const loadingSteps = [
    {
      text: "Lade Dokumente sicher hoch...",
      icon: <FileSearch className="w-5 h-5 text-indigo-500" />,
    },
    {
      text: "Extrahiere finanzielle & rechtliche Klauseln...",
      icon: <Brain className="w-5 h-5 text-purple-500" />,
    },
    {
      text: "Prüfe WEG-Protokolle & Querverweise...",
      icon: <Database className="w-5 h-5 text-amber-500" />,
    },
    {
      text: "Erstelle DealPilot AI Score...",
      icon: <Sparkles className="w-5 h-5 text-emerald-500" />,
    },
  ];

  const analysis = uploadedData?.analysis;
  const risks: Risk[] = analysis?.topRisks || [];
  const missingDocuments = analysis?.missingDocuments || [];
  const sellerQuestions = analysis?.sellerQuestions || [];

  const positiveFindingsStrings = (analysis?.positiveFindings || []).map(
    (f: any) => (typeof f === "string" ? f : f.text || ""),
  );

  const recommendationStrings = analysis?.overallRecommendation
    ? [analysis.overallRecommendation]
    : [];

  useEffect(() => {
    if (!isLoading) return;
    const interval = setInterval(
      () =>
        setLoadingStep((prev) => Math.min(prev + 1, loadingSteps.length - 1)),
      1200,
    );
    return () => clearInterval(interval);
  }, [isLoading, loadingSteps.length]);

  const startAnalysis = async () => {
    if (selectedFiles.length === 0) {
      setError("Bitte wählen Sie mindestens eine PDF-Datei aus.");
      return;
    }

    for (const file of selectedFiles) {
      if (
        file.type !== "application/pdf" &&
        !file.name.toLowerCase().endsWith(".pdf")
      ) {
        setError(`Die Datei "${file.name}" ist kein gültiges PDF-Format.`);
        return;
      }
      if (file.size > MAX_FILE_SIZE) {
        setError(
          `Die Datei "${file.name}" ist zu groß (${(file.size / 1024 / 1024).toFixed(1)} MB). Das Maximum liegt bei 25 MB pro Datei.`,
        );
        return;
      }
    }

    setIsLoading(true);
    setError(null);
    setLoadingStep(0);

    const supabase = createClient();
    const uploadedPaths: string[] = [];

    try {
      // 1. User prüfen (für sicheren Storage-Prefix)
      const {
        data: { user },
        error: userError,
      } = await supabase.auth.getUser();

      if (userError || !user) {
        throw new Error(
          "Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.",
        );
      }

      // 2. Dateien einzeln direkt in Supabase Storage hochladen (kein 413-Limit bei Vercel)
      const storageFiles: Array<{
        storagePath: string;
        fileName: string;
        mimeType: string;
        size: number;
      }> = [];

      const uploadBatchId = existingDealId || `temp_${Date.now()}`;

      for (const file of selectedFiles) {
        const safeName = sanitizeFileName(file.name);
        const storagePath = `${user.id}/${uploadBatchId}/${Date.now()}_${safeName}`;

        const { error: uploadError } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(storagePath, file, {
            contentType: file.type || "application/pdf",
            upsert: false,
          });

        if (uploadError) {
          throw new Error(
            `Upload von "${file.name}" fehlgeschlagen: ${uploadError.message}`,
          );
        }

        uploadedPaths.push(storagePath);
        storageFiles.push({
          storagePath,
          fileName: file.name,
          mimeType: file.type || "application/pdf",
          size: file.size,
        });
      }

      // 3. Nur die Storage-Pfade als kleines JSON an /api/analyze schicken
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          existingDealId: existingDealId || undefined,
          storageFiles,
        }),
      });

      const rawText = await response.text();
      let data: any = null;
      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = null;
        }
      }

      if (!response.ok) {
        throw new Error(getFriendlyApiError(response.status, data?.error));
      }

      if (!data) {
        throw new Error(
          "Unerwartete Antwort vom Server. Bitte versuche es erneut.",
        );
      }

      // 🔄 Falls die Analyse im Hintergrund läuft (Job-Based Async Workflow)
      if (data.async && data.dealId) {
        let attempts = 0;
        const maxAttempts = 90;
        let jobCompleted = false;

        while (attempts < maxAttempts && !jobCompleted) {
          await new Promise((resolve) => setTimeout(resolve, 1000));
          attempts++;

          const dealRes = await fetch(`/api/deals/${data.dealId}`);
          if (dealRes.ok) {
            const dealData = await dealRes.json();

            if (dealData?.status === "Failed") {
              throw new Error(
                "Die Hintergrund-Analyse ist fehlgeschlagen. Bitte versuche es erneut.",
              );
            }

            if (dealData?.latestAnalysis) {
              setUploadedData({
                success: true,
                property: dealData.property,
                chunks: dealData.chunks || [],
                analysis: dealData.latestAnalysis.raw_json,
              });
              setProperty(dealData.property);
              setChunks(dealData.chunks || []);
              jobCompleted = true;
              break;
            }
          }
        }

        if (!jobCompleted) {
          throw new Error(
            "Die Hintergrund-Analyse dauert ungewöhnlich lange. Bitte prüfe die Ansicht in ein paar Sekunden erneut.",
          );
        }
      } else {
        setProperty(data.property);
        setChunks(data.chunks || []);
        setUploadedData(data);
      }

      setIsLoading(false);
    } catch (err: any) {
      // Teilweise hochgeladene Dateien bei Fehler sauber wieder entfernen
      if (uploadedPaths.length > 0) {
        await supabase.storage
          .from(STORAGE_BUCKET)
          .remove(uploadedPaths)
          .catch(() => null);
      }

      if (err instanceof DOMException && err.name === "AbortError") {
        setError(
          "Die Anfrage wurde abgebrochen oder hat zu lange gedauert. Bitte versuche es erneut.",
        );
      } else if (typeof navigator !== "undefined" && !navigator.onLine) {
        setError(
          "Keine Internetverbindung erkannt. Bitte prüfe dein Netzwerk und versuche es erneut.",
        );
      } else if (err?.message === "Failed to fetch") {
        setError(
          "Netzwerkfehler: Die Verbindung zum Server wurde unterbrochen.",
        );
      } else {
        setError(err?.message || "Ein unerwarteter Fehler ist aufgetreten.");
      }
      setIsLoading(false);
    }
  };

  const resetAnalysis = () => {
    setUploadedData(null);
    setSelectedFiles([]);
    setError(null);
    setIsLoading(false);
  };

  const handleScrollToSource = (pageNumber: number) => {
    const targetElement = document.getElementById("evidence-timeline-section");
    if (targetElement) {
      targetElement.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    console.log(`Springe zu Seite: ${pageNumber}`);
  };

  return (
    <AnalysisContext.Provider
      value={{
        isLoading,
        error,
        loadingStep,
        loadingSteps,
        uploadedData,
        property,
        chunks,
        selectedFiles,
        setSelectedFiles,
        startAnalysis,
        resetAnalysis,
        handleScrollToSource,
        analysis,
        risks,
        missingDocuments,
        sellerQuestions,
        positiveFindingsStrings,
        recommendationStrings,
      }}
    >
      {children}
    </AnalysisContext.Provider>
  );
}

export function useAnalysis() {
  const context = useContext(AnalysisContext);
  if (!context) {
    throw new Error(
      "useAnalysis muss innerhalb eines AnalysisProviders verwendet werden.",
    );
  }
  return context;
}
