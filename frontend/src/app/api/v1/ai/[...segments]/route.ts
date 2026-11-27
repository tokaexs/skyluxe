import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BACKEND_API_URL || "http://127.0.0.1:5000/api/v1";

function isAllowedPath(method: string, segments: string[]) {
  const path = segments.join("/");
  if (method === "POST") return ["route-optimizer", "chat", "approve", "reject"].includes(path);
  if (method === "GET") {
    return ["admin/agents", "admin/workflows"].includes(path)
      || /^workflows\/[a-f\d]{24}$/i.test(path)
      || /^conversations\/[a-f\d]{24}$/i.test(path);
  }
  return false;
}

async function forward(
  req: NextRequest,
  { params }: { params: Promise<{ segments: string[] }> },
) {
  const { segments } = await params;
  if (!segments?.length || segments.some(segment => segment === "." || segment === ".." || segment.includes("/"))) {
    return NextResponse.json({ message: "Invalid AI service path." }, { status: 400 });
  }
  if (!isAllowedPath(req.method, segments)) {
    return NextResponse.json({ message: "AI endpoint not found." }, { status: 404 });
  }

  const headers = new Headers();
  for (const name of ["authorization", "cookie", "content-type"]) {
    const value = req.headers.get(name);
    if (value) headers.set(name, value);
  }
  const hasBody = !["GET", "HEAD"].includes(req.method);

  try {
    const response = await fetch(
      `${backendUrl}/ai/${segments.map(encodeURIComponent).join("/")}${req.nextUrl.search}`,
      {
        method: req.method,
        headers,
        body: hasBody ? await req.arrayBuffer() : undefined,
        cache: "no-store",
        signal: AbortSignal.timeout(130_000),
      },
    );
    const data = await response.json().catch(() => ({ message: "AI service returned an invalid response." }));
    return NextResponse.json(data, { status: response.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "AI service is unavailable." }, { status: 503 });
  }
}

export const GET = forward;
export const POST = forward;
