import { NextResponse } from "next/server";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { ensureDatabaseSchema } from "@/db/ensure-schema";
import { users } from "@/db/schema";
import {
  attachSessionCookie,
  createSession,
  getSessionUser,
  hashPassword,
  toSafeUser,
} from "@/lib/auth";

const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Enter a valid email address").max(160),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
  convertDemo: z.boolean().optional().default(false),
});

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message ?? "Invalid registration details" },
        { status: 400 }
      );
    }

    await ensureDatabaseSchema();

    const email = parsed.data.email.toLowerCase();
    const existing = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existing.length > 0) {
      return NextResponse.json(
        { error: "An account with this email already exists." },
        { status: 409 }
      );
    }

    const passwordHash = hashPassword(parsed.data.password);

    // Allow a demo visitor to convert their active demo workspace into a permanent account
    if (parsed.data.convertDemo) {
      const current = await getSessionUser();
      if (current && current.isDemo) {
        const [updated] = await db
          .update(users)
          .set({
            name: parsed.data.name,
            email,
            passwordHash,
            isDemo: false,
            authProvider: "email",
            expiresAt: null,
          })
          .where(eq(users.id, current.id))
          .returning();

        const { token, expiresAt } = await createSession(updated.id);
        const res = NextResponse.json({ user: toSafeUser(updated) }, { status: 201 });
        attachSessionCookie(res, token, expiresAt, req);
        return res;
      }
    }

    const [created] = await db
      .insert(users)
      .values({
        name: parsed.data.name,
        email,
        passwordHash,
        isDemo: false,
        authProvider: "email",
      })
      .returning();

    const { token, expiresAt } = await createSession(created.id);
    const res = NextResponse.json({ user: toSafeUser(created) }, { status: 201 });
    attachSessionCookie(res, token, expiresAt, req);
    return res;
  } catch (err) {
    console.error("POST /api/auth/register error:", err);
    const msg = err instanceof Error ? err.message : "";
    if (msg.includes("ECONNREFUSED") || msg.includes("DATABASE_URL")) {
      return NextResponse.json(
        { error: "Database is not connected. Set DATABASE_URL in environment variables." },
        { status: 500 }
      );
    }
    return NextResponse.json({ error: "Failed to create account." }, { status: 500 });
  }
}
