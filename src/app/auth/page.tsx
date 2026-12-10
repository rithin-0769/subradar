import { Suspense } from "react";
import { getSessionUser, isGoogleOAuthConfigured } from "@/lib/auth";
import { AuthClient } from "@/components/AuthClient";

export const dynamic = "force-dynamic";

export default async function AuthPage() {
  const user = await getSessionUser();
  const googleEnabled = isGoogleOAuthConfigured();

  return (
    <Suspense fallback={<div className="min-h-screen bg-[#F8FAFC]" />}>
      <AuthClient googleOAuthEnabled={googleEnabled} currentUser={user} />
    </Suspense>
  );
}
