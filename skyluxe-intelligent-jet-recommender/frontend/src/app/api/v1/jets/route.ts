import { NextRequest, NextResponse } from "next/server";

const backendUrl = process.env.BACKEND_API_URL || "http://127.0.0.1:5000/api/v1";

export async function GET() {
  try {
    const response = await fetch(`${backendUrl}/jets`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    const data = await response.json().catch(() => ({}));
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    console.error("Fleet API proxy error:", error);
    return NextResponse.json({ message: "Fleet service is unavailable." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const response = await fetch(`${backendUrl}/jets/recommend`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });
    const data = await response.json().catch(() => ({}));
    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    console.error("Fleet recommendation proxy error:", error);
    return NextResponse.json({ message: "Recommendation service is unavailable." }, { status: 503 });
  }
}
