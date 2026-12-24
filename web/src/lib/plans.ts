/** Limits per organization, enforced by the database (private.plan_limits). There are no prices here: they are set after the first customer interviews. */
export const PLANS = {
  starter: { seats: 3, transactionsPerMonth: 2_000, agentRunsPerMonth: 100, documentsPerMonth: 100, scenarios: 5 },
  growth: { seats: 10, transactionsPerMonth: 20_000, agentRunsPerMonth: 1_000, documentsPerMonth: 1_000, scenarios: 50 },
  business: { seats: 50, transactionsPerMonth: 200_000, agentRunsPerMonth: 10_000, documentsPerMonth: 10_000, scenarios: 500 },
  enterprise: { seats: Infinity, transactionsPerMonth: Infinity, agentRunsPerMonth: Infinity, documentsPerMonth: Infinity, scenarios: Infinity },
} as const;
export type PlanKey = keyof typeof PLANS;
