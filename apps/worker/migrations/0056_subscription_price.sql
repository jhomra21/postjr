-- The Stripe Price a subscription is on, kept current by the subscription webhooks, so the plan and interval it bills
-- are known without asking Stripe. NULL (every subscription made before plans) and a Price this deployment does not
-- know both mean Starter monthly: the $29 plan (packages/domain/src/billing.ts `choiceOf`).
ALTER TABLE subscription ADD COLUMN price_id TEXT;
