import { NextResponse } from "next/server";
import PDFDocument from "pdfkit";
import { createClient } from "@/lib/utils/supabase/server";
import { supabaseAdmin } from "@/lib/supabase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function cleanFilename(value: string) {
  return value
    .replace(/[^a-z0-9äöüß_-]/gi, "_")
    .replace(/_+/g, "_")
    .slice(0, 60);
}

function addSectionTitle(doc: PDFKit.PDFDocument, title: string) {
  doc.moveDown(0.8);
  doc.font("Helvetica-Bold").fontSize(14).fillColor("#172554").text(title);
  doc.moveDown(0.3);
  doc.moveTo(50, doc.y).lineTo(545, doc.y).strokeColor("#dbeafe").stroke();
  doc.moveDown(0.5);
}

function addLabelValue(doc: PDFKit.PDFDocument, label: string, value: unknown) {
  if (value === null || value === undefined || value === "") return;

  doc.font("Helvetica-Bold").fontSize(9).fillColor("#475569").text(label);
  doc
    .font("Helvetica")
    .fontSize(10)
    .fillColor("#0f172a")
    .text(String(value), { width: 495 });
  doc.moveDown(0.5);
}

function addBullet(doc: PDFKit.PDFDocument, text: string) {
  doc.font("Helvetica").fontSize(10).fillColor("#1e293b").text(`•  ${text}`, {
    width: 480,
    indent: 5,
    lineGap: 3,
  });
  doc.moveDown(0.35);
}

function truncateText(value: string, maxLength: number): string {
  const cleaned = value.replace(/\s+/g, " ").trim();
  if (cleaned.length <= maxLength) return cleaned;
  return `${cleaned.slice(0, maxLength - 1).trimEnd()}…`;
}

