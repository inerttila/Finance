const CURRENCIES = ["EUR", "USD", "ALL"];
const FRANKFURTER_URL =
  "https://api.frankfurter.dev/v2/rates?base=ALL&quotes=EUR,USD";
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

let cache = null;

export function isCurrency(value) {
  return CURRENCIES.includes(String(value || "").toUpperCase());
}

export function normalizeCurrency(value, fallback = "ALL") {
  const code = String(value || "").trim().toUpperCase();
  return isCurrency(code) ? code : fallback;
}

function emptyRates(asOf = null) {
  return {
    base: "ALL",
    rates: { ALL: 1, EUR: null, USD: null },
    asOf,
  };
}

async function fetchFrankfurterRates() {
  const response = await fetch(FRANKFURTER_URL, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error(`Frankfurter ${response.status}`);
  }
  const payload = await response.json();
  const rows = Array.isArray(payload) ? payload : [];
  const rates = { ALL: 1, EUR: null, USD: null };
  let asOf = null;
  for (const row of rows) {
    const quote = String(row.quote || "").toUpperCase();
    const rate = Number(row.rate);
    if ((quote === "EUR" || quote === "USD") && Number.isFinite(rate) && rate > 0) {
      rates[quote] = rate;
      asOf = row.date || asOf;
    }
  }
  if (rates.EUR == null || rates.USD == null) {
    throw new Error("Frankfurter response missing EUR/USD");
  }
  return { base: "ALL", rates, asOf };
}

export async function getRates({ force = false } = {}) {
  const now = Date.now();
  if (
    !force &&
    cache &&
    now - cache.fetchedAt < CACHE_TTL_MS &&
    cache.rates?.EUR &&
    cache.rates?.USD
  ) {
    return {
      base: cache.base,
      rates: { ...cache.rates },
      asOf: cache.asOf,
    };
  }

  try {
    const fresh = await fetchFrankfurterRates();
    cache = { ...fresh, fetchedAt: now };
    return {
      base: fresh.base,
      rates: { ...fresh.rates },
      asOf: fresh.asOf,
    };
  } catch (error) {
    if (cache?.rates?.EUR && cache?.rates?.USD) {
      return {
        base: cache.base,
        rates: { ...cache.rates },
        asOf: cache.asOf,
        stale: true,
      };
    }
    throw error;
  }
}

/** Convert an amount in `from` currency into integer ALL for storage. */
export function toAll(amount, from, rates) {
  const currency = normalizeCurrency(from, "ALL");
  const value = Number(amount);
  if (!Number.isFinite(value)) return null;
  if (currency === "ALL") {
    const rounded = Math.round(value);
    return Number.isInteger(rounded) ? rounded : null;
  }
  const rate = Number(rates?.rates?.[currency] ?? rates?.[currency]);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(value / rate);
}

/** Convert integer ALL into display units of `to` currency. */
export function fromAll(amountAll, to, rates) {
  const currency = normalizeCurrency(to, "ALL");
  const value = Number(amountAll);
  if (!Number.isFinite(value)) return null;
  if (currency === "ALL") return Math.round(value);
  const rate = Number(rates?.rates?.[currency] ?? rates?.[currency]);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(value * rate * 100) / 100;
}

export function parseUserAmount(value, currency, rates, { allowZero = false } = {}) {
  const text = String(value ?? "")
    .trim()
    .replace(/\s/g, "")
    .replace(",", ".");
  if (!text) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return null;
  if (parsed < 0) return null;
  if (!allowZero && parsed <= 0) return null;
  if (allowZero && parsed === 0) return 0;

  const code = normalizeCurrency(currency, "ALL");
  if (code === "ALL") {
    if (!Number.isInteger(parsed)) return null;
    if (parsed > 100_000_000) return null;
    return parsed;
  }

  // EUR/USD: allow up to 2 decimals in input, convert to ALL.
  const all = toAll(parsed, code, rates);
  if (all == null || all < 0) return null;
  if (!allowZero && all <= 0) return null;
  if (all > 100_000_000) return null;
  return all;
}

export { CURRENCIES, emptyRates };
