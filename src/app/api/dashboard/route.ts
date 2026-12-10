import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { getDashboardTelemetry } from "@/lib/pipeline";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const telemetry = await getDashboardTelemetry(user.id);
    return NextResponse.json({ user, ...telemetry });
  } catch (err) {
    console.error("GET /api/dashboard error:", err);
    return NextResponse.json({ error: "Failed to load dashboard telemetry." }, { status: 500 });
  }
}
