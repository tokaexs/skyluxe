import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BACKEND_API_URL || "http://127.0.0.1:5000/api/v1";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  if (!/^[a-f\d]{24}$/i.test(id)) {
    return NextResponse.json({ success: false, error: "Invalid request id" }, { status: 400 });
  }

  const headers = new Headers();
  const authorization = req.headers.get("authorization");
  const cookie = req.headers.get("cookie");
  if (authorization) headers.set("authorization", authorization);
  if (cookie) headers.set("cookie", cookie);

  try {
    const response = await fetch(
      `${backendUrl}/concierge/requests/${encodeURIComponent(id)}/itinerary${req.nextUrl.search}`,
      { headers, cache: "no-store", signal: AbortSignal.timeout(90000) }
    );
    const body = await response.json().catch(() => ({ success: false, error: "Invalid response from travel service" }));
    return NextResponse.json(body, { status: response.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { success: false, error: "The travel itinerary service is unavailable." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}
