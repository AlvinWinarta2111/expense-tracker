// Dinas (business trip) daily allowance, paid by the office per meal/day earned.
// First and last days often earn fewer meals (e.g. no dinner if the trip ends before dinner time),
// so the payout form counts each part separately. Change the rates here if the office policy changes.
export const ALLOWANCE = {
  breakfast: 35_000,
  lunch: 50_000,
  dinner: 50_000,
  pocket: 40_000, // pocket money, per day
} as const;

export type AllowanceCounts = { breakfast: number; lunch: number; dinner: number; pocket: number };

export function allowanceTotals(c: AllowanceCounts): { meals: number; pocket: number } {
  return {
    meals: c.breakfast * ALLOWANCE.breakfast + c.lunch * ALLOWANCE.lunch + c.dinner * ALLOWANCE.dinner,
    pocket: c.pocket * ALLOWANCE.pocket,
  };
}
