import type { NextRequest } from "next/server";
import { isPostAction, twConfigured, TwConfigError, twGetEscrows, twPost } from "@/lib/escrow/server";

const MAX_BODY = 32 * 1024;

function fail(e: unknown) {
  if (e instanceof TwConfigError) return Response.json({ message: e.message, configured: false }, { status: 503 });
  return Response.json({ message: `Trustless Work API unreachable: ${e instanceof Error ? e.message : String(e)}` }, { status: 502 });
}

/**
 * GET /api/escrow/config            → { configured }
 * GET /api/escrow/escrows?ids=C…,C… → Trustless Work escrow records (validated on-chain by TW)
 */
export async function GET(request: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action === "config") return Response.json({ configured: twConfigured(), network: "testnet" });
  if (action !== "escrows") return Response.json({ message: "Unknown action" }, { status: 404 });
  const ids = (request.nextUrl.searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  try {
    const r = await twGetEscrows(ids);
    return Response.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}

/** POST /api/escrow/<deploy|status|approve|release|dispute|resolve|send> → forwarded to Trustless Work. */
export async function POST(request: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (!isPostAction(action)) return Response.json({ message: "Unknown action" }, { status: 404 });
  const text = await request.text();
  if (text.length > MAX_BODY) return Response.json({ message: "Body too large" }, { status: 413 });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ message: "Body must be JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) return Response.json({ message: "Body must be a JSON object" }, { status: 400 });
  try {
    const r = await twPost(action, body);
    return Response.json(r.body, { status: r.status, headers: { "cache-control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
