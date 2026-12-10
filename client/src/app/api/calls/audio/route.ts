import { NextRequest, NextResponse } from "next/server";
import { requireClientSession, resolveAuthorizedClientId } from "@/lib/client-auth";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const SARVAM_BASE = "https://apps.sarvam.ai/api";

interface CachedAudio {
  bytes: Buffer;
  contentType: string;
  cachedAt: number;
}

const g = globalThis as unknown as {
  __sarvamAudioCache?: Map<string, CachedAudio>;
};

function getAudioCache(): Map<string, CachedAudio> {
  if (!g.__sarvamAudioCache) {
    g.__sarvamAudioCache = new Map();
  }
  return g.__sarvamAudioCache;
}

/**
 * Authenticated byte-range audio proxy for Sarvam Analytics `/recordings/{interaction_id}`.
 * Buffers and caches recording bytes cleanly so RFC-7233 HTTP 206 Range requests
 * (instant browser seeking/scrubbing to any second) work reliably.
 */
export async function GET(req: NextRequest) {
  const session = await requireClientSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const clientId =
      resolveAuthorizedClientId(session, req.nextUrl.searchParams.get("clientId")) || "";
    const interactionId = req.nextUrl.searchParams.get("interactionId") || "";
    const queryAppId = req.nextUrl.searchParams.get("appId") || "";

    if (!interactionId) {
      return NextResponse.json({ error: "interactionId is required." }, { status: 400 });
    }

    let orgId = process.env.SARVAM_ORG_ID || "";
    let workspaceId = process.env.SARVAM_WORKSPACE_ID || "";
    let apiKey = process.env.SARVAM_API_KEY || "";
    let appId = queryAppId || process.env.SARVAM_APP_ID || "";

    const supabase = getSupabaseAdmin();
    if (supabase && clientId) {
      const [{ data: client }, { data: logRow }] = await Promise.all([
        supabase.from("clients").select("*").eq("id", clientId).maybeSingle(),
        supabase
          .from("call_logs")
          .select("agent_id")
          .eq("client_id", clientId)
          .eq("sarvam_attempt_id", interactionId)
          .maybeSingle(),
      ]);

      const { data: agent } = logRow?.agent_id
        ? await supabase.from("agents").select("sarvam_app_id").eq("id", logRow.agent_id).maybeSingle()
        : await supabase.from("agents").select("sarvam_app_id").eq("client_id", clientId).limit(1).maybeSingle();

      if (client) {
        orgId = client.sarvam_org_id || orgId;
        workspaceId = client.sarvam_workspace_id || workspaceId;
        apiKey = client.sarvam_api_key_enc || apiKey;
      }
      if (!queryAppId && agent?.sarvam_app_id) {
        appId = agent.sarvam_app_id;
      }
    }

    if (!orgId || !workspaceId || !appId || !apiKey) {
      return NextResponse.json(
        { error: "Missing Sarvam credentials for audio stream." },
        { status: 400 }
      );
    }

    const cacheKey = `${orgId}:${workspaceId}:${appId}:${interactionId}`;
    const cache = getAudioCache();
    let entry = cache.get(cacheKey);

    if (!entry) {
      const upstreamUrl = `${SARVAM_BASE}/analytics/v1/${encodeURIComponent(
        orgId
      )}/${encodeURIComponent(workspaceId)}/${encodeURIComponent(
        appId
      )}/recordings/${interactionId}`;

      const upstream = await fetch(upstreamUrl, {
        headers: { "X-API-Key": apiKey },
      });

      if (!upstream.ok) {
        return NextResponse.json(
          { error: `Sarvam recording returned HTTP ${upstream.status}` },
          { status: upstream.status }
        );
      }

      const arrBuf = await upstream.arrayBuffer();
      const buf = Buffer.from(arrBuf);
      const contentType = upstream.headers.get("content-type") || "audio/wav";

      if (cache.size >= 15) {
        const oldestKey = cache.keys().next().value;
        if (oldestKey) cache.delete(oldestKey);
      }
      entry = { bytes: buf, contentType, cachedAt: Date.now() };
      cache.set(cacheKey, entry);
    }

    const total = entry.bytes.length;
    const rangeHeader = req.headers.get("range");
    const MAX_CHUNK_BYTES = 1536 * 1024; // 1.5 MB keeps every Vercel 206 chunk well under 4.5 MB limit

    if (rangeHeader && rangeHeader.startsWith("bytes=")) {
      const [rawStart, rawEnd] = rangeHeader.replace("bytes=", "").split("-");
      let start = rawStart ? Number.parseInt(rawStart, 10) : 0;
      let end = rawEnd
        ? Number.parseInt(rawEnd, 10)
        : Math.min(total - 1, start + MAX_CHUNK_BYTES - 1);

      if (Number.isNaN(start) || start < 0) start = 0;
      if (Number.isNaN(end) || end >= total) end = total - 1;
      if (end - start + 1 > MAX_CHUNK_BYTES) {
        end = Math.min(total - 1, start + MAX_CHUNK_BYTES - 1);
      }

      if (start > end || start >= total) {
        return new NextResponse(null, {
          status: 416,
          headers: { "Content-Range": `bytes */${total}` },
        });
      }

      const slice = entry.bytes.subarray(start, end + 1);
      return new NextResponse(new Uint8Array(slice), {
        status: 206,
        headers: {
          "Content-Type": entry.contentType,
          "Content-Length": String(slice.length),
          "Content-Range": `bytes ${start}-${end}/${total}`,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=3600",
        },
      });
    }

    // Stream non-Range GETs cleanly in 64 KB chunks
    const stream = new ReadableStream({
      start(controller) {
        const CHUNK = 64 * 1024;
        for (let offset = 0; offset < entry.bytes.length; offset += CHUNK) {
          controller.enqueue(
            new Uint8Array(entry.bytes.subarray(offset, Math.min(entry.bytes.length, offset + CHUNK)))
          );
        }
        controller.close();
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": entry.contentType,
        "Content-Length": String(total),
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Audio proxy failed." },
      { status: 500 }
    );
  }
}
