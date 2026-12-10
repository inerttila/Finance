const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export const CURRENCIES = ["EUR", "USD", "ALL"];

const SUFFIX = { ALL: "L", EUR: "€", USD: "$" };

let displayCurrency = "ALL";
let displayRates = { base: "ALL", rates: { ALL: 1, EUR: null, USD: null }, asOf: null };

export function setMoneyDisplay(currency, rates) {
  displayCurrency = normalizeCurrency(currency, "ALL");
  displayRates = rates || displayRates;
}

export function getDisplayCurrency() {
  return displayCurrency;
}

export function getDisplayRates() {
  return displayRates;
}

export function normalizeCurrency(value, fallback = "ALL") {
  const code = String(value || "").trim().toUpperCase();
  return CURRENCIES.includes(code) ? code : fallback;
}

export function fromAll(amountAll, currency = displayCurrency, rates = displayRates) {
  const code = normalizeCurrency(currency, "ALL");
  const value = Number(amountAll);
  if (!Number.isFinite(value)) return null;
  if (code === "ALL") return Math.round(value);
  const rate = Number(rates?.rates?.[code] ?? rates?.[code]);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(value * rate * 100) / 100;
}

export function toAll(amount, currency = displayCurrency, rates = displayRates) {
  const code = normalizeCurrency(currency, "ALL");
  const value = Number(amount);
  if (!Number.isFinite(value)) return null;
  if (code === "ALL") {
    const rounded = Math.round(value);
    return Number.isInteger(rounded) ? rounded : null;
  }
  const rate = Number(rates?.rates?.[code] ?? rates?.[code]);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(value / rate);
}

function groupInteger(absInt) {
  return String(absInt).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}

export function formatMoney(
  amountAll,
  currency = displayCurrency,
  rates = displayRates,
) {
  const code = normalizeCurrency(currency, "ALL");
  const converted = fromAll(amountAll, code, rates);
  if (converted == null) {
    // Fallback to ALL storage when rates are missing.
    const value = Math.round(Number(amountAll) || 0);
    const sign = value < 0 ? "-" : "";
    return `${sign}${groupInteger(Math.abs(value))} L`;
  }
  const sign = converted < 0 ? "-" : "";
  const abs = Math.abs(converted);
  if (code === "ALL") {
    return `${sign}${groupInteger(Math.round(abs))} ${SUFFIX.ALL}`;
  }
  const fixed = abs.toFixed(2);
  const [whole, frac] = fixed.split(".");
  return `${sign}${groupInteger(whole)}.${frac} ${SUFFIX[code]}`;
}

/** @deprecated Prefer formatMoney; still formats with the active display currency. */
export function lek(amount) {
  return formatMoney(amount);
}

/** Format an amount already expressed in the user’s currency (not stored ALL). */
export function formatUserAmount(amount, currency = displayCurrency) {
  const code = normalizeCurrency(currency, "ALL");
  const value = Number(amount);
  if (!Number.isFinite(value)) return formatMoney(0, code);
  const sign = value < 0 ? "-" : "";
  const abs = Math.abs(value);
  if (code === "ALL") {
    return `${sign}${groupInteger(Math.round(abs))} ${SUFFIX.ALL}`;
  }
  const fixed = abs.toFixed(2);
  const [whole, frac] = fixed.split(".");
  return `${sign}${groupInteger(whole)}.${frac} ${SUFFIX[code]}`;
}

export function moneyInputValue(
  amountAll,
  currency = displayCurrency,
  rates = displayRates,
) {
  const converted = fromAll(amountAll, currency, rates);
  if (converted == null) return "";
  const code = normalizeCurrency(currency, "ALL");
  if (code === "ALL") return String(Math.round(converted));
  return Number.isInteger(converted) ? String(converted) : converted.toFixed(2);
}

export function currencySuffix(currency = displayCurrency) {
  return SUFFIX[normalizeCurrency(currency, "ALL")] || "L";
}

export function formatRateHint(currency = displayCurrency, rates = displayRates) {
  const code = normalizeCurrency(currency, "ALL");
  if (code === "ALL") return "1 ALL = 1 L";
  const rate = Number(rates?.rates?.[code]);
  if (!Number.isFinite(rate) || rate <= 0) return "Rate unavailable";
  const allPerUnit = Math.round(1 / rate);
  return `1 ${code} ≈ ${groupInteger(allPerUnit)} L · 1 L ≈ ${rate.toFixed(5)} ${code}`;
}

export function formatDay(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return `${DAYS[date.getUTCDay()]} ${day} ${MONTHS[month - 1]}`;
}

export function formatMonth(key) {
  const [year, month] = key.split("-").map(Number);
  return `${MONTHS[month - 1]} ${year}`;
}

