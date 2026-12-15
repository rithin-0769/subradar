import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  numeric,
  date,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  isDemo: boolean("is_demo").default(false).notNull(),
  authProvider: text("auth_provider").default("email").notNull(), // 'email' | 'demo' | 'google'
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
});

export const sessions = pgTable(
  "sessions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("sessions_user_id_idx").on(table.userId)]
);

export const uploadBatches = pgTable(
  "upload_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    fileType: text("file_type").notNull(), // 'csv' | 'pdf' | 'demo' | 'manual'
    totalRows: integer("total_rows").default(0).notNull(),
    insertedRows: integer("inserted_rows").default(0).notNull(),
    duplicateRows: integer("duplicate_rows").default(0).notNull(),
    piiRedactedCount: integer("pii_redacted_count").default(0).notNull(),
    uniqueMerchants: integer("unique_merchants").default(0).notNull(),
    refundPairsNetted: integer("refund_pairs_netted").default(0).notNull(),
    subscriptionsDetected: integer("subscriptions_detected").default(0).notNull(),
    anomaliesFound: integer("anomalies_found").default(0).notNull(),
    processingMs: integer("processing_ms").default(0).notNull(),
    engineMode: text("engine_mode").default("deterministic-agent").notNull(),
    status: text("status").default("completed").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("upload_batches_user_id_idx").on(table.userId)]
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    canonicalName: text("canonical_name").notNull(),
    category: text("category").notNull(),
    billingCycle: text("billing_cycle").notNull(), // 'monthly' | 'quarterly' | 'annual' | 'variable'
    isVariableUtility: boolean("is_variable_utility").default(false).notNull(),
    isManual: boolean("is_manual").default(false).notNull(),
    userOverriddenCategory: boolean("user_overridden_category").default(false).notNull(),
    userOverriddenVariable: boolean("user_overridden_variable").default(false).notNull(),
    currentAmount: numeric("current_amount", { precision: 10, scale: 2 }).notNull(),
    previousAmount: numeric("previous_amount", { precision: 10, scale: 2 }),
    monthlyNormalizedAmount: numeric("monthly_normalized_amount", {
      precision: 10,
      scale: 2,
    }).notNull(),
    currency: text("currency").default("INR").notNull(),
    lastChargeDate: date("last_charge_date").notNull(),
    nextExpectedDate: date("next_expected_date"),
    status: text("status").default("active").notNull(), // 'active' | 'cancelled' | 'pending_confirmation' | 'dismissed'
    confidenceScore: integer("confidence_score").default(90).notNull(),
    transactionCount: integer("transaction_count").default(1).notNull(),
    sampleDescriptor: text("sample_descriptor"),
    supportEmail: text("support_email"),
    notes: text("notes"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("subscriptions_user_canonical_uidx").on(table.userId, table.canonicalName),
    index("subscriptions_user_status_idx").on(table.userId, table.status),
  ]
);

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    batchId: uuid("batch_id").references(() => uploadBatches.id, { onDelete: "set null" }),
    subscriptionId: uuid("subscription_id").references(() => subscriptions.id, {
      onDelete: "set null",
    }),
    txDate: date("tx_date").notNull(),
    rawDescription: text("raw_description").notNull(),
    canonicalName: text("canonical_name").notNull(),
    category: text("category").notNull(),
    amount: numeric("amount", { precision: 10, scale: 2 }).notNull(), // >0 expense, <0 refund/credit
    amountCents: integer("amount_cents").default(0).notNull(), // integer cents to avoid float drift
    isLikelySubscription: boolean("is_likely_subscription").default(false).notNull(),
    isVariableHint: boolean("is_variable_hint").default(false).notNull(),
    isKnownAnnualHint: boolean("is_known_annual_hint").default(false).notNull(),
    isRefundNetted: boolean("is_refund_netted").default(false).notNull(),
    pairedTransactionId: uuid("paired_transaction_id"),
    piiRedacted: boolean("pii_redacted").default(false).notNull(),
    supportEmailHint: text("support_email_hint"),
    txHash: text("tx_hash").notNull().unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("transactions_user_date_idx").on(table.userId, table.txDate),
    index("transactions_user_canonical_idx").on(table.userId, table.canonicalName),
  ]
);

export const anomalies = pgTable(
  "anomalies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // 'price_hike' | 'overlap' | 'usage_spike' | 'potential_annual'
    severity: text("severity").notNull(), // 'high' | 'medium' | 'low'
    title: text("title").notNull(),
    details: text("details").notNull(),
    deltaPercent: numeric("delta_percent", { precision: 8, scale: 2 }),
    monthlySavingsImpact: numeric("monthly_savings_impact", { precision: 10, scale: 2 })
      .default("0.00")
      .notNull(),
    relatedSubscriptionNames: text("related_subscription_names"),
    draftedSubject: text("drafted_subject"),
    draftedEmail: text("drafted_email"),
    status: text("status").default("open").notNull(), // 'open' | 'resolved' | 'dismissed'
    detectedAt: date("detected_at").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("anomalies_user_status_idx").on(table.userId, table.status),
    index("anomalies_sub_id_idx").on(table.subscriptionId),
  ]
);

export const actionDrafts = pgTable(
  "action_drafts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    subscriptionId: uuid("subscription_id")
      .notNull()
      .references(() => subscriptions.id, { onDelete: "cascade" }),
    actionType: text("action_type").notNull(), // 'cancel' | 'refund' | 'downgrade'
    tone: text("tone").default("polite").notNull(), // 'polite' | 'firm' | 'concise'
    recipientEmail: text("recipient_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    engineMode: text("engine_mode").default("deterministic-agent").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("action_drafts_user_id_idx").on(table.userId)]
);

export type User = typeof users.$inferSelect;
export type Subscription = typeof subscriptions.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type Anomaly = typeof anomalies.$inferSelect;
export type UploadBatch = typeof uploadBatches.$inferSelect;
export type ActionDraft = typeof actionDrafts.$inferSelect;
