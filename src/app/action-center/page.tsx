import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { ActionCenterClient } from "@/components/ActionCenterClient";

export const dynamic = "force-dynamic";

export default async function ActionCenterPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/auth?next=/action-center");
  }

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8FAFC]" />}>
      <ActionCenterClient user={user} />
    </Suspense>
  );
}
