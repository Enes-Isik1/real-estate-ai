// app/api/analyze/process/route.ts
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { analyzeCoreData, calculateMultiFactorScore } from "@/lib/ai-engine";
import { sanitizeDocumentText } from "@/lib/pdf-sanitizer";
import { parsePdfBuffer } from "@/lib/pdf-parser";
import * as Sentry from "@sentry/nextjs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BUCKET_NAME = "deal-documents";

export async function POST(request: NextRequest) {
  const secret = request.headers.get("x-worker-secret");
  if (
    !process.env.INTERNAL_WORKER_SECRET ||
    secret !== process.env.INTERNAL_WORKER_SECRET
  ) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let activeDealId = "";
  let activeUserId = "";

  try {
    const body = await request.json();
    activeDealId = String(body.dealId || "");
    activeUserId = String(body.userId || "");
    const storageFilesMeta: Array<{
      storagePath: string;
      fileName: string;
      mimeType: string;
    }> = Array.isArray(body.storageFilesMeta) ? body.storageFilesMeta : [];

    const fallbackFormFiles: Array<{
      name: string;
      type: string;
      base64: string;
    }> = Array.isArray(body.fallbackFormFiles) ? body.fallbackFormFiles : [];

    if (!activeDealId || !activeUserId) {
      return NextResponse.json(
        { error: "Fehlende Parameter" },
        { status: 400 },
      );
    }

    let structuredContext = "";
    const fileBuffers: Array<{
      name: string;
      buffer: Buffer;
      type: string;
      existingStoragePath?: string;
    }> = [];

    if (storageFilesMeta.length > 0) {
      const downloaded = await Promise.all(
        storageFilesMeta.map(async (item) => {
          const { data: blob, error: downloadError } =
            await supabaseAdmin.storage
              .from(BUCKET_NAME)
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
            chunks: parsedResult.chunks,
          };
        }),
      );

      for (const item of downloaded) {
        fileBuffers.push({
          name: item.name,
          buffer: item.buffer,
          type: item.type,
          existingStoragePath: item.existingStoragePath,
        });
        item.chunks.forEach((chunk) => {
          structuredContext += `[DOKUMENT: ${chunk.documentName} | SEITE ${chunk.pageNumber}]\n${chunk.text}\n\n`;
        });
      }
    } else if (fallbackFormFiles.length > 0) {
      const parsed = await Promise.all(
        fallbackFormFiles.map(async (file) => {
          const buffer = Buffer.from(file.base64, "base64");
          const parsedResult = await parsePdfBuffer(buffer, file.name);
          return {
            name: file.name,
            type: file.type,
            buffer,
            chunks: parsedResult.chunks,
          };
        }),
      );

      for (const item of parsed) {
        fileBuffers.push({
          name: item.name,
          buffer: item.buffer,
          type: item.type,
        });
        item.chunks.forEach((chunk) => {
          structuredContext += `[DOKUMENT: ${chunk.documentName} | SEITE ${chunk.pageNumber}]\n${chunk.text}\n\n`;
        });
      }
    }

    const cleanContext = sanitizeDocumentText(structuredContext, {
      maxLength: 25000,
      preserveFinancialKeywords: true,
      preserveDocumentHeader: true,
    });

    const coreAnalysis = await analyzeCoreData(cleanContext);
    if (!coreAnalysis || typeof coreAnalysis.leadScore !== "number") {
      throw new Error("Valide KI-Analyse konnte nicht generiert werden.");
    }

    const sanitizedLeadScore = Math.round(Number(coreAnalysis.leadScore));
    const finalStatus = sanitizedLeadScore > 70 ? "Ready" : "Needs Review";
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

    const documentInserts: Array<{
      deal_id: string;
      filename: string;
      document_type: string;
      storage_path: string;
      public_url: string | null;
      upload_date: string;
    }> = [];

    for (const fileObj of fileBuffers) {
      let storagePath = fileObj.existingStoragePath;
      let publicUrl: string | null = null;

      if (!storagePath) {
        storagePath = `${activeDealId}/${Date.now()}_${fileObj.name}`;
        const { error: storageError } = await supabaseAdmin.storage
          .from(BUCKET_NAME)
          .upload(storagePath, fileObj.buffer, {
            contentType: fileObj.type,
            upsert: true,
          });
        if (!storageError) {
          const { data: urlData } = supabaseAdmin.storage
            .from(BUCKET_NAME)
            .getPublicUrl(storagePath);
          publicUrl = urlData?.publicUrl || null;
        }
      } else {
        const { data: urlData } = supabaseAdmin.storage
          .from(BUCKET_NAME)
          .getPublicUrl(storagePath);
        publicUrl = urlData?.publicUrl || null;
      }

      const matchedDoc = coreAnalysis.classifiedDocuments?.find(
        (d: any) => d.filename === fileObj.name,
      );

      documentInserts.push({
        deal_id: activeDealId,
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

    const { count: existingAnalysesCount } = await supabaseAdmin
      .from("analyses")
      .select("*", { count: "exact", head: true })
      .eq("deal_id", activeDealId);

    const nextVersion = (existingAnalysesCount || 0) + 1;

    const { data: savedAnalysis, error: analysisError } = await supabaseAdmin
      .from("analyses")
      .insert([
        {
          deal_id: activeDealId,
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

    if (aiAnalysis.topRisks?.length > 0 && savedAnalysis) {
      const riskInserts = aiAnalysis.topRisks.map((risk: any) => {
        const rawPage = risk.source?.pageNumber || risk.page || 1;
        const parsedPage =
          typeof rawPage === "number" ? rawPage : parseInt(rawPage);
        return {
          analysis_id: savedAnalysis.id,
          deal_id: activeDealId,
          severity: risk.severity || "Medium",
          title: risk.title,
          why_it_matters: risk.whyItMatters,
          confidence: risk.confidence || 90,
          page_number: isNaN(parsedPage) ? 1 : parsedPage,
        };
      });
      await supabaseAdmin.from("risks").insert(riskInserts);
    }

    await supabaseAdmin
      .from("deals")
      .update({ status: finalStatus })
      .eq("user_id", activeUserId)
      .eq("id", activeDealId);

    return NextResponse.json({ success: true, dealId: activeDealId });
  } catch (err: any) {
    console.error("🔥 [Worker] Fehler:", err);
    Sentry.captureException(err);

    if (activeDealId && activeUserId) {
      await supabaseAdmin
        .from("deals")
        .update({ status: "Failed" })
        .eq("id", activeDealId)
        .eq("user_id", activeUserId);
    }

    return NextResponse.json(
      { error: err?.message || "Worker-Fehler" },
      { status: 500 },
    );
  }
}
