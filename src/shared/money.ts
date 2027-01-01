/** Dollars in the texts of the server. Small amounts keep what matters: $0.04 and not $0.0. */
export const showUsd = (usd: number): string => `$${usd > 0 && usd < 0.01 ? usd.toFixed(3) : usd.toFixed(2)}`;
