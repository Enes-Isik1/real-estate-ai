// app/api/analyze/route.ts
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { analyzeCoreData, calculateMultiFactorScore } from "@/lib/ai-engine";
import { sanitizeDocumentText } from "@/lib/pdf-sanitizer";
import { parsePdfBuffer } from "@/lib/pdf-parser";
import { createClient } from "@/lib/utils/supabase/server";
import * as Sentry from "@sentry/nextjs";

export const dynamic = "force-dynamic";
export const maxDuration = 60; // Vercel Serverless Timeout (60 Sekunden)

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB Limit pro Datei

export async function POST(request: NextRequest) {
  let dealId: string | null = null;
  let currentUserId: string | null = null;

  try {
    // 1. Authentifizierung prüfen
    const supabaseClient = await createClient();
    const {
      data: { user },
      error: userError,
    } = await supabaseClient.auth.getUser();

    if (userError || !user) {
      return NextResponse.json(
        { error: "Nicht autorisiert. Bitte loggen Sie sich ein." },
        { status: 401 },
      );
    }

    currentUserId = user.id;

    const contentType = request.headers.get("content-type") || "";
    const bucketName = "deal-documents";

    let formTitle: string | undefined;
    let formClientName: string | undefined;
    let formClientEmail: string | undefined;
    let existingDealId: string | undefined;

    let structuredContext = "";
    const fileNames: string[] = [];
    const allChunks: any[] = [];
    const fileBuffers: {
      name: string;
      buffer: Buffer;
      type: string;
      existingStoragePath?: string;
    }[] = [];

    if (contentType.includes("application/json")) {
      // Neuer Weg: Dateien liegen bereits in Supabase Storage (kein 413-Limit)
      const body = await request.json();
      formTitle = body.title?.toString().trim();
      formClientName = body.clientName?.toString().trim();
      formClientEmail = body.clientEmail?.toString().trim();
      existingDealId = (body.dealId || body.existingDealId)?.toString().trim();

      const storageFiles: Array<{
        storagePath: string;
        fileName: string;
        mimeType?: string;
      }> = Array.isArray(body.storageFiles) ? body.storageFiles : [];

      if (storageFiles.length === 0) {
        return NextResponse.json(
          { error: "Keine hochgeladenen Dateien übergeben." },
          { status: 400 },
        );
      }

      const storageResults = await Promise.all(
        storageFiles.map(async (item) => {
          // Sicherheitsprüfung: User darf nur auf eigenen Prefix zugreifen
          if (!item.storagePath.startsWith(`${user.id}/`)) {
            throw new Error("Ungültiger Dateipfad.");
          }

          const { data: blob, error: downloadError } =
            await supabaseAdmin.storage
              .from(bucketName)
              .download(item.storagePath);

          if (downloadError || !blob) {
            throw new Error(
              `Datei "${item.fileName}" konnte nicht aus dem Speicher geladen werden.`,
            );
          }

          const buffer = Buffer.from(await blob.arrayBuffer());
          const parsedResult = await parsePdfBuffer(buffer, item.fileName);

          return {
            name: item.fileName,
            buffer,
            type: item.mimeType || "application/pdf",
            existingStoragePath: item.storagePath,
            rawText: parsedResult.rawText,
            chunks: parsedResult.chunks,
          };
        }),
      );

      for (const result of storageResults) {
        fileNames.push(result.name);
        fileBuffers.push({
          name: result.name,
          buffer: result.buffer,
          type: result.type,
          existingStoragePath: result.existingStoragePath,
        });
        result.chunks.forEach((chunk) => {
          allChunks.push(chunk);
          structuredContext += `[DOKUMENT: ${chunk.documentName} | SEITE ${chunk.pageNumber}]\n${chunk.text}\n\n`;
        });
      }
    } else {
      // Bisheriger Weg: FormData-Upload (Fallback)
      const formData = await request.formData();
      formTitle = formData.get("title")?.toString().trim();
      formClientName = formData.get("clientName")?.toString().trim();
      formClientEmail = formData.get("clientEmail")?.toString().trim();
      existingDealId = (
        formData.get("dealId") || formData.get("existingDealId")
      )
        ?.toString()
        .trim();

      const rawFiles =
        formData.getAll("file").length > 0
          ? formData.getAll("file")
          : formData.getAll("files");

      const files = rawFiles.filter(
        (item): item is File =>
          typeof item === "object" && item !== null && "arrayBuffer" in item,
      );

      if (files.length === 0) {
        return NextResponse.json(
          { error: "Keine gültigen Dateien hochgeladen." },
          { status: 400 },
        );
      }

      const results = await Promise.all(
        files.map(async (file) => {
          if (file.size > MAX_FILE_SIZE) {
            throw new Error(
              `Datei "${file.name}" überschreitet das Limit von 10 MB.`,
            );
          }

          const buffer = Buffer.from(await file.arrayBuffer());
          const parsedResult = await parsePdfBuffer(buffer, file.name);

          return {
            name: file.name,
            buffer,
            type: file.type || "application/pdf",
            rawText: parsedResult.rawText,
            chunks: parsedResult.chunks,
          };
        }),
      );

      for (const result of results) {
        if (!result) continue;
        fileNames.push(result.name);
        fileBuffers.push({
          name: result.name,
          buffer: result.buffer,
          type: result.type,
        });
        result.chunks.forEach((chunk) => {
          allChunks.push(chunk);
          structuredContext += `[DOKUMENT: ${chunk.documentName} | SEITE ${chunk.pageNumber}]\n${chunk.text}\n\n`;
        });
      }
    }

    // 4. Deal-Ermittlung & DB-Eintrag
    dealId = existingDealId || null;
    let finalDealTitle = formTitle || "Neue Immobilie";

    if (dealId) {
      const { data: existingDeal, error: fetchError } = await supabaseAdmin
        .from("deals")
        .select("id, title, user_id")
        .eq("user_id", user.id)
        .eq("id", dealId)
        .single();

      if (fetchError || !existingDeal) {
        return NextResponse.json(
          { error: "Der angegebene Deal wurde nicht gefunden." },
          { status: 404 },
        );
      }

      finalDealTitle = existingDeal.title;

      await supabaseAdmin
        .from("deals")
        .update({ status: "Analyzing" })
        .eq("user_id", user.id)
        .eq("id", dealId);
    } else {
      const fallbackTitle = fileNames[0]
        ? fileNames[0].replace(/\.[^/.]+$/, "")
        : "Neue Immobilie";
      finalDealTitle = formTitle || fallbackTitle;

      const { data: newDeal, error: dealError } = await supabaseAdmin
        .from("deals")
        .insert([
          {
            title: finalDealTitle,
            status: "Analyzing",
            user_id: user.id,
            client_name: formClientName || "Mandant",
            client_email: formClientEmail || "kontakt@dealpilot.ai",
          },
        ])
        .select()
        .single();

      if (dealError) {
        throw new Error(
          "Datenbankfehler beim Erstellen des Deals: " + dealError.message,
        );
      }

      dealId = newDeal.id;
    }

    // 5. ⚡ Enterprise Sanitizer anwenden (25.000 Zeichen Limit, Chronologie bewahrt)
    const cleanContext = sanitizeDocumentText(structuredContext, {
      maxLength: 25000,
      preserveFinancialKeywords: true,
      preserveDocumentHeader: true,
    });

    console.log(
      `📄 [API] Sende bereinigten Kontext (Länge: ${cleanContext.length} Zeichen) an KI-Engine...`,
    );

    // 6. 🤖 KI-Analyse ausführen (mit automatischer Modell-Kaskade)
    const coreAnalysis = await analyzeCoreData(cleanContext);

    if (!coreAnalysis || typeof coreAnalysis.leadScore !== "number") {
      throw new Error("Valide KI-Analyse konnte nicht generiert werden.");
    }

    const sanitizedLeadScore = Math.round(Number(coreAnalysis.leadScore));
    const finalStatus = sanitizedLeadScore > 70 ? "Ready" : "Needs Review";

    // Multi-Faktor Sub-Scores berechnen
    const multiFactorScore = calculateMultiFactorScore(coreAnalysis);

    const aiAnalysis = {
      leadScore: sanitizedLeadScore,
      multiFactorScore,
      executiveSummary:
        coreAnalysis.executiveSummary || "Keine Zusammenfassung verfügbar.",
      overallRecommendation:
        coreAnalysis.overallRecommendation || "Solides Objekt.",
      confidence: coreAnalysis.confidence || 0.9,
      verificationRequired: coreAnalysis.verificationRequired || false,
      topRisks: coreAnalysis.topRisks || [],
      crossDocumentConflicts: coreAnalysis.crossDocumentConflicts || [],
      nextActions: coreAnalysis.nextActions || [],
      positiveFindings: coreAnalysis.positiveFindings || [],
      missingDocuments: coreAnalysis.missingDocuments || [],
      negotiationPoints: coreAnalysis.negotiationPoints || [],
      sellerQuestions: coreAnalysis.sellerQuestions || [],
      timeline: coreAnalysis.timeline || [],
    };

    // 7. Dokumente in Supabase Storage & DB verankern
    const documentInserts = [];
    for (const fileObj of fileBuffers) {
      let storagePath = fileObj.existingStoragePath;
      let publicUrl = null;

      if (!storagePath) {
        storagePath = `${dealId}/${Date.now()}_${fileObj.name}`;
        const { error: storageError } = await supabaseAdmin.storage
          .from(bucketName)
          .upload(storagePath, fileObj.buffer, {
            contentType: fileObj.type,
            upsert: true,
          });

        if (!storageError) {
          const { data: urlData } = supabaseAdmin.storage
            .from(bucketName)
            .getPublicUrl(storagePath);
          publicUrl = urlData?.publicUrl || null;
        }
      } else {
        const { data: urlData } = supabaseAdmin.storage
          .from(bucketName)
          .getPublicUrl(storagePath);
        publicUrl = urlData?.publicUrl || null;
      }

      const matchedDoc = coreAnalysis.classifiedDocuments?.find(
        (d: any) => d.filename === fileObj.name,
      );

      documentInserts.push({
        deal_id: dealId,
        filename: fileObj.name,
        document_type: matchedDoc?.detectedType || "Sonstiges",
        storage_path: storagePath,
        public_url: publicUrl,
        upload_date: new Date().toISOString(),
      });
    }

    if (documentInserts.length > 0) {
      await supabaseAdmin.from("documents").insert(documentInserts);
    }

    // 8. Analyse in DB abspeichern
    const { count: existingAnalysesCount } = await supabaseAdmin
      .from("analyses")
      .select("*", { count: "exact", head: true })
      .eq("deal_id", dealId);

    const nextVersion = (existingAnalysesCount || 0) + 1;

    const { data: savedAnalysis, error: analysisError } = await supabaseAdmin
      .from("analyses")
      .insert([
        {
          deal_id: dealId,
          version: nextVersion,
          lead_score: sanitizedLeadScore,
          executive_summary: aiAnalysis.executiveSummary,
          overall_recommendation: aiAnalysis.overallRecommendation,
          raw_json: aiAnalysis,
        },
      ])
      .select()
      .single();

    if (analysisError) throw analysisError;

    // 9. Risiken abspeichern
    if (
      aiAnalysis.topRisks &&
      aiAnalysis.topRisks.length > 0 &&
      savedAnalysis
    ) {
      const riskInserts = aiAnalysis.topRisks.map((risk: any) => {
        const rawPage = risk.source?.pageNumber || risk.page || 1;
        const parsedPage =
          typeof rawPage === "number" ? rawPage : parseInt(rawPage);

        return {
          analysis_id: savedAnalysis.id,
          deal_id: dealId,
          severity: risk.severity || "Medium",
          title: risk.title,
          why_it_matters: risk.whyItMatters,
          confidence: risk.confidence || 90,
          page_number: isNaN(parsedPage) ? 1 : parsedPage,
        };
      });

      await supabaseAdmin.from("risks").insert(riskInserts);
    }

    // 10. Deal Status aktualisieren
    await supabaseAdmin
      .from("deals")
      .update({ status: finalStatus })
      .eq("user_id", user.id)
      .eq("id", dealId);

    console.log(
      `✅ [API] Analyse ERFOLGREICH abgeschlossen mit Score: ${sanitizedLeadScore}`,
    );

    // 11. Erfolgreiche HTTP-Antwort zurückgeben
    return NextResponse.json({
      success: true,
      dealId: dealId,
      analysis: aiAnalysis,
      message: "Analyse erfolgreich abgeschlossen.",
    });
  } catch (error: any) {
    console.error("🔥 [API] KRITISCHER API-FEHLER:", error);
    Sentry.captureException(error);

    if (dealId && currentUserId) {
      try {
        await supabaseAdmin
          .from("deals")
          .update({ status: "Needs Review" })
          .eq("id", dealId)
          .eq("user_id", currentUserId);
      } catch (statusErr) {
        console.error(
          "Fehler beim Aktualisieren des Deal-Status nach Fehler:",
          statusErr,
        );
      }
    }

    return NextResponse.json(
      { error: error?.message || "Fehler beim Ausführen der Analyse." },
      { status: 500 },
    );
  }
}
