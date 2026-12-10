import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { attachSessionCookie, createSession } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const url = new URL(req.url);
  const code = url.searchParams.get("code");

  if (!clientId || !clientSecret || !code) {
    return NextResponse.redirect(new URL("/auth", url.origin));
  }

  try {
    const redirectUri = `${url.origin}/api/auth/google/callback`;
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
      }),
    });

    if (!tokenRes.ok) {
      return NextResponse.redirect(new URL("/auth", url.origin));
    }

    const tokenData = (await tokenRes.json()) as { access_token?: string };
    if (!tokenData.access_token) {
      return NextResponse.redirect(new URL("/auth", url.origin));
    }

    const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!profileRes.ok) {
      return NextResponse.redirect(new URL("/auth", url.origin));
    }

    const profile = (await profileRes.json()) as { email?: string; name?: string };
    if (!profile.email) {
      return NextResponse.redirect(new URL("/auth", url.origin));
    }

    const email = profile.email.toLowerCase();
    const existing = await db.select().from(users).where(eq(users.email, email)).limit(1);

    let userId: string;
    if (existing.length > 0) {
      userId = existing[0].id;
    } else {
      const [created] = await db
        .insert(users)
        .values({
          email,
          name: profile.name?.trim() || email.split("@")[0],
          passwordHash: null,
          isDemo: false,
          authProvider: "google",
        })
        .returning({ id: users.id });
      userId = created.id;
    }

    const session = await createSession(userId);
    const res = NextResponse.redirect(new URL("/dashboard", url.origin));
    attachSessionCookie(res, session.token, session.expiresAt, req);
    return res;
  } catch (err) {
    console.error("Google OAuth callback error:", err);
    return NextResponse.redirect(new URL("/auth", url.origin));
  }
}
