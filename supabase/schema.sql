-- SubRadar Reference Schema & Row-Level Security (RLS) Policies for Supabase
-- Note: The local sandbox runs PostgreSQL + Drizzle ORM (`src/db/schema.ts`).
-- Paste this file into your Supabase SQL Editor when migrating to hosted Supabase.

create extension if not exists "pgcrypto";

create table if not exists public.upload_batches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  file_name text not null,
  file_type text not null, -- 'csv' | 'pdf' | 'demo' | 'manual'
  total_rows integer not null default 0,
  inserted_rows integer not null default 0,
  duplicate_rows integer not null default 0,
  pii_redacted_count integer not null default 0,
  unique_merchants integer not null default 0,
  refund_pairs_netted integer not null default 0,
  subscriptions_detected integer not null default 0,
  anomalies_found integer not null default 0,
  processing_ms integer not null default 0,
  engine_mode text not null default 'deterministic-agent',
  status text not null default 'completed',
  created_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  canonical_name text not null,
  category text not null,
  billing_cycle text not null, -- 'monthly' | 'quarterly' | 'annual' | 'variable'
  is_variable_utility boolean not null default false,
  is_manual boolean not null default false,
  user_overridden_category boolean not null default false,
  user_overridden_variable boolean not null default false,
  current_amount numeric(10, 2) not null,
  previous_amount numeric(10, 2),
  monthly_normalized_amount numeric(10, 2) not null,
  currency text not null default 'USD',
  last_charge_date date not null,
  next_expected_date date,
  status text not null default 'active', -- 'active' | 'cancelled' | 'pending_confirmation' | 'dismissed'
  confidence_score integer not null default 90,
  transaction_count integer not null default 1,
  sample_descriptor text,
  support_email text,
  notes text,
  cancelled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, canonical_name)
);

create table if not exists public.transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  batch_id uuid references public.upload_batches(id) on delete set null,
  subscription_id uuid references public.subscriptions(id) on delete set null,
  tx_date date not null,
  raw_description text not null,
  canonical_name text not null,
  category text not null,
  amount numeric(10, 2) not null,
  amount_cents integer not null default 0,
  is_likely_subscription boolean not null default false,
  is_variable_hint boolean not null default false,
  is_known_annual_hint boolean not null default false,
  is_refund_netted boolean not null default false,
  paired_transaction_id uuid,
  pii_redacted boolean not null default false,
  support_email_hint text,
  tx_hash text not null unique, -- deterministic SHA-256 dedup_hash
  created_at timestamptz not null default now()
);

create table if not exists public.anomalies (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  type text not null, -- 'price_hike' | 'overlap' | 'usage_spike' | 'potential_annual'
  severity text not null, -- 'high' | 'medium' | 'low'
  title text not null,
  details text not null,
  delta_percent numeric(8, 2),
  monthly_savings_impact numeric(10, 2) not null default 0.00,
  related_subscription_names text,
  drafted_subject text,
  drafted_email text,
  status text not null default 'open', -- 'open' | 'resolved' | 'dismissed'
  detected_at date not null,
  created_at timestamptz not null default now()
);

create table if not exists public.action_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  subscription_id uuid not null references public.subscriptions(id) on delete cascade,
  action_type text not null, -- 'cancel' | 'refund' | 'downgrade'
  tone text not null default 'polite', -- 'polite' | 'firm' | 'concise'
  recipient_email text not null,
  subject text not null,
  body text not null,
  engine_mode text not null default 'deterministic-agent',
  created_at timestamptz not null default now()
);

-- Enable Row-Level Security (RLS)
alter table public.upload_batches enable row level security;
alter table public.subscriptions enable row level security;
alter table public.transactions enable row level security;
alter table public.anomalies enable row level security;
alter table public.action_drafts enable row level security;

create policy "Users manage own upload_batches" on public.upload_batches
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own subscriptions" on public.subscriptions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own transactions" on public.transactions
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own anomalies" on public.anomalies
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users manage own action_drafts" on public.action_drafts
  for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
