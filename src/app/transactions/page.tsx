import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { anomalies } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getStaticDemoBundle, STATIC_DEMO_USER } from "@/lib/demoData";
import { TransactionsClient } from "@/components/TransactionsClient";

export const dynamic = "force-dynamic";

export default async function TransactionsPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/auth?next=/transactions");
  }

  if (user.id === STATIC_DEMO_USER.id) {
    const demo = getStaticDemoBundle();
    return (
      <TransactionsClient user={user} openAlertsCount={demo.anomalies.length} />
    );
  }

  const openAnomalies = await db
    .select({ id: anomalies.id })
    .from(anomalies)
    .where(and(eq(anomalies.userId, user.id), eq(anomalies.status, "open")));

  return (
    <TransactionsClient user={user} openAlertsCount={openAnomalies.length} />
  );
}
