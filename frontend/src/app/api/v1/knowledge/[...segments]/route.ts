import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BACKEND_API_URL || "http://127.0.0.1:5000/api/v1";

async function forward(
  req: NextRequest,
  { params }: { params: Promise<{ segments: string[] }> },
) {
  const { segments } = await params;
  if (!segments?.length || segments.some(segment => segment === "." || segment === "..")) {
    return NextResponse.json({ message: "Invalid knowledge-service path." }, { status: 400 });
  }

  const headers = new Headers();
  for (const name of ["authorization", "cookie", "content-type"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const hasBody = !["GET", "HEAD"].includes(req.method);

  try {
    const response = await fetch(
      `${backendUrl}/knowledge/${segments.map(encodeURIComponent).join("/")}${req.nextUrl.search}`,
      {
        method: req.method,
        headers,
        body: hasBody ? await req.arrayBuffer() : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(100_000),
      },
    );
    const data = await response.json().catch(() => ({ message: "Knowledge service returned an invalid response." }));
    return NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Knowledge service is unavailable." }, { status: 503 });
  }
}

export const GET = forward;
export const POST = forward;
export const DELETE = forward;
