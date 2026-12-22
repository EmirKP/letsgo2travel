import type { TripPlanOption, TripCollaborationMember } from "./tripCollaboration";

export type PreparationKind = "pack" | "task";

// The existing group service stores proposals and one confirmation per member.
// Keep a human-readable label for older clients, never put private IDs in notes.
export function preparationDetails(kind: PreparationKind, member: TripCollaborationMember) {
  return `#L2T-${kind} · ${member.name.trim().replace(/\s+/g, " ")}`;
}

export function readPreparation(option: TripPlanOption) {
  if (option.type !== "other" || !option.details) return null;
  const match = /^#L2T-(pack|task) · (.+)$/.exec(option.details);
  return match ? { kind: match[1] as PreparationKind, assignee: match[2] } : null;
}

// The ledger splits integer cents in one trip currency. Convert exactly once,
// rounding half-up, and retain the actual input, rate and quote date on the
// shared receipt so that later market changes never change an existing debt.
export function convertedExpense(title: string, amount: string, source: string, base: string, rate: string, date: string) {
  const input = amount.trim().replace(",", ".");
  const price = rate.trim().replace(",", ".");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(input) || Number(input) <= 0 || Number(input) > 100_000_000 ||
      !/^\d{1,9}(?:\.\d{1,10})?$/.test(price) || Number(price) <= 0 ||
      !/^[A-Z]{3}$/.test(source) || !/^[A-Z]{3}$/.test(base) || source === base) return null;
  const [whole, fraction = ""] = input.split(".");
  const [unit, digits = ""] = price.split(".");
  const cents = BigInt(whole + fraction.padEnd(2, "0"));
  const factor = 10n ** BigInt(digits.length);
  const converted = (cents * BigInt(unit + digits) + factor / 2n) / factor;
  if (converted <= 0n || converted > 10_000_000_000n) return null;
  const stamp = date ? ` · ${date}` : "";
  const receipt = `${title.trim()} · ${input} ${source} × ${price} ${base}${stamp}`;
  return { title: receipt, amount: (Number(converted) / 100).toFixed(2), tooLong: receipt.length > 120 };
}

// Match add_shared_trip_expense: split integer cents after conversion, in UUID order.
export function expenseSharePreview(amount: string, participantIds: string[]) {
  const input = amount.trim().replace(",", ".");
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(input) || !participantIds.length) return null;
  const cents = Math.round(Number(input) * 100);
  if (cents < 1 || cents > 10_000_000_000) return null;
  const ids = [...new Set(participantIds)].sort();
  const remainder = cents % ids.length;
  const each = Math.floor(cents / ids.length);
  return { remainder, shares: ids.map((userId, i) => ({ userId, amount: (each + Number(i < remainder)) / 100 })) };
}
