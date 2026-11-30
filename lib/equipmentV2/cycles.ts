/**
 * Equipment V2 — payout-cycle weeks + cycle close (fresh rebuild, Phase 1).
 *
 * WEEK RULE — Mohamed's confirmed rule (2026-11-28; audit F8):
 * Weeks run Monday–Sunday.
 * - If a month starts 1–3 days before Monday (Fri/Sat/Sun), those days MERGE
 *   into the first full Mon–Sun week, even if that week is >7 days.
 * - If a month starts 4+ days before Monday (Wed/Thu/Tue/Mon), those days
 *   are week 1 ALONE (ending Sunday), and week 2 starts on the first Monday.
 *
 * The old monthProposal.ts got Friday-start months wrong (it made a 3-day
 * stub week 1); first affected month is January 2027 (Jan 1 is a Friday).
 * This module implements Mohamed's rule exactly.
 *
 * CLOSING-TAIL NOTE: how the LAST week of a month is treated (a trailing
 * partial week stands on its own here) is a pending Mohamed decision — the
 * old code absorbed a <3-day tail into a closing cycle. Nothing here invents
 * a closing rule.
 *
 * CYCLE CLOSE is Mohamed-only (named-approver gate, fail-closed — audit F5).
 */

import { EquipmentV2Error } from './pricing';
import { requireNamedApprover, type Actor, type ApproverConfig } from './liability';

export type MonthWeek = {
  weekNumber: number;
  /** YYYY-MM-DD, inclusive. */
  startDate: string;
  /** YYYY-MM-DD, inclusive. */
  endDate: string;
};

function toIsoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function utcDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month - 1, day));
}

function addDays(d: Date, n: number): Date {
  const c = new Date(d.getTime());
  c.setUTCDate(c.getUTCDate() + n);
  return c;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * Propose the weeks of a month per Mohamed's rule.
 * `month` is 1–12. Weeks are Mon–Sun; the first week follows the merge rule
 * above; later weeks are full Mon–Sun weeks; the month ends with a final
 * partial week when the month does not end on a Sunday.
 */
export function proposeMonthWeeks(year: number, month: number): MonthWeek[] {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new EquipmentV2Error('year must be a valid calendar year');
  }
  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new EquipmentV2Error('month must be 1–12');
  }
  const lastDay = daysInMonth(year, month);
  const first = utcDate(year, month, 1);
  // Day of week of the 1st: 0=Sun .. 6=Sat (UTC). Days until the first Sunday:
  const dow = first.getUTCDay();
  const stubDays = dow === 0 ? 1 : 7 - dow + 1; // 1..7 (Mon start -> 7)
  const weeks: MonthWeek[] = [];
  let weekNumber = 1;
  let weekStart = first;
  if (stubDays <= 3) {
    // Fri/Sat/Sun start: merge the stub into the first full Mon–Sun week.
    const firstSunday = addDays(first, stubDays - 1);
    const end = addDays(firstSunday, 7);
    weeks.push({ weekNumber: weekNumber++, startDate: toIsoDate(weekStart), endDate: toIsoDate(end) });
    weekStart = addDays(end, 1);
  } else {
    // Mon/Tue/Wed/Thu start: stub days are week 1 alone, ending Sunday.
    const end = addDays(first, stubDays - 1);
    weeks.push({ weekNumber: weekNumber++, startDate: toIsoDate(weekStart), endDate: toIsoDate(end) });
    weekStart = addDays(end, 1);
  }
  // Remaining full Mon–Sun weeks, then a final partial week if any days remain.
  while (weekStart.getUTCDate() <= lastDay && weekStart.getUTCMonth() === month - 1) {
    const end = addDays(weekStart, 6);
    const cappedEnd = end.getUTCMonth() === month - 1 ? end : utcDate(year, month, lastDay);
    weeks.push({ weekNumber: weekNumber++, startDate: toIsoDate(weekStart), endDate: toIsoDate(cappedEnd) });
    weekStart = addDays(cappedEnd, 1);
  }
  return weeks;
}

export type CycleCloseInput = {
  cycleId: string;
  status: 'draft' | 'active' | 'finalized';
};

export type ClosedCycle = CycleCloseInput & {
  closedByUserId: string;
  closedAtIso: string;
};

/**
 * Close (finalize) a payout cycle. MOHAMED ONLY — named-approver gate,
 * fail-closed. Throws when the cycle is already finalized or the actor is
 * not Mohamed.
 */
export function closePayoutCycle(
  cycle: CycleCloseInput,
  approver: Actor,
  approverConfig: ApproverConfig,
  nowIso: string = new Date().toISOString(),
): ClosedCycle {
  requireNamedApprover(approver, 'close a payout cycle', approverConfig);
  if (cycle.status === 'finalized') {
    throw new EquipmentV2Error(`cycle ${cycle.cycleId} is already finalized`);
  }
  return { ...cycle, status: 'finalized', closedByUserId: approver.userId, closedAtIso: nowIso };
}
