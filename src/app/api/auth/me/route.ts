import { NextResponse } from "next/server";
import { getSessionUser, isGoogleOAuthConfigured } from "@/lib/auth";
import { detectConfiguredLlmProvider } from "@/lib/merchant-agent";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  const llm = detectConfiguredLlmProvider();
  return NextResponse.json({
    user,
    googleOAuthEnabled: isGoogleOAuthConfigured(),
    engineMode: llm ? `${llm.provider}:${llm.model}` : "deterministic-agent",
  });
}
