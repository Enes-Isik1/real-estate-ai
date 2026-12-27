// app/api/analyze/route.ts
import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { createClient } from "@/lib/utils/supabase/server";
import * as Sentry from "@sentry/nextjs";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_FILE_SIZE = 10 * 1024 * 1024;

export async function POST(request: NextRequest) {
  let dealId: string | null = null;
  let currentUserId: string | null = null;

  try {
    // 1. Auth prüfen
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

    let formTitle: string | undefined;
    let formClientName: string | undefined;
    let formClientEmail: string | undefined;
    let existingDealId: string | undefined;

    let storageFilesMeta: Array<{
      storagePath: string;
      fileName: string;
      mimeType: string;
    }> = [];
    let fallbackFormFiles: Array<{
      name: string;
      buffer: Buffer;
      type: string;
    }> = [];

    if (contentType.includes("application/json")) {
      const body = await request.json();
      formTitle = body.title?.toString().trim();
      formClientName = body.clientName?.toString().trim();
      formClientEmail = body.clientEmail?.toString().trim();
      existingDealId = (body.dealId || body.existingDealId)?.toString().trim();

      const rawStorage = Array.isArray(body.storageFiles)
        ? body.storageFiles
        : [];
      if (rawStorage.length === 0) {
        return NextResponse.json(
          { error: "Keine hochgeladenen Dateien übergeben." },
          { status: 400 },
        );
      }

      for (const item of rawStorage) {
        if (
          !item?.storagePath ||
          !String(item.storagePath).startsWith(`${user.id}/`)
        ) {
          return NextResponse.json(
            { error: "Ungültiger Dateipfad." },
            { status: 400 },
          );
        }
        storageFilesMeta.push({
          storagePath: String(item.storagePath),
          fileName: String(item.fileName || "dokument.pdf"),
          mimeType: String(item.mimeType || "application/pdf"),
        });
      }
    } else {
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

      for (const file of files) {
        if (file.size > MAX_FILE_SIZE) {
          return NextResponse.json(
            {
              error: `Datei "${file.name}" überschreitet das Limit von 10 MB.`,
            },
            { status: 400 },
          );
        }
        const buffer = Buffer.from(await file.arrayBuffer());
        fallbackFormFiles.push({
          name: file.name,
          buffer,
          type: file.type || "application/pdf",
        });
      }
    }

    // 2. Deal anlegen oder auf Analyzing setzen
    dealId = existingDealId || null;
    const firstName =
      storageFilesMeta[0]?.fileName || fallbackFormFiles[0]?.name || "";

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

      await supabaseAdmin
        .from("deals")
        .update({ status: "Analyzing" })
        .eq("user_id", user.id)
        .eq("id", dealId);
    } else {
      const fallbackTitle = firstName
        ? firstName.replace(/\.[^/.]+$/, "")
        : "Neue Immobilie";
      const finalDealTitle = formTitle || fallbackTitle;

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

      if (dealError || !newDeal) {
        throw new Error(
          "Datenbankfehler beim Erstellen des Deals: " +
            (dealError?.message || ""),
        );
      }
      dealId = newDeal.id;
    }

    const activeDealId = dealId;
    const activeUserId = user.id;

    // 3. Hintergrund-Worker anstoßen (ohne `after`)
    const workerUrl = new URL("/api/analyze/process", request.url);
    void fetch(workerUrl.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-worker-secret": process.env.INTERNAL_WORKER_SECRET || "",
      },
      body: JSON.stringify({
        dealId: activeDealId,
        userId: activeUserId,
        storageFilesMeta,
        fallbackFormFiles: fallbackFormFiles.map((f) => ({
          name: f.name,
          type: f.type,
          base64: f.buffer.toString("base64"),
        })),
      }),
    }).catch((err) => {
      console.error("Fehler beim Starten des Workers:", err);
    });

    // 4. Sofort antworten, damit Vercel nicht mit 504 abbricht
    return NextResponse.json({
      success: true,
      async: true,
      dealId: activeDealId,
      status: "Analyzing",
      message: "Analyse wurde im Hintergrund gestartet.",
    });
  } catch (error: any) {
    console.error("🔥 [API] KRITISCHER API-FEHLER:", error);
    Sentry.captureException(error);

    if (dealId && currentUserId) {
      await supabaseAdmin
        .from("deals")
        .update({ status: "Failed" })
        .eq("id", dealId)
        .eq("user_id", currentUserId);
    }

    return NextResponse.json(
      { error: error?.message || "Fehler beim Ausführen der Analyse." },
      { status: 500 },
    );
  }
}
