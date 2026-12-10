import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { anomalies } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { TransactionsClient } from "@/components/TransactionsClient";

export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/auth?next=/transactions");
  }

  const openAnomalies = await db
    .select({ id: anomalies.id })
    .from(anomalies)
    .where(and(eq(anomalies.userId, user.id), eq(anomalies.status, "open")));

  return (
    <TransactionsClient user={user} openAlertsCount={openAnomalies.length} />
  );
}
