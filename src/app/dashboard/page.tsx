import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { getStaticDemoTelemetry, STATIC_DEMO_USER } from "@/lib/demoData";
import { getDashboardTelemetry } from "@/lib/pipeline";
import { DashboardClient } from "@/components/DashboardClient";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ demo?: string }>;
}) {
  const params = await searchParams;
  const isDemoQuery = params.demo === "true";
  const user = await getSessionUser();

  if (user && user.id !== STATIC_DEMO_USER.id) {
    const telemetry = await getDashboardTelemetry(user.id);
    return (
      <DashboardClient
        key={user.id}
        initialUser={user}
        initialData={telemetry}
        isStatelessDemo={false}
      />
    );
  }

  // Publicly accessible read/interactive Demo Mode fed directly from static demoData.ts
  if (isDemoQuery || user?.id === STATIC_DEMO_USER.id) {
    const demoTelemetry = getStaticDemoTelemetry();
    return (
      <DashboardClient
        key="static-demo"
        initialUser={STATIC_DEMO_USER}
        initialData={demoTelemetry}
        isStatelessDemo={true}
      />
    );
  }

  redirect("/auth?next=/dashboard");
}
