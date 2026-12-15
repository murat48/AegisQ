import type { NextRequest } from "next/server";
import { lookupDirectory } from "@/lib/intel/stellarexpert";

/** GET /api/intel?address=G… — server-side reputation lookup (advisory). */
export async function GET(request: NextRequest) {
  const address = request.nextUrl.searchParams.get("address")?.trim() ?? "";
  if (address.length === 0 || address.length > 64) {
    return Response.json({ error: "address required" }, { status: 400 });
  }
  const result = await lookupDirectory(address);
  return Response.json(result, { headers: { "cache-control": "private, max-age=60" } });
}