function buildPdfFooterText(meta?: Record<string, unknown> | null): string {
  const parts = [meta?.company, meta?.full_name, meta?.phone]
    .map((v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : ""))
    .filter(Boolean);

  if (parts.length === 0) return "Erstellt mit DealPilot";

  return `Erstellt durch ${truncateText(parts.join(" · "), 85)}`;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const dealId = searchParams.get("dealId");

    if (!dealId) {
      return NextResponse.json({ error: "Deal-ID fehlt." }, { status: 400 });
    }

    // Authentifizierung
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { error: "Nicht autorisiert. Bitte anmelden." },
        { status: 401 },
      );
    }

    const footerText = buildPdfFooterText(user.user_metadata);

    // Deal-Eigentümer prüfen
    const { data: deal, error: dealError } = await supabaseAdmin
      .from("deals")
      .select("id, title, user_id, created_at, status")
      .eq("id", dealId)
      .eq("user_id", user.id)
      .single();

    if (dealError || !deal) {
      return NextResponse.json(
        { error: "Deal nicht gefunden oder Zugriff verweigert." },
        { status: 404 },
      );
    }

    // Letzte gespeicherte Analyse laden
    const { data: analysis, error: analysisError } = await supabaseAdmin
      .from("analyses")
      .select("*")
      .eq("deal_id", dealId)
      .order("version", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (analysisError) throw analysisError;

    if (!analysis) {
      return NextResponse.json(
        { error: "Für diesen Deal liegt noch keine Analyse vor." },
        { status: 409 },
      );
    }

    // Dokumente und Risiken laden
    const [
      { data: documents, error: documentsError },
      { data: risks, error: risksError },
    ] = await Promise.all([
      supabaseAdmin
        .from("documents")
        .select("filename, document_type")
        .eq("deal_id", dealId),
      supabaseAdmin
        .from("risks")
        .select("severity, title, why_it_matters, confidence, page_number")
        .eq("deal_id", dealId)
        .eq("analysis_id", analysis.id),
    ]);

    if (documentsError) throw documentsError;
    if (risksError) throw risksError;

    const ai = analysis.raw_json || {};
    const score = analysis.lead_score;
    const executiveSummary =
      ai.executiveSummary || analysis.executive_summary || "";

    const topRisks =
      risks && risks.length > 0
        ? risks
        : Array.isArray(ai.topRisks)
          ? ai.topRisks
          : [];

    const missingDocuments = Array.isArray(ai.missingDocuments)
      ? ai.missingDocuments
      : [];

    const positiveFindings = Array.isArray(ai.positiveFindings)
      ? ai.positiveFindings
      : [];

    const nextActions = Array.isArray(ai.nextActions) ? ai.nextActions : [];

    const conflicts = Array.isArray(ai.crossDocumentConflicts)
      ? ai.crossDocumentConflicts
      : [];

    // PDF erstellen
    const doc = new PDFDocument({
      size: "A4",
      margins: { top: 50, bottom: 55, left: 50, right: 50 },
      bufferPages: true,
      info: {
        Title: `DealPilot Analyse - ${deal.title}`,
        Author: "DealPilot",
        Subject: "Immobilien-Due-Diligence-Bericht",
      },
    });

    const chunks: Uint8Array[] = [];

    const pdfBuffer = new Promise<Buffer>((resolve, reject) => {
      doc.on("data", (chunk: Uint8Array) => chunks.push(chunk));
      doc.on("end", () => {
        const totalLength = chunks.reduce(
          (sum, chunk) => sum + chunk.length,
          0,
        );
        const result = new Uint8Array(totalLength);

        let offset = 0;
        for (const chunk of chunks) {
          result.set(chunk, offset);
          offset += chunk.length;
        }

        resolve(Buffer.from(result));
      });
      doc.on("error", reject);
    });

    // Kopfbereich
    doc
      .font("Helvetica-Bold")
      .fontSize(25)
      .fillColor("#1d4ed8")
      .text("DealPilot");

    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor("#64748b")
      .text("IMMOBILIEN-ANALYSEBERICHT");

    doc.moveDown(1.5);

    doc
      .font("Helvetica-Bold")
      .fontSize(20)
      .fillColor("#0f172a")
      .text(deal.title || "Unbenannter Deal", { width: 495 });

    doc.moveDown(0.5);

    addLabelValue(doc, "Berichtsdatum", new Date().toLocaleDateString("de-DE"));

    addLabelValue(
      doc,
      "Erstellt am",
      deal.created_at
        ? new Date(deal.created_at).toLocaleDateString("de-DE")
        : "Nicht verfügbar",
    );

    addLabelValue(doc, "Deal-Status", deal.status || "Nicht angegeben");
    addLabelValue(doc, "Analyseversion", analysis.version);

    // Score
    addSectionTitle(doc, "Deal-Bewertung");

    doc
      .font("Helvetica-Bold")
      .fontSize(30)
      .fillColor("#1d4ed8")
      .text(typeof score === "number" ? `${score}/100` : "Nicht verfügbar");

    doc
      .font("Helvetica")
      .fontSize(9)
      .fillColor("#64748b")
      .text("Gespeicherter Lead Score der Analyse");

    // Zusammenfassung
    addSectionTitle(doc, "Executive Summary");

    doc
      .font("Helvetica")
      .fontSize(10)
      .fillColor("#1e293b")
      .text(executiveSummary || "Keine Zusammenfassung vorhanden.", {
        width: 495,
        lineGap: 4,
      });

    if (ai.overallRecommendation) {
      addSectionTitle(doc, "Gesamtempfehlung");
      doc
        .font("Helvetica")
        .fontSize(10)
        .fillColor("#1e293b")
        .text(String(ai.overallRecommendation), {
          width: 495,
          lineGap: 4,
        });
    }

    // Risiken
    addSectionTitle(doc, "Identifizierte Risiken");

    if (topRisks.length === 0) {
      addBullet(doc, "Keine gespeicherten Risiken vorhanden.");
    } else {
      topRisks.forEach((risk: any, index: number) => {
        doc
          .font("Helvetica-Bold")
          .fontSize(10)
          .fillColor("#b91c1c")
          .text(
            `${index + 1}. ${risk.title || "Risiko ohne Titel"} (${risk.severity || "Nicht angegeben"})`,
          );

        if (risk.why_it_matters || risk.whyItMatters) {
          doc
            .font("Helvetica")
            .fontSize(9)
            .fillColor("#334155")
            .text(String(risk.why_it_matters || risk.whyItMatters), {
              width: 485,
              lineGap: 3,
            });
        }

        const page = risk.page_number || risk.source?.pageNumber || risk.page;
        if (page) {
          doc
            .font("Helvetica")
            .fontSize(8)
            .fillColor("#64748b")
            .text(`Quelle: Seite ${page}`);
        }

        doc.moveDown(0.7);
      });
    }

    // Fehlende Dokumente
    addSectionTitle(doc, "Fehlende Dokumente");

    if (missingDocuments.length === 0) {
      addBullet(doc, "Keine fehlenden Dokumente in der Analyse aufgeführt.");
    } else {
      missingDocuments.forEach((item: any) => {
        addBullet(
          doc,
          typeof item === "string"
            ? item
            : item.name ||
                item.title ||
                item.description ||
                JSON.stringify(item),
        );
      });
    }

    // Positive Erkenntnisse
    addSectionTitle(doc, "Positive Erkenntnisse");

    if (positiveFindings.length === 0) {
      addBullet(doc, "Keine positiven Erkenntnisse gespeichert.");
    } else {
      positiveFindings.forEach((item: any) => {
        addBullet(
          doc,
          typeof item === "string"
            ? item
            : item.title || item.description || JSON.stringify(item),
        );
      });
    }

    // Dokumentenkonflikte
    addSectionTitle(doc, "Dokumentenkonflikte");

    if (conflicts.length === 0) {
      addBullet(doc, "Keine Dokumentenkonflikte gespeichert.");
    } else {
      conflicts.forEach((item: any) => {
        addBullet(
          doc,
          typeof item === "string"
            ? item
            : item.description || item.title || JSON.stringify(item),
        );
      });
    }

    // Nächste Schritte
    addSectionTitle(doc, "Empfohlene nächste Schritte");

    if (nextActions.length === 0) {
      addBullet(doc, "Keine nächsten Schritte gespeichert.");
    } else {
      nextActions.forEach((item: any) => {
        addBullet(
          doc,
          typeof item === "string"
            ? item
            : item.title ||
                item.description ||
                item.action ||
                JSON.stringify(item),
        );
      });
    }

    // Dokumentenübersicht
    addSectionTitle(doc, "Analysierte Dokumente");

    if (!documents || documents.length === 0) {
      addBullet(doc, "Keine Dokumente gespeichert.");
    } else {
      documents.forEach((file: any) => {
        addBullet(
          doc,
          `${file.filename || "Unbenannt"}${file.document_type ? ` – ${file.document_type}` : ""}`,
        );
      });
    }

    // Rechtlicher Hinweis
    addSectionTitle(doc, "Wichtiger Hinweis");

    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor("#64748b")
      .text(
        "Dieser Bericht wurde automatisiert durch DealPilot erstellt. " +
          "Die Ergebnisse dienen ausschließlich der vorläufigen Orientierung " +
          "und ersetzen keine rechtliche, steuerliche, bautechnische oder " +
          "wirtschaftliche Prüfung durch qualifizierte Fachpersonen. " +
          "Alle Angaben und Bewertungen sollten anhand der Originalunterlagen " +
          "eigenständig überprüft werden.",
        { width: 495, lineGap: 3 },
      );

    // Seitenzahlen & dynamische Kunden-Fußzeile
    const range = doc.bufferedPageRange();

    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);

      doc
        .font("Helvetica")
        .fontSize(7.5)
        .fillColor("#94a3b8")
        .text(
          `${footerText}  |  Vertraulicher Bericht  |  Seite ${i + 1} von ${range.count}`,
          50,
          790,
          { width: 495, align: "center", lineBreak: false },
        );
    }

    doc.end();

    const buffer = await pdfBuffer;
    const filename = `DealPilot_${cleanFilename(deal.title || "Bericht")}.pdf`;

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Content-Length": String(buffer.length),
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    console.error("[PDF Export] Fehler:", error);

    return NextResponse.json(
      { error: "Der PDF-Bericht konnte nicht erstellt werden." },
      { status: 500 },
    );
  }
}
