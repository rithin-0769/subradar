import { pool } from "./index";

let ensurePromise: Promise<void> | null = null;

/**
 * Idempotently creates all SubRadar PostgreSQL tables if they do not yet exist.
 * Useful on fresh hosted Postgres databases (Neon, Supabase, Vercel Postgres)
 * before a manual migration has been run.
 */
export async function ensureDatabaseSchema(): Promise<void> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      await pool.query(`
        CREATE EXTENSION IF NOT EXISTS "pgcrypto";

        CREATE TABLE IF NOT EXISTS "users" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "email" text NOT NULL UNIQUE,
          "name" text NOT NULL,
          "password_hash" text,
          "is_demo" boolean DEFAULT false NOT NULL,
          "auth_provider" text DEFAULT 'email' NOT NULL,
          "created_at" timestamptz DEFAULT now() NOT NULL,
          "expires_at" timestamptz
        );

        CREATE TABLE IF NOT EXISTS "sessions" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "token_hash" text NOT NULL UNIQUE,
          "expires_at" timestamptz NOT NULL,
          "created_at" timestamptz DEFAULT now() NOT NULL
        );
        CREATE INDEX IF NOT EXISTS "sessions_user_id_idx" ON "sessions" ("user_id");

        CREATE TABLE IF NOT EXISTS "upload_batches" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "file_name" text NOT NULL,
          "file_type" text NOT NULL,
          "total_rows" integer DEFAULT 0 NOT NULL,
          "inserted_rows" integer DEFAULT 0 NOT NULL,
          "duplicate_rows" integer DEFAULT 0 NOT NULL,
          "pii_redacted_count" integer DEFAULT 0 NOT NULL,
          "unique_merchants" integer DEFAULT 0 NOT NULL,
          "refund_pairs_netted" integer DEFAULT 0 NOT NULL,
          "subscriptions_detected" integer DEFAULT 0 NOT NULL,
          "anomalies_found" integer DEFAULT 0 NOT NULL,
          "processing_ms" integer DEFAULT 0 NOT NULL,
          "engine_mode" text DEFAULT 'deterministic-agent' NOT NULL,
          "status" text DEFAULT 'completed' NOT NULL,
          "created_at" timestamptz DEFAULT now() NOT NULL
        );
        CREATE INDEX IF NOT EXISTS "upload_batches_user_id_idx" ON "upload_batches" ("user_id");

        CREATE TABLE IF NOT EXISTS "subscriptions" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "canonical_name" text NOT NULL,
          "category" text NOT NULL,
          "billing_cycle" text NOT NULL,
          "is_variable_utility" boolean DEFAULT false NOT NULL,
          "is_manual" boolean DEFAULT false NOT NULL,
          "user_overridden_category" boolean DEFAULT false NOT NULL,
          "user_overridden_variable" boolean DEFAULT false NOT NULL,
          "current_amount" numeric(10, 2) NOT NULL,
          "previous_amount" numeric(10, 2),
          "monthly_normalized_amount" numeric(10, 2) NOT NULL,
          "currency" text DEFAULT 'INR' NOT NULL,
          "last_charge_date" date NOT NULL,
          "next_expected_date" date,
          "status" text DEFAULT 'active' NOT NULL,
          "confidence_score" integer DEFAULT 90 NOT NULL,
          "transaction_count" integer DEFAULT 1 NOT NULL,
          "sample_descriptor" text,
          "support_email" text,
          "notes" text,
          "cancelled_at" timestamptz,
          "created_at" timestamptz DEFAULT now() NOT NULL,
          "updated_at" timestamptz DEFAULT now() NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS "subscriptions_user_canonical_uidx" ON "subscriptions" ("user_id", "canonical_name");
        CREATE INDEX IF NOT EXISTS "subscriptions_user_status_idx" ON "subscriptions" ("user_id", "status");

        CREATE TABLE IF NOT EXISTS "transactions" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "batch_id" uuid REFERENCES "upload_batches"("id") ON DELETE SET NULL,
          "subscription_id" uuid REFERENCES "subscriptions"("id") ON DELETE SET NULL,
          "tx_date" date NOT NULL,
          "raw_description" text NOT NULL,
          "canonical_name" text NOT NULL,
          "category" text NOT NULL,
          "amount" numeric(10, 2) NOT NULL,
          "amount_cents" integer DEFAULT 0 NOT NULL,
          "is_likely_subscription" boolean DEFAULT false NOT NULL,
          "is_variable_hint" boolean DEFAULT false NOT NULL,
          "is_known_annual_hint" boolean DEFAULT false NOT NULL,
          "is_refund_netted" boolean DEFAULT false NOT NULL,
          "paired_transaction_id" uuid,
          "pii_redacted" boolean DEFAULT false NOT NULL,
          "support_email_hint" text,
          "tx_hash" text NOT NULL UNIQUE,
          "created_at" timestamptz DEFAULT now() NOT NULL
        );
        CREATE INDEX IF NOT EXISTS "transactions_user_date_idx" ON "transactions" ("user_id", "tx_date");
        CREATE INDEX IF NOT EXISTS "transactions_user_canonical_idx" ON "transactions" ("user_id", "canonical_name");

        CREATE TABLE IF NOT EXISTS "anomalies" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "subscription_id" uuid NOT NULL REFERENCES "subscriptions"("id") ON DELETE CASCADE,
          "type" text NOT NULL,
          "severity" text NOT NULL,
          "title" text NOT NULL,
          "details" text NOT NULL,
          "delta_percent" numeric(8, 2),
          "monthly_savings_impact" numeric(10, 2) DEFAULT '0.00' NOT NULL,
          "related_subscription_names" text,
          "drafted_subject" text,
          "drafted_email" text,
          "status" text DEFAULT 'open' NOT NULL,
          "detected_at" date NOT NULL,
          "created_at" timestamptz DEFAULT now() NOT NULL
        );
        CREATE INDEX IF NOT EXISTS "anomalies_user_status_idx" ON "anomalies" ("user_id", "status");
        CREATE INDEX IF NOT EXISTS "anomalies_sub_id_idx" ON "anomalies" ("subscription_id");

        CREATE TABLE IF NOT EXISTS "action_drafts" (
          "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
          "subscription_id" uuid NOT NULL REFERENCES "subscriptions"("id") ON DELETE CASCADE,
          "action_type" text NOT NULL,
          "tone" text DEFAULT 'polite' NOT NULL,
          "recipient_email" text NOT NULL,
          "subject" text NOT NULL,
          "body" text NOT NULL,
          "engine_mode" text DEFAULT 'deterministic-agent' NOT NULL,
          "created_at" timestamptz DEFAULT now() NOT NULL
        );
        CREATE INDEX IF NOT EXISTS "action_drafts_user_id_idx" ON "action_drafts" ("user_id");
      `);
    })().catch((err) => {
      ensurePromise = null;
      throw err;
    });
  }
  return ensurePromise;
}
