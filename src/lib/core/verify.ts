// Verification Agent (deterministic): AI conclusions are not evidence by themselves.
import type { Evidence, Level } from "./instinct";
import type { Risk } from "./priority";
import { needsApproval } from "./priority";

export interface AiFinding {
  level: Level;
  text: string;
  evidence: string[];
}
export interface VerifiedFinding extends AiFinding {
  verified: boolean;
  note: string | null;
}

const hasValue = (ev: Evidence, k: string) => Object.prototype.hasOwnProperty.call(ev, k) && ev[k] !== null;

export function verifyFindings(findings: AiFinding[], ev: Evidence) {
  let downgraded = 0;
  const out: VerifiedFinding[] = findings.slice(0, 8).map((f) => {
    const valid = f.evidence.filter((k) => hasValue(ev, k));
    if (f.level === "hypothesis") return { ...f, evidence: valid, verified: valid.length > 0, note: null };
    if (valid.length === 0) {
      downgraded++;
      return { ...f, level: "hypothesis" as const, evidence: [], verified: false, note: "Nincs mögötte mérés, ezért csak feltevés." };
    }
    const dropped = f.evidence.length - valid.length;
    return { ...f, evidence: valid, verified: true, note: dropped ? `${dropped} nem létező mérésre hivatkozott, azt kihagytam.` : null };
  });
  return { findings: out, downgraded, passed: downgraded === 0 };
}

export interface ProposedAction {
  type: string;
  from: string | null;
  to: string | null;
  minutes: number | null;
  enabled: boolean | null;
}
export type SafeAction =
  | { type: "set_quiet_hours"; from: string; to: string }
  | { type: "clear_quiet_hours" }
  | { type: "set_leave_after_min"; minutes: number }
  | { type: "set_shift_worker"; enabled: boolean };

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Only low-risk, reversible settings changes may be applied without the owner. */
export function validateActions(actions: ProposedAction[]) {
  const approved: SafeAction[] = [];
  const rejected: { type: string; reason: string }[] = [];
  for (const a of actions.slice(0, 5)) {
    if (approved.length >= 3) {
      rejected.push({ type: a.type, reason: "túl sok művelet egyszerre" });
      continue;
    }
    if (a.type === "set_quiet_hours" && a.from && a.to && HHMM.test(a.from) && HHMM.test(a.to) && a.from !== a.to) approved.push({ type: a.type, from: a.from, to: a.to });
    else if (a.type === "clear_quiet_hours") approved.push({ type: a.type });
    else if (a.type === "set_leave_after_min" && Number.isInteger(a.minutes) && a.minutes != null && a.minutes >= 3 && a.minutes <= 60) approved.push({ type: a.type, minutes: a.minutes });
    else if (a.type === "set_shift_worker" && typeof a.enabled === "boolean") approved.push({ type: a.type, enabled: a.enabled });
    else rejected.push({ type: a.type, reason: "nem engedélyezett vagy hibás művelet" });
  }
  return { approved, rejected };
}

export interface ProposedFollowup {
  title: string;
  why: string;
  risk: Risk;
}
/** Follow-ups stay shallow (no endless self-spawning) and risky ones wait for the owner. */
export function planFollowups(list: ProposedFollowup[], depth: number) {
  if (depth >= 1) return [];
  return list.slice(0, 2).map((f) => ({ ...f, status: needsApproval(f.risk) ? ("needs_approval" as const) : ("queued" as const) }));
}
