import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { SubscriptionsClient } from "@/components/SubscriptionsClient";

export const dynamic = "force-dynamic";

export default async function SubscriptionsPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/auth?next=/subscriptions");
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8FAFC]" />}>
      <SubscriptionsClient user={user} />
    </Suspense>
  );
}
