import { NextResponse } from "next/server";
import { clearSessionCookie, destroyCurrentSession } from "@/lib/auth";

export async function POST(req: Request) {
  try {
    await destroyCurrentSession();
    const res = NextResponse.json({ ok: true });
    clearSessionCookie(res, req);
    return res;
  } catch (err) {
    console.error("POST /api/auth/logout error:", err);
    const res = NextResponse.json({ ok: true });
    clearSessionCookie(res, req);
    return res;
  }
}
