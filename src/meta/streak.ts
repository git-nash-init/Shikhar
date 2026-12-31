/**
 * The day streak. One finished run counts for its day. Missing a day is covered
 * by a rest day when there is one; otherwise the streak goes on from half.
 *
 * Clocks: small steps back (a flight west, daylight saving) are ignored. A
 * larger step back means that an earlier date was wrong, so the count goes on
 * from the new date, unchanged and unpaid. No date is ever paid twice.
 */
export const STREAK = {
  rewards: [5, 8, 10, 12, 15, 20, 40],
  /** A rest day is earned with every seventh day; at most this many are held. */
  restMax: 2,
  /** A clock this many days behind the last play is taken as corrected. */
  rewindDays: 2,
  /** Paid dates remembered. */
  memory: 60,
} as const;

export interface StreakState {
  count: number;
  best: number;
  rest: number;
  /** Day number of the last run that counted, or -1. */
  last: number;
  paid: number[];
}

export type StreakChange =
  | { kind: 'same' }
  | { kind: 'started' | 'extended' | 'rested' | 'halved'; from: number; /** Before the bonus for open routes. */ stones: number; restUsed: number; restEarned: boolean };

export function emptyStreak(): StreakState {
  return { count: 0, best: 0, rest: 0, last: -1, paid: [] };
}

export function streakReward(count: number): number {
  return STREAK.rewards[(Math.max(1, count) - 1) % STREAK.rewards.length];
}

/** Follows a corrected clock. Changes nothing the player can see. */
export function anchorStreak(s: StreakState, day: number): void {
  if (s.last >= 0 && day < s.last - STREAK.rewindDays) s.last = day;
}

export function creditDay(s: StreakState, day: number): StreakChange {
  if (s.last >= 0 && day <= s.last) {
    anchorStreak(s, day);
    return { kind: 'same' };
  }
  if (s.paid.includes(day)) {
    s.last = day;
    return { kind: 'same' };
  }
  const from = s.count;
  let kind: 'started' | 'extended' | 'rested' | 'halved' = 'started';
  let restUsed = 0;
  if (s.last < 0 || s.count < 1) s.count = 1;
  else {
    const missed = day - s.last - 1;
    if (missed <= s.rest) {
      kind = missed > 0 ? 'rested' : 'extended';
      restUsed = missed;
      s.rest -= missed;
      s.count++;
    } else {
      // However long the absence, it costs the same.
      kind = 'halved';
      s.count = Math.max(1, Math.floor(s.count / 2));
    }
  }
  s.last = day;
  s.best = Math.max(s.best, s.count);
  s.paid.push(day);
  if (s.paid.length > STREAK.memory) s.paid.splice(0, s.paid.length - STREAK.memory);
  const restEarned = kind !== 'halved' && s.count % 7 === 0 && s.rest < STREAK.restMax;
  if (restEarned) s.rest++;
  return { kind, from, stones: streakReward(s.count), restUsed, restEarned };
}

/** What a run finished today would make of the streak; for the camp screen. */
export function previewStreak(s: StreakState, day: number): { playedToday: boolean; next: number; atRisk: boolean } {
  const copy: StreakState = { ...s, paid: [...s.paid] };
  const change = creditDay(copy, day);
  if (change.kind === 'same') return { playedToday: true, next: s.count, atRisk: false };
  return { playedToday: false, next: copy.count, atRisk: change.kind === 'halved' && s.count > 1 };
}
