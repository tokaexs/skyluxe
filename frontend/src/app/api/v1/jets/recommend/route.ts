import { NextRequest, NextResponse } from "next/server";

const API_BASE =
  process.env.BACKEND_API_URL || "http://localhost:5000/api/v1";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const authorization = request.headers.get("authorization");

    const response = await fetch(`${API_BASE}/jets/recommend`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    const data = await response.json();

    return NextResponse.json(data, { status: response.status });
  } catch (error) {
    console.error("Jet recommendation proxy error:", error);

    return NextResponse.json(
      { success: false, message: "Unable to fetch jet recommendations" },
      { status: 502 }
    );
  }
}
