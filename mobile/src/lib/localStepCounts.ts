// Opt-in, device-only totals. Never record identifiers, choices, city names,
// screen content, a clock, or an ordered sequence of actions.
const KEY = 'l2t.local-step-counts.v1';
export const stepCounts = { welcome: 5, practice: 3, planner: 4 } as const;
export const actions = ['next', 'back', 'retry', 'exit'] as const;
export type StepGroup = keyof typeof stepCounts;
export type StepAction = typeof actions[number];
type Totals = Record<StepGroup, Record<StepAction, number>[]>;

function sanitize(raw: Partial<Totals> = {}): Totals {
  const totals = {} as Totals;
  for (const group of Object.keys(stepCounts) as StepGroup[]) {
    totals[group] = Array.from({ length: stepCounts[group] }, (_, index) => {
      const row = { next: 0, back: 0, retry: 0, exit: 0 };
      for (const action of actions) {
        const n = raw[group]?.[index]?.[action];
        if (typeof n === 'number' && Number.isSafeInteger(n) && n > 0) row[action] = Math.min(n, 999999);
      }
      return row;
    });
  }
  return totals;
}

export function readStepCounts(): Totals | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) || 'null');
    if (saved?.enabled !== true || !saved.totals || typeof saved.totals !== 'object') return null;
    return sanitize(saved.totals);
  } catch { return null; }
}

function storeTotals(totals: Totals | null): boolean {
  try {
    if (totals) window.localStorage.setItem(KEY, JSON.stringify({ enabled: true, totals }));
    else window.localStorage.removeItem(KEY);
    return true;
  } catch { return false; }
}

export function setStepCountsEnabled(enabled: boolean) {
  return storeTotals(enabled ? readStepCounts() ?? sanitize() : null);
}

// Count explicit actions only. Opening a screen, re-rendering and going to
// the background are never interpreted as a failure or abandonment.
export function countStep(group: StepGroup, index: number, action: StepAction) {
  if (!Object.hasOwn(stepCounts, group) || !Number.isInteger(index) || index < 0 ||
      index >= stepCounts[group] || !actions.includes(action)) return;
  const totals = readStepCounts();
  if (!totals) return;
  totals[group][index][action] = Math.min(999999, totals[group][index][action] + 1);
  storeTotals(totals);
}
