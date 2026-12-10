import { redirect } from "next/navigation";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { anomalies, uploadBatches } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { UploadClient } from "@/components/UploadClient";

export const dynamic = "force-dynamic";

export default async function UploadPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/auth?next=/upload");
  }

  const [batches, openAnomalies] = await Promise.all([
    db
      .select()
      .from(uploadBatches)
      .where(eq(uploadBatches.userId, user.id))
      .orderBy(desc(uploadBatches.createdAt))
      .limit(30),
    db
      .select({ id: anomalies.id })
      .from(anomalies)
      .where(and(eq(anomalies.userId, user.id), eq(anomalies.status, "open"))),
  ]);

  return (
    <UploadClient
      user={user}
      initialBatches={batches}
      openAlertsCount={openAnomalies.length}
    />
  );
}
