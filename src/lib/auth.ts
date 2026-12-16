import crypto from "node:crypto";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users, type User } from "@/db/schema";

export const SESSION_COOKIE_NAME = "subradar_session";
export const STATIC_DEMO_COOKIE_NAME = "subradar_static_demo";
export const STATIC_DEMO_USER_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hexHash] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hexHash, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function isSecureRequest(req?: Request): boolean {
  if (!req) return process.env.COOKIE_SECURE === "true";
  const proto = req.headers.get("x-forwarded-proto");
  if (proto) return proto.split(",")[0].trim() === "https";
  return req.url.startsWith("https://");
}

export async function createSession(userId: string): Promise<{ token: string; expiresAt: Date }> {
  const token = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  await db.insert(sessions).values({
    userId,
    tokenHash,
    expiresAt,
  });

  return { token, expiresAt };
}

export function attachSessionCookie(
  response: NextResponse,
  token: string,
  expiresAt: Date,
  req?: Request
) {
  response.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    expires: expiresAt,
    secure: isSecureRequest(req),
  });
}

export function clearSessionCookie(response: NextResponse, req?: Request) {
  response.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    secure: isSecureRequest(req),
  });
  response.cookies.set(STATIC_DEMO_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
    secure: isSecureRequest(req),
  });
}

export type SafeUser = {
  id: string;
  email: string;
  name: string;
  isDemo: boolean;
  authProvider: string;
  createdAt: string;
};

export function toSafeUser(user: User): SafeUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isDemo: user.isDemo,
    authProvider: user.authProvider,
    createdAt: user.createdAt.toISOString(),
  };
}

export async function getSessionUser(): Promise<SafeUser | null> {
  const staticFallback = async (): Promise<SafeUser | null> => {
    try {
      const cookieStore = await cookies();
      if (cookieStore.get(STATIC_DEMO_COOKIE_NAME)?.value === "1") {
        return {
          id: STATIC_DEMO_USER_ID,
          email: "demo@sandbox.subradar.app",
          name: "Aarav Sharma (Demo)",
          isDemo: true,
          authProvider: "demo",
          createdAt: "2026-01-01T00:00:00.000Z",
        };
      }
    } catch {
      // ignore
    }
    return null;
  };

  try {
    const cookieStore = await cookies();
    const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (!rawToken) return await staticFallback();

    const tokenHash = hashToken(rawToken);
    const now = new Date();

    const rows = await db
      .select({
        user: users,
      })
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.tokenHash, tokenHash), gt(sessions.expiresAt, now)))
      .limit(1);

    if (rows.length === 0) return await staticFallback();
    const user = rows[0].user;
    if (user.expiresAt && user.expiresAt < now) {
      return await staticFallback();
    }
    return toSafeUser(user);
  } catch {
    return await staticFallback();
  }
}

export async function destroyCurrentSession(): Promise<void> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!rawToken) return;
  const tokenHash = hashToken(rawToken);
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

export function isGoogleOAuthConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}
