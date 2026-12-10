import { getSessionUser } from "@/lib/auth";
import { LandingClient } from "@/components/LandingClient";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const user = await getSessionUser();
  return <LandingClient initialUser={user} />;
}
