import type { NextRequest } from "next/server";
import { API_BASE_URL, API_HEADERS } from "@/lib/server/holodex";

export async function GET(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const { path } = await context.params;
  const target = new URL(`${API_BASE_URL}/statics/${(path || []).join("/")}`);
  target.search = new URL(request.url).search;
  if (path?.[0] === "channelImg") return Response.redirect(target, 307);
  const upstream = await fetch(target, {
    headers: { ...API_HEADERS, accept: "*/*" },
  });
  const headers = new Headers(upstream.headers);
  headers.delete("content-encoding");
  headers.delete("content-length");
  return new Response(upstream.body, { status: upstream.status, headers });
}
