import { type NextRequest, NextResponse } from "next/server";
import { QUERY_ORG_HEADER } from "@/lib/consts";

// The home page's `?org=` selects that org (see RouteQueryRuntime). The server renders the page
// and the app's state (in the layout, which can't read the query) with it, so the org reaches
// them as a request header.
export function proxy(request: NextRequest) {
  const org = request.nextUrl.searchParams.get("org");
  if (!org) return NextResponse.next();
  const headers = new Headers(request.headers);
  headers.set(QUERY_ORG_HEADER, encodeURIComponent(org));
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: "/" };
