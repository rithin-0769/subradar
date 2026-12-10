import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { anomalies } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";

const uuidSchema = z.string().uuid();
const patchSchema = z.object({
  status: z.enum(["open", "resolved", "dismissed"]),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await context.params;
    if (!uuidSchema.safeParse(id).success) {
      return NextResponse.json({ error: "Invalid anomaly ID." }, { status: 400 });
    }

    const body = await req.json();
    const parsed = patchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid status value." }, { status: 400 });
    }

    const [updated] = await db
      .update(anomalies)
      .set({ status: parsed.data.status })
      .where(and(eq(anomalies.id, id), eq(anomalies.userId, user.id)))
      .returning();

    if (!updated) {
      return NextResponse.json({ error: "Anomaly not found." }, { status: 404 });
    }

    return NextResponse.json({ anomaly: updated });
  } catch (err) {
    console.error("PATCH /api/anomalies/[id] error:", err);
    return NextResponse.json({ error: "Failed to update anomaly." }, { status: 500 });
  }
}
