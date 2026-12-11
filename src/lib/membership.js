/** Helpers for the members page price cards. */

/** Parse a display price like "$6" or "48" into a number. */
export function priceAmount(value) {
  const n = Number(String(value ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/** Percent saved by paying yearly instead of 12 monthly payments, rounded. */
export function yearlySavingsPercent(monthlyPrice, yearlyPrice) {
  const billedMonthly = priceAmount(monthlyPrice) * 12;
  if (!billedMonthly) return 0;
  return Math.round(((billedMonthly - priceAmount(yearlyPrice)) / billedMonthly) * 100);
}

/** Recurring plans only. There is no lifetime option. */
export function subscriptionPlans(options = []) {
  return options.filter((option) => option?.cadence === 'month' || option?.cadence === 'year');
}
