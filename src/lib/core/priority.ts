// Adaptive priority (pure). The SQL claim function adds the same aging on top of `base`.
export type Risk = "low" | "medium" | "high" | "critical";
export type TaskSource = "owner" | "instinct" | "core" | "agent";

export interface PriorityInput {
  severity: number; // 0..3 how bad the problem is
  urgency: number; // 0..3 how soon it matters
  impact?: number; // 0..3 how many people / shows are affected
  uncertainty?: number; // 0..3 how unclear the situation is (more unclear -> worth investigating)
  cost?: number; // 0..3 resource cost of running it
  source: TaskSource;
}

export const AGING_PER_HOUR = 0.5;
export const AGING_CAP_HOURS = 24;

const clamp = (v: number | undefined) => Math.max(0, Math.min(3, Math.round(v ?? 0)));

export function basePriority(i: PriorityInput): number {
  const owner = i.source === "owner" ? 2 : 0;
  return clamp(i.severity) * 3 + clamp(i.urgency) * 2 + clamp(i.impact) + clamp(i.uncertainty) * 0.5 - clamp(i.cost) * 0.5 + owner;
}

/** Mirrors core_claim_task(): waiting tasks slowly rise so nothing starves. */
export function effectivePriority(base: number, ageHours: number): number {
  return base + Math.min(Math.max(ageHours, 0), AGING_CAP_HOURS) * AGING_PER_HOUR;
}

/** Medium risk runs only when pre-approved; high and critical always need the owner. */
export function needsApproval(risk: Risk, preApproved = false): boolean {
  if (risk === "low") return false;
  if (risk === "medium") return !preApproved;
  return true;
}