export function todayIso() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function shiftMonth(key, delta) {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function monthDayBounds(key) {
  const [year, month] = key.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    min: `${key}-01`,
    max: `${key}-${String(last).padStart(2, "0")}`,
    last,
  };
}

export function defaultDateInMonth(key) {
  const today = todayIso();
  if (today.slice(0, 7) === key) return today;
  return `${key}-01`;
}

export function daysInMonth(key) {
  return Number(monthDayBounds(key).max.slice(-2));
}

export function monthPace(
  monthKey,
  income,
  spent,
  remaining,
  transactions,
  today = todayIso(),
  savings = [],
  siteEntries = [],
) {
  const length = daysInMonth(monthKey);
  const todayMonth = today.slice(0, 7);
  let elapsed = 0;
  let daysLeft = length;
  if (todayMonth > monthKey) {
    elapsed = length;
    daysLeft = 0;
  } else if (todayMonth === monthKey) {
    elapsed = Math.min(Number(today.slice(-2)), length);
    daysLeft = length - elapsed + 1;
  }

  const byDay = new Map();
  for (const tx of transactions) {
    byDay.set(tx.spentOn, (byDay.get(tx.spentOn) || 0) + tx.amount);
  }

  const savingsByDay = new Map();
  for (const entry of savings || []) {
    const date = String(entry.date || "");
    if (!date.startsWith(monthKey)) continue;
    const amount = Number(entry.amount) || 0;
    const delta = entry.direction === "out" ? -amount : amount;
    savingsByDay.set(date, (savingsByDay.get(date) || 0) + delta);
  }

  const siteByDay = new Map();
  for (const entry of siteEntries || []) {
    const date = String(entry.date || "");
    if (!date.startsWith(monthKey)) continue;
    siteByDay.set(date, (siteByDay.get(date) || 0) + (Number(entry.amount) || 0));
  }

  const plotUntil = elapsed === 0 ? 0 : elapsed;
  let left = income;
  const points = [];
  // Day 0 = month open (before any day-1 spend), so day 1 can slope instead of a vertical cliff.
  if (plotUntil > 0) {
    points.push({
      day: 0,
      spent: 0,
      moneyIn: 0,
      left,
      open: true,
      weekend: false,
    });
  }
  for (let day = 1; day <= plotUntil; day += 1) {
    const iso = `${monthKey}-${String(day).padStart(2, "0")}`;
    const daySpent = byDay.get(iso) || 0;
    const daySavings = savingsByDay.get(iso) || 0;
    const dayMoneyIn = siteByDay.get(iso) || 0;
    left += dayMoneyIn;
    left -= daySpent + daySavings;
    points.push({
      day,
      spent: daySpent + daySavings,
      moneyIn: dayMoneyIn,
      left,
      weekend: isWeekend(iso),
    });
  }

  const avg = elapsed > 0 ? spent / elapsed : 0;
  const safe = daysLeft > 0 ? Math.max(remaining, 0) / daysLeft : 0;
  const runway = avg > 0 ? remaining / avg : null;
  return { length, elapsed, daysLeft, avg, safe, runway, points, closed: daysLeft === 0 };
}

export function formatRunway(days) {
  if (days == null) return "No rate yet";
  if (days < 0) return "Over the net";
  if (days >= 100) return `${Math.round(days)} days`;
  const rounded = Math.round(days * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} days`;
}

export function isWeekend(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const dow = date.getUTCDay();
  return dow === 0 || dow === 6;
}

export function countLines(count) {
  return `${count} ${count === 1 ? "line" : "lines"}`;
}

/** Parse a money input in the active (or given) display currency. Returns the numeric value to send to the API. */
export function parseMoney(value, currency = displayCurrency) {
  const text = String(value ?? "")
    .trim()
    .replace(/\s/g, "")
    .replace(",", ".");
  if (!text) return null;
  const code = normalizeCurrency(currency, "ALL");
  if (code === "ALL") {
    if (!/^\d+$/.test(text)) return null;
    const parsed = Number(text);
    if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 100_000_000) {
      return null;
    }
    return parsed;
  }
  // EUR/USD: up to 2 decimals (string-checked — avoids float traps like 1.10).
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 100_000_000) {
    return null;
  }
  return Math.round(parsed * 100) / 100;
}

export function parseMoneyAllowZero(value, currency = displayCurrency) {
  const text = String(value ?? "")
    .trim()
    .replace(/\s/g, "")
    .replace(",", ".");
  if (!text) return null;
  const parsed = Number(text);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  if (parsed === 0) return 0;
  return parseMoney(value, currency);
}
