import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import {
  actionDrafts,
  anomalies,
  subscriptions,
  transactions,
  uploadBatches,
  users,
} from "@/db/schema";
import {
  attachSessionCookie,
  createSession,
  getSessionUser,
  isSecureRequest,
  STATIC_DEMO_COOKIE_NAME,
  toSafeUser,
} from "@/lib/auth";
import { buildDemoStatementRows } from "@/lib/demo-data";
import { STATIC_DEMO_USER } from "@/lib/demoData";
import { ingestTransactionsForUser } from "@/lib/pipeline";

export async function POST(req: Request) {
  try {
    let reset = false;
    let empty = false;
    try {
      const body = (await req.json()) as { reset?: boolean; empty?: boolean };
      reset = Boolean(body?.reset);
      empty = Boolean(body?.empty);
    } catch {
      // Empty body is valid for 1-click demo entry
    }

    if (reset) {
      const current = await getSessionUser();
      if (!current) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      }
      if (!current.isDemo) {
        return NextResponse.json(
          { error: "Only Demo Mode workspaces can be reset with sample data." },
          { status: 403 }
        );
      }

      // Clear existing demo workspace records and re-run fresh real ingestion pipeline
      await db.delete(actionDrafts).where(eq(actionDrafts.userId, current.id));
      await db.delete(anomalies).where(eq(anomalies.userId, current.id));
      await db.delete(transactions).where(eq(transactions.userId, current.id));
      await db.delete(subscriptions).where(eq(subscriptions.userId, current.id));
      await db.delete(uploadBatches).where(eq(uploadBatches.userId, current.id));

      const demoRows = buildDemoStatementRows();
      const summary = await ingestTransactionsForUser({
        userId: current.id,
        fileName: "hdfc_statement_6mo_demo.csv",
        fileType: "demo",
        rows: demoRows,
      });

      return NextResponse.json({ user: current, summary });
    }

    // Create an isolated ephemeral guest demo workspace (expires in 7 days)
    const slug = crypto.randomBytes(6).toString("hex");
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 24 * 7);

    const [demoUser] = await db
      .insert(users)
      .values({
        email: `demo-${slug}@sandbox.subradar.app`,
        name: "Aarav Sharma (Demo)",
        passwordHash: null,
        isDemo: true,
        authProvider: "demo",
        expiresAt,
      })
      .returning();

    let summary = null;
    if (!empty) {
      const demoRows = buildDemoStatementRows();
      summary = await ingestTransactionsForUser({
        userId: demoUser.id,
        fileName: "hdfc_statement_6mo_demo.csv",
        fileType: "demo",
        rows: demoRows,
      });
    }

    const session = await createSession(demoUser.id);
    const res = NextResponse.json(
      { user: toSafeUser(demoUser), summary },
      { status: 201 }
    );
    attachSessionCookie(res, session.token, session.expiresAt, req);
    return res;
  } catch (err) {
    console.warn("POST /api/auth/demo falling back to stateless demo mode:", err);
    const res = NextResponse.json(
      { user: STATIC_DEMO_USER, staticDemo: true },
      { status: 200 }
    );
    res.cookies.set(STATIC_DEMO_COOKIE_NAME, "1", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
      secure: isSecureRequest(req),
    });
    return res;
  }
}
