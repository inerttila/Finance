import { useEffect, useMemo, useRef, useState } from "react";
import { useHexclaveApp } from "@hexclave/react";
import {
  createCategory,
  createFixedTemplate,
  createSavingsTransfer,
  createUser,
  deleteCategory,
  deleteCurrentUser,
  deleteFixedTemplate,
  deleteTransaction,
  getBootstrap,
  getCategoryDefaults,
  getSession,
  getStoredUserId,
  openNextMonth,
  renameCategory,
  claimEarlyWage,
  saveCurrency,
  saveIncome,
  saveSiteMoney,
  searchTransactions,
  setStoredUserId,
  updateTransaction,
} from "./api.js";
import {
  CURRENCIES,
  countLines,
  currencySuffix,
  daysInMonth,
  defaultDateInMonth,
  formatDay,
  formatMonth,
  formatRateHint,
  formatUserAmount,
  fromAll,
  getDisplayCurrency,
  shiftMonth,
  formatRunway,
  isWeekend,
  lek,
  moneyInputValue,
  monthDayBounds,
  monthPace,
  parseMoney,
  parseMoneyAllowZero,
  setMoneyDisplay,
  toAll,
  todayIso,
} from "./format.js";
import {
  quickCategoriesKey,
  readQuickCategorySlugs,
  writeQuickCategorySlugs,
} from "./lib/quickCategories.js";
import { AddExpenseModal, ScanInvoiceModal } from "./components/AddExpense.jsx";
import { PendingSplitRow, SplitNotifyBell } from "./components/SplitBill.jsx";

const AVATAR_COLORS = [
  "#9c3b2e",
  "#1e6b45",
  "#355c7d",
  "#6a5428",
  "#9a4d6b",
  "#3d5a62",
];

function avatarColor(id) {
  return AVATAR_COLORS[(Number(id) || 0) % AVATAR_COLORS.length];
}

const DEFAULT_HERO_PREFS = {
  showNetLine: true,
  showCarry: true,
  showBar: true,
  showSpentLine: true,
  showBreakdown: true,
  showEditLinks: true,
};

const HERO_PREF_OPTIONS = [
  { key: "showNetLine", label: "Income line", hint: "of X income" },
  {
    key: "showCarry",
    label: "Carry & money in",
    hint: "Extra money still on hand",
  },
  {
    key: "showBar",
    label: "Spend bar",
    hint: "How much of the income is used",
  },
  {
    key: "showSpentLine",
    label: "Spent summary",
    hint: "Total spent across lines",
  },
  {
    key: "showBreakdown",
    label: "Breakdown",
    hint: "Day to day, people, fixed",
  },
  {
    key: "showEditLinks",
    label: "Money in",
    hint: "Add money in on the Home card",
  },
];

const DEFAULT_PULSE_PREFS = {
  showDaysLeft: true,
  showSafeDay: true,
  showAvgDaily: true,
  showRunway: true,
  showPaceVsPlan: false,
  showSpentPct: false,
  showWeekendBurn: false,
  showTodayRoom: false,
  showVsLastMonth: false,
  showFixedLoad: false,
  showInsights: true,
};

const PULSE_PREF_OPTIONS = [
  {
    key: "showDaysLeft",
    label: "Days left",
    hint: "Days still ahead this month.",
  },
  {
    key: "showSafeDay",
    label: "Safe to spend / day",
    hint: "Left ÷ days left. What you can spend each remaining day.",
  },
  {
    key: "showAvgDaily",
    label: "Avg daily spend",
    hint: "(Spent − fixed) ÷ days so far. Day-to-day pace so far.",
  },
  {
    key: "showRunway",
    label: "Runway",
    hint: "Left ÷ avg daily spend. How long what’s left lasts at this pace.",
  },
  {
    key: "showPaceVsPlan",
    label: "Pace vs plan",
    hint: "(Avg daily × days in month) vs income pool. Shows if you’re on track to finish under budget.",
  },
  {
    key: "showSpentPct",
    label: "Spent % of pool",
    hint: "Spent ÷ (income + money-in + carry). How much of the month’s money is used.",
  },
  {
    key: "showWeekendBurn",
    label: "Weekend burn",
    hint: "Weekend spent ÷ weekend days so far. Useful if weekends are the expensive days.",
  },
  {
    key: "showTodayRoom",
    label: "Today’s room",
    hint: "Safe/day − spent today. How much you can still spend today without going over pace.",
  },
  {
    key: "showVsLastMonth",
    label: "Vs last month",
    hint: "This month’s avg/day vs last month’s avg/day. Spending hotter or cooler than last month.",
  },
  {
    key: "showFixedLoad",
    label: "Fixed load",
    hint: "Fixed ÷ pool. Share of the month already locked before day-to-day spending.",
  },
  {
    key: "showInsights",
    label: "Insight lines",
    hint: "Biggest spend, busiest category, and fuel total under Right now.",
  },
];

function formatPct(value) {
  if (!Number.isFinite(value)) return "—";
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

const DEFAULT_SITE_TITLE = "Added money";
const MAX_SITE_MONEY = 100_000_000;

const SAVINGS_CATEGORY = {
  slug: "__savings",
  name: "Savings",
  color: "#221e18",
};

const MONEY_IN_CATEGORY = {
  slug: "__money-in",
  name: "Added money",
  color: "#1e6b45",
};

function normalizeSiteEntry(entry, month) {
  return {
    id: entry.id,
    title: String(entry.title || "").trim() || DEFAULT_SITE_TITLE,
    amount: Number(entry.amount) || 0,
    date: entry.date || defaultDateInMonth(month),
  };
}

function siteEntriesForMonth(entries, month) {
  const key = String(month || "").slice(0, 7);
  return (entries || [])
    .filter((entry) => String(entry.date || "").startsWith(key))
    .map((entry) => normalizeSiteEntry(entry, month));
}

function siteEntriesTotal(entries) {
  return entries.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
}

function draftAddSiteEntry(entries, month, title, amount, date) {
  return [
    ...entries,
    normalizeSiteEntry(
      {
        id: `new-${Date.now()}`,
        title: (title || "").trim() || DEFAULT_SITE_TITLE,
        amount,
        date: date || defaultDateInMonth(month),
      },
      month,
    ),
  ];
}

function draftUpdateSiteEntry(entries, month, entryId, patch) {
  return entries.map((entry) =>
    entry.id === entryId
      ? normalizeSiteEntry(
          {
            ...entry,
            ...patch,
            title:
              patch.title != null
                ? (patch.title || "").trim() || DEFAULT_SITE_TITLE
                : entry.title,
          },
          month,
        )
      : entry,
  );
}

function draftDeleteSiteEntry(entries, entryId) {
  return entries.filter((entry) => entry.id !== entryId);
}

function parseSiteAmount(value) {
  const amount = parseMoney(value);
  if (amount == null || amount <= 0) return null;
  const asAll = toAll(amount);
  if (asAll == null || asAll > MAX_SITE_MONEY) return null;
  return amount;
}

/** Convert stored ALL site entries into user-currency amounts for the replace API. */
function siteEntriesForApi(entries, patchId = null, patch = null) {
  const currency = getDisplayCurrency();
  return (entries || []).map((entry) => {
    if (patchId != null && entry.id === patchId && patch) {
      return {
        title: patch.title,
        amount: patch.amount,
        date: patch.date,
      };
    }
    const display = fromAll(entry.amount);
    if (display == null && currency !== "ALL") {
      // Don't send raw ALL as if it were EUR/USD — that would inflate on save.
      return null;
    }
    return {
      title: entry.title,
      amount: display ?? entry.amount,
      date: entry.date,
    };
  }).filter(Boolean);
}

function normalizeSavingsEntry(entry) {
  return {
    id: entry.id,
    amount: Number(entry.amount) || 0,
    date: entry.date || "",
    direction: entry.direction === "out" ? "out" : "in",
  };
}

function savingsBalance(entries) {
  return entries.reduce((sum, entry) => {
    const amount = Number(entry.amount) || 0;
    return sum + (entry.direction === "out" ? -amount : amount);
  }, 0);
}

function savingsMonthFlow(entries, month) {
  let monthIn = 0;
  let monthOut = 0;
  for (const entry of entries) {
    if (!month || !String(entry.date || "").startsWith(month)) continue;
    const amount = Number(entry.amount) || 0;
    if (entry.direction === "out") monthOut += amount;
    else monthIn += amount;
  }
  return { monthIn, monthOut };
}

function PenIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
      <path
        fill="currentColor"
        d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"
      />
    </svg>
  );
}

function SpinnerIcon({ size = 14 }) {
  return (
    <svg
      className="btn-spinner"
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="9"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.75"
        strokeLinecap="round"
        strokeDasharray="42 60"
      />
    </svg>
  );
}

function BusyLabel({ busy, children }) {
  return (
    <span className={busy ? "btn-label is-busy" : "btn-label"}>
      {busy ? (
        <span className="btn-spinner-wrap" aria-hidden="true">
          <SpinnerIcon />
        </span>
      ) : null}
      <span className="btn-label-text">{children}</span>
    </span>
  );
}

function NoticeToast({ message, onClose, action = null, sticky = false }) {
  useEffect(() => {
    if (!message || sticky) return undefined;
    const id = window.setTimeout(() => onClose(), 4200);
    return () => window.clearTimeout(id);
  }, [message, sticky, onClose]);

  if (!message) return null;

  return (
    <div className="notice-toast" role="alert">
      <p className="notice-toast-copy">{message}</p>
      {action ? <div className="notice-toast-action">{action}</div> : null}
      <button
        type="button"
        className="notice-toast-close"
        aria-label="Dismiss"
        onClick={onClose}
      >
        ×
      </button>
    </div>
  );
}

const GREET_FLAG_KEY = "finance-show-hello";

function markShowHello() {
  try {
    sessionStorage.setItem(GREET_FLAG_KEY, "1");
  } catch {
    /* ignore */
  }
}

function consumeShowHello() {
  try {
    const show = sessionStorage.getItem(GREET_FLAG_KEY) === "1";
    if (show) sessionStorage.removeItem(GREET_FLAG_KEY);
    return show;
  } catch {
    return false;
  }
}

function clearShowHello() {
  try {
    sessionStorage.removeItem(GREET_FLAG_KEY);
  } catch {
    /* ignore */
  }
}

function heroPrefsKey(userId) {
  return `finance-hero-prefs:${userId || "anon"}`;
}

function readHeroPrefs(userId) {
  try {
    const raw = localStorage.getItem(heroPrefsKey(userId));
    if (!raw) return { ...DEFAULT_HERO_PREFS };
    return { ...DEFAULT_HERO_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_HERO_PREFS };
  }
}

function writeHeroPrefs(userId, prefs) {
  localStorage.setItem(heroPrefsKey(userId), JSON.stringify(prefs));
}

function pulsePrefsKey(userId) {
  return `finance-pulse-prefs:${userId || "anon"}`;
}

function readPulsePrefs(userId) {
  try {
    const raw = localStorage.getItem(pulsePrefsKey(userId));
    if (!raw) return { ...DEFAULT_PULSE_PREFS };
    return { ...DEFAULT_PULSE_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PULSE_PREFS };
  }
}

function writePulsePrefs(userId, prefs) {
  localStorage.setItem(pulsePrefsKey(userId), JSON.stringify(prefs));
}

const OBSOLETE_LOCAL_PREFIXES = [
  "finance-savings:",
  "finance-savings-migrated:",
  "finance-site-entries:",
];

function isObsoleteLocalKey(key) {
  return OBSOLETE_LOCAL_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/** Drop old browser-only money data that now lives on the server. */
function purgeObsoleteLocalData() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && isObsoleteLocalKey(key)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

function clearFinanceLocalData(userId) {
  const id = userId || "anon";
  const exact = new Set([
    heroPrefsKey(id),
    pulsePrefsKey(id),
    quickCategoriesKey(id),
    `finance-pie-open:${id}`,
    `finance-categories-open:${id}`,
  ]);
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (exact.has(key) || isObsoleteLocalKey(key)) keys.push(key);
    }
    for (const key of keys) localStorage.removeItem(key);
    if (
      String(localStorage.getItem("finance-user-id") || "") ===
      String(userId || "")
    ) {
      localStorage.removeItem("finance-user-id");
    }
  } catch {
    /* ignore */
  }
}

function TabTitle({ title, copy, action }) {
  return (
    <header className="tab-hero" key={title}>
      <div className="tab-hero-row">
        <h1 className="tab-title">
          {title.split(" ").map((word, index) => (
            <span
              key={`${title}-${word}`}
              className="auth-word"
              style={{ animationDelay: `${120 + index * 90}ms` }}
            >
              {word}
            </span>
          ))}
        </h1>
        {action}
      </div>
      {copy ? <p className="hint tab-copy">{copy}</p> : null}
    </header>
  );
}

export default function App() {
  const hexclave = useHexclaveApp();
  // Prefer getUser over useUser so auth never re-suspends the tree (that
  // remount was flashing the ledger on every API/token touch).
  const [authUser, setAuthUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [users, setUsers] = useState(null);
  const [userId, setUserId] = useState(() => getStoredUserId());
  const [screen, setScreen] = useState("boot");
  const [month, setMonth] = useState("");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [addTarget, setAddTarget] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [loadId, setLoadId] = useState(0);
  const [welcomeName, setWelcomeName] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [accountAction, setAccountAction] = useState("");
  const [bootReady, setBootReady] = useState(false);
  const [appTab, setAppTab] = useState("home");
  const [heroPrefs, setHeroPrefs] = useState(() =>
    readHeroPrefs(getStoredUserId()),
  );
  const [pulsePrefs, setPulsePrefs] = useState(() =>
    readPulsePrefs(getStoredUserId()),
  );

  const currentUser =
    users?.find((user) => user.id === userId) || data?.user || null;

  useEffect(() => {
    let cancelled = false;
    hexclave.getUser({ includeRestricted: true }).then((user) => {
      if (cancelled) return;
      if (user?.isRestricted) {
        void hexclave.redirectToOnboarding({ replace: true });
        return;
      }
      setAuthUser(user);
      setAuthReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [hexclave]);

  useEffect(() => {
    if (screen === "app" && currentUser?.name) {
      document.title = `${currentUser.name} · Net`;
    } else {
      document.title = "Net · monthly spending";
    }
  }, [screen, currentUser?.name]);

  useEffect(() => {
    if (!authReady) return undefined;

    if (!authUser) {
      setUsers(null);
      setUserId(null);
      setStoredUserId(null);
      setData(null);
      setMonth("");
      setScreen("auth");
      markShowHello();
      return undefined;
    }

    let cancelled = false;
    getSession()
      .then((payload) => {
        if (cancelled) return;
        applyMoneyMeta(payload);
        const ledgerUser = payload.user || null;
        setUsers(ledgerUser ? [ledgerUser] : []);
        if (ledgerUser) {
          setStoredUserId(ledgerUser.id);
          setUserId(ledgerUser.id);
          // Sign-in redirects reload the page — sessionStorage keeps the greet flag.
          if (consumeShowHello()) {
            setWelcomeName(ledgerUser.name);
            setScreen("hello");
          } else {
            setScreen("app");
          }
        } else {
          setStoredUserId(null);
          setUserId(null);
          setMoneyDisplay(payload.currency || "EUR", payload.rates);
          setScreen("start");
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message);
          setScreen("start");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [authReady, authUser?.id]);

  const dataRef = useRef(data);
  dataRef.current = data;
  const fetchedLoadIdRef = useRef(-1);

  useEffect(() => {
    // Prefetch while Hello plays so the ledger is ready when it finishes.
    if ((screen !== "app" && screen !== "hello") || !userId) return undefined;

    const current = dataRef.current;
    const forceReload = loadId !== fetchedLoadIdRef.current;
    // Only skip when we already have this exact user+month loaded.
    // Month is always set after a successful fetch/applyPayload, so empty
    // month means we still need to resolve the open month from the API.
    const alreadyLoaded =
      Boolean(month) && current?.user?.id === userId && current.month === month;

    if (!forceReload && alreadyLoaded) {
      setError("");
      return undefined;
    }

    let cancelled = false;
    getBootstrap(month)
      .then((payload) => {
        if (cancelled) return;
        applyMoneyMeta(payload);
        setData(payload);
        setError("");
        // Only resolve the initial empty month. Never override a user-selected month
        // (e.g. viewing a past month, then retrying a failed load).
        if (!month && payload.month) setMonth(payload.month);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err.message);
        if (/sign in|create your ledger|user is gone/i.test(err.message)) {
          setStoredUserId(null);
          setUserId(null);
          setScreen(/sign in/i.test(err.message) ? "auth" : "start");
        }
      })
      .finally(() => {
        if (cancelled) return;
        // Mark this loadId handled on success or error so forceReload stays
        // accurate. Leave it unchanged on cancel so a replacement effect with
        // the same loadId can still fetch when data is missing.
        fetchedLoadIdRef.current = loadId;
      });
    return () => {
      cancelled = true;
    };
  }, [screen, userId, month, loadId]);

  function applyMoneyMeta(payload) {
    if (!payload) return;
    const currency = payload.currency || payload.user?.currency;
    if (currency || payload.rates) {
      setMoneyDisplay(currency, payload.rates);
    }
  }

  function applyPayload(payload) {
    applyMoneyMeta(payload);
    setData(payload);
    if (payload.month !== month) setMonth(payload.month);
  }

  async function onCreateUser(name, net, categories, currency = "EUR") {
    const payload = await createUser(name, net, categories, currency);
    applyMoneyMeta(payload);
    setUsers(payload.users);
    setStoredUserId(payload.user.id);
    setUserId(payload.user.id);
    setMonth(payload.ledger?.month || "");
    setData(payload.ledger);
    setError("");
    clearShowHello();
    setWelcomeName(payload.user.name);
    setScreen("hello");
  }

  function finishWelcome() {
    setWelcomeName("");
    clearShowHello();
    setScreen("app");
  }

  async function onSignIn() {
    setAuthBusy(true);
    setError("");
    markShowHello();
    try {
      await hexclave.redirectToSignIn();
    } catch (err) {
      setError(
        err.humanReadableMessage || err.message || "Could not open sign in.",
      );
      setAuthBusy(false);
    }
  }

  async function onSignUp() {
    setAuthBusy(true);
    setError("");
    markShowHello();
    try {
      await hexclave.redirectToSignUp();
    } catch (err) {
      setError(
        err.humanReadableMessage || err.message || "Could not open sign up.",
      );
      setAuthBusy(false);
    }
  }

  async function onSignOut() {
    setAccountAction("signOut");
    setAuthBusy(true);
    setError("");
    try {
      await authUser.signOut();
      markShowHello();
      setAuthUser(null);
      setStoredUserId(null);
      setUserId(null);
      setUsers(null);
      setData(null);
      setMonth("");
      setScreen("auth");
    } catch (err) {
      setError(
        err.humanReadableMessage || err.message || "Could not sign out.",
      );
    } finally {
      setAuthBusy(false);
      setAccountAction("");
    }
  }

  useEffect(() => {
    setHeroPrefs(readHeroPrefs(userId));
    setPulsePrefs(readPulsePrefs(userId));
  }, [userId]);

  function updateHeroPref(key, value) {
    setHeroPrefs((current) => {
      const next = { ...current, [key]: value };
      writeHeroPrefs(userId, next);
      return next;
    });
  }

  function updatePulsePref(key, value) {
    setPulsePrefs((current) => {
      const next = { ...current, [key]: value };
      writePulsePrefs(userId, next);
      return next;
    });
  }

  async function onAccountSettings() {
    setAccountAction("settings");
    setAuthBusy(true);
    setError("");
    try {
      await hexclave.redirectToAccountSettings();
    } catch (err) {
      setError(
        err.humanReadableMessage ||
          err.message ||
          "Could not open account settings.",
      );
      setAuthBusy(false);
      setAccountAction("");
    }
  }

  const filtered = useMemo(() => {
    if (!data) return [];
    const needle = query.trim().toLowerCase();
    return data.transactions
      .filter((tx) => {
        if (category !== "all" && tx.category !== category) return false;
        if (!needle) return true;
        return String(tx.description || "")
          .toLowerCase()
          .includes(needle);
      })
      .slice()
      .sort((a, b) => {
        if (a.spentOn !== b.spentOn) return b.spentOn.localeCompare(a.spentOn);
        return b.id - a.id;
      });
  }, [data, category, query]);

  const groups = useMemo(() => {
    const next = [];
    for (const tx of filtered) {
      const last = next[next.length - 1];
      if (!last || last.date !== tx.spentOn) {
        next.push({ date: tx.spentOn, items: [tx], total: tx.amount });
      } else {
        last.items.push(tx);
        last.total += tx.amount;
      }
    }
    return next;
  }, [filtered]);

  const filtersOn = category !== "all" || query.trim() !== "";

  const allSiteEntries = useMemo(
    () =>
      (data?.siteEntries || []).map((entry) =>
        normalizeSiteEntry(entry, data?.month),
      ),
    [data?.siteEntries, data?.month],
  );

  const siteEntries = useMemo(() => {
    if (!data) return [];
    return siteEntriesForMonth(allSiteEntries, data.month);
  }, [allSiteEntries, data]);

  const savingsEntries = useMemo(
    () => (data?.savings || []).map(normalizeSavingsEntry),
    [data?.savings],
  );

  useEffect(() => {
    purgeObsoleteLocalData();
  }, []);

  const savingsFlow = useMemo(
    () => savingsMonthFlow(savingsEntries, data?.month),
    [savingsEntries, data?.month],
  );

  const savingsTotal = useMemo(
    () => Math.max(0, savingsBalance(savingsEntries)),
    [savingsEntries],
  );

  const savingsMonthDeposits = useMemo(() => {
    if (!data?.month) return [];
    return savingsEntries.filter(
      (entry) =>
        entry.direction !== "out" &&
        String(entry.date || "").startsWith(data.month),
    );
  }, [savingsEntries, data?.month]);

  const savingsMonthTotal = useMemo(
    () =>
      savingsMonthDeposits.reduce(
        (sum, entry) => sum + (Number(entry.amount) || 0),
        0,
      ),
    [savingsMonthDeposits],
  );

  // Net still in savings this month (deposits minus withdrawals).
  const savingsMonthNet = Math.max(
    0,
    savingsFlow.monthIn - savingsFlow.monthOut,
  );

  const displayCategories = useMemo(() => {
    if (!data) return [];
    const base = data.categories.map((item) => ({ ...item }));
    // Only show Savings when something is still in savings for this month.
    if (savingsMonthNet > 0) {
      base.push({
        ...SAVINGS_CATEGORY,
        total: savingsMonthNet,
        count: savingsMonthDeposits.length,
      });
    }
    return base;
  }, [data, savingsMonthNet, savingsMonthDeposits.length]);

  const categorySpent = (data?.spent || 0) + savingsMonthNet;

  const effectiveRemaining = data
    ? data.remaining - savingsFlow.monthIn + savingsFlow.monthOut
    : 0;

  const savingsOnly = category === SAVINGS_CATEGORY.slug;

  const pendingSplits = data?.pendingSplits || [];

  const ledgerDays = useMemo(() => {
    const byDate = new Map();
    for (const group of groups) {
      byDate.set(group.date, {
        date: group.date,
        items: group.items,
        moneyIn: [],
        savingsIn: [],
        pendingSplits: [],
        total: group.total,
      });
    }
    const showExtras = !filtersOn || savingsOnly;
    if (showExtras) {
      if (!savingsOnly) {
        for (const entry of siteEntries) {
          const date = entry.date || defaultDateInMonth(data?.month);
          let day = byDate.get(date);
          if (!day) {
            day = {
              date,
              items: [],
              moneyIn: [],
              savingsIn: [],
              pendingSplits: [],
              total: 0,
            };
            byDate.set(date, day);
          }
          day.moneyIn.push(entry);
        }
      }
      for (const entry of savingsEntries) {
        const date = entry.date || defaultDateInMonth(data?.month);
        if (data?.month && !String(date).startsWith(data.month)) continue;
        if (savingsOnly && entry.direction === "out") continue;
        let day = byDate.get(date);
        if (!day) {
          day = {
            date,
            items: [],
            moneyIn: [],
            savingsIn: [],
            pendingSplits: [],
            total: 0,
          };
          byDate.set(date, day);
        }
        if (entry.direction === "out") {
          day.moneyIn.push({
            ...entry,
            title: "From savings",
            kind: "savings-out",
          });
        } else {
          day.savingsIn.push(entry);
          day.total += Number(entry.amount) || 0;
        }
      }
    }
    if (!savingsOnly) {
      for (const split of pendingSplits) {
        const date = split.spentOn;
        if (data?.month && !String(date).startsWith(data.month)) continue;
        if (category !== "all" && split.category !== category) continue;
        let day = byDate.get(date);
        if (!day) {
          day = {
            date,
            items: [],
            moneyIn: [],
            savingsIn: [],
            pendingSplits: [],
            total: 0,
          };
          byDate.set(date, day);
        }
        day.pendingSplits.push(split);
      }
    }
    return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [
    groups,
    siteEntries,
    savingsEntries,
    pendingSplits,
    filtersOn,
    savingsOnly,
    category,
    data?.month,
  ]);

  const visibleSpent = savingsOnly
    ? savingsMonthTotal
    : filtered.reduce((sum, tx) => sum + tx.amount, 0);

  async function onFixedChange(tx, fixed) {
    try {
      applyPayload(await updateTransaction(tx.id, { fixed }));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  async function onCategoryChange(tx, slug) {
    if (slug === tx.category) return;
    try {
      applyPayload(await updateTransaction(tx.id, { category: slug }));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  function clearFilters() {
    setCategory("all");
    setQuery("");
  }

  function showMonth(key) {
    if (key === month) return;
    setAddTarget(null);
    setEditingId(null);
    clearFilters();
    setData(null);
    setMonth(key);
  }

  function selectAppTab(id) {
    setAppTab(id);
    // Home / Config always show the open month. Past months are for Expenses.
    if (
      (id === "home" || id === "config") &&
      data?.closed &&
      data.openMonth &&
      data.openMonth !== month
    ) {
      showMonth(data.openMonth);
    }
  }

  async function startAdd(target) {
    if (addTarget === target) {
      setAddTarget(null);
      return;
    }
    if (target === "past") {
      setAddTarget(target);
      return;
    }
    if (target === "open" && data) {
      const todayMonth = todayIso().slice(0, 7);
      if (todayMonth > data.openMonth) {
        try {
          const payload = await openNextMonth();
          clearFilters();
          applyPayload(payload);
          setError("");
        } catch (err) {
          setError(err.message);
          return;
        }
      } else if (data.closed) {
        setData(null);
        setMonth(data.openMonth);
        clearFilters();
      }
    }
    setAddTarget(target);
  }

  const openMonthKey = data && !data.closed ? data.openMonth : "";
  const monthAdvanceRef = useRef("");

  useEffect(() => {
    if (screen !== "app" || !openMonthKey) return undefined;
    const todayMonth = todayIso().slice(0, 7);
    if (todayMonth <= openMonthKey) return undefined;
    if (monthAdvanceRef.current === openMonthKey) return undefined;
    monthAdvanceRef.current = openMonthKey;

    let cancelled = false;
    (async () => {
      try {
        const payload = await openNextMonth();
        if (cancelled) return;
        clearFilters();
        setAddTarget(null);
        applyPayload(payload);
        setError("");
      } catch (err) {
        if (!cancelled) {
          monthAdvanceRef.current = "";
          setError(err.message);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [screen, openMonthKey]);

  if (
    !bootReady ||
    screen === "boot" ||
    (screen === "app" && !data && !error)
  ) {
    return <BootScreen onReady={() => setBootReady(true)} />;
  }

  if (screen === "auth") {
    return (
      <div className="page">
        <NoticeToast message={error} onClose={() => setError("")} />
        <AuthGate busy={authBusy} onSignIn={onSignIn} onSignUp={onSignUp} />
      </div>
    );
  }

  if (screen === "hello") {
    return (
      <div className="page">
        <HelloScreen name={welcomeName} onDone={finishWelcome} />
      </div>
    );
  }

  if (screen === "start" || screen === "create") {
    return (
      <div className="page">
        <NoticeToast message={error} onClose={() => setError("")} />
        <StartPage
          mode={screen === "create" ? "create" : "start"}
          defaultName={authUser?.displayName || ""}
          onCancel={
            screen === "create"
              ? () => setScreen(userId ? "app" : "start")
              : null
          }
          onCreated={onCreateUser}
          onSignOut={onSignOut}
        />
      </div>
    );
  }

  if (!data && !error) {
    return <BootScreen onReady={() => setBootReady(true)} />;
  }

  const canAdd = data && (!data.closed || data.month === data.pastMonth);

  return (
    <div className="page page-app">
      <header className={data?.closed ? "top top-past" : "top"}>
        <div className="top-left">
          {currentUser && (
            <UserBadge
              user={currentUser}
              profileImageUrl={authUser?.profileImageUrl || null}
            />
          )}
          <div className="brand">
            <img
              className="brand-mark"
              src="/net-mark.svg"
              width="72"
              height="54"
              alt="Net"
            />
          </div>
        </div>

        <nav className="app-nav" aria-label="Main">
          {[
            {
              id: "home",
              label: "Home",
              tone: "home",
              icon: (
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="M12 3.2 3.5 10.4V21h6.2v-6.2h4.6V21h6.2V10.4L12 3.2zm0 2.5 6.3 5.3V19h-2.6v-6.2H8.3V19H5.7v-8L12 5.7z"
                  />
                </svg>
              ),
            },
            {
              id: "expenses",
              label: "Expenses",
              tone: "expenses",
              icon: (
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zm0 2v14h14V5H5zm3 3h8v2H8V8zm0 4h8v2H8v-2zm0 4h5v2H8v-2z"
                  />
                </svg>
              ),
            },
            {
              id: "search",
              label: "Search",
              tone: "search",
              icon: (
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="M10 3a7 7 0 0 1 5.5 11.2l4.2 4.1-1.4 1.4-4.1-4.2A7 7 0 1 1 10 3zm0 2a5 5 0 1 0 0 10 5 5 0 0 0 0-10z"
                  />
                </svg>
              ),
            },
            {
              id: "config",
              label: "Config",
              tone: "config",
              icon: (
                <svg
                  viewBox="0 0 24 24"
                  width="22"
                  height="22"
                  aria-hidden="true"
                >
                  <path
                    fill="currentColor"
                    d="M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.2 7.2 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.59.22-1.13.54-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.71 8.84a.5.5 0 0 0 .12.64l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.13.23.4.32.64.22l2.39-.96c.5.4 1.04.72 1.63.94l.36 2.54c.05.24.26.42.5.42h3.84c.24 0 .45-.18.5-.42l.36-2.54c.59-.22 1.13-.54 1.63-.94l2.39.96c.23.1.51 0 .64-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58zM12 15.5A3.5 3.5 0 1 1 12 8.5a3.5 3.5 0 0 1 0 7z"
                  />
                </svg>
              ),
            },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={
                appTab === tab.id
                  ? `app-nav-item on tone-${tab.tone}`
                  : `app-nav-item tone-${tab.tone}`
              }
              aria-label={tab.label}
              aria-current={appTab === tab.id ? "page" : undefined}
              onClick={() => selectAppTab(tab.id)}
            >
              <span className="app-nav-icon">{tab.icon}</span>
              <span className="app-nav-label">{tab.label}</span>
            </button>
          ))}
        </nav>

        <div className="top-actions">
          {canAdd && (
            <button
              type="button"
              className="icon-btn"
              aria-label="Scan fiscal QR"
              onClick={() => setScanOpen(true)}
            >
              <svg
                viewBox="0 0 24 24"
                width="18"
                height="18"
                aria-hidden="true"
              >
                <path
                  fill="currentColor"
                  d="M3 3h7v2H5v5H3V3zm11 0h7v7h-2V5h-5V3zM3 14h2v5h5v2H3v-7zm16 0h2v7h-7v-2h5v-5zM7 7h4v4H7V7zm6 0h4v4h-4V7zM7 13h4v4H7v-4zm6 3h1v1h-1v-1zm2-3h1v1h-1v-1zm0 2h1v1h-1v-1zm2-2h1v4h-1v-4z"
                />
              </svg>
            </button>
          )}
          {data ? (
            <SplitNotifyBell
              inbox={data.splitInbox || []}
              onAccepted={(payload) => {
                applyPayload(payload);
                setError("");
              }}
              onError={setError}
            />
          ) : null}
          <p className="month-label month-label-inline">
            {data
              ? formatMonth(data.month)
              : month
                ? formatMonth(month)
                : "Loading"}
            {data?.closed ? " · past" : ""}
          </p>
          {data?.closed ? (
            <button
              type="button"
              className="btn top-this-month"
              onClick={() => showMonth(data.openMonth)}
            >
              This month
            </button>
          ) : null}
          {canAdd && appTab !== "config" && appTab !== "search" && (
            <button
              type="button"
              className="btn primary add-expense-top"
              aria-label={addTarget ? "Close" : "Add expense"}
              onClick={() => startAdd(data.closed ? "past" : "open")}
            >
              {addTarget ? "×" : "+"}
            </button>
          )}
        </div>

        {data?.closed && (
          <div className="top-month-bar">
            <p className="month-label">{formatMonth(data.month)} · past</p>
            <button
              type="button"
              className="btn"
              onClick={() => showMonth(data.openMonth)}
            >
              This month
            </button>
          </div>
        )}
      </header>

      <NoticeToast
        message={error}
        sticky={!data}
        onClose={() => setError("")}
        action={
          !data ? (
            <button
              type="button"
              className="texty"
              onClick={() => setLoadId((value) => value + 1)}
            >
              Retry
            </button>
          ) : null
        }
      />

      {data && appTab === "home" && (
        <section className="tab-panel">
          <TabTitle
            title="Home"
            copy="What’s left this month, and how the days are going."
            action={
              canAdd ? (
                <button
                  type="button"
                  className="btn primary add-expense-desk"
                  onClick={() => startAdd(data.closed ? "past" : "open")}
                >
                  {addTarget ? "Close" : "Add expense"}
                </button>
              ) : null
            }
          />
          <Hero
            data={data}
            userId={userId}
            prefs={heroPrefs}
            remaining={effectiveRemaining}
            spentExtra={savingsFlow.monthIn - savingsFlow.monthOut}
            onSaved={applyPayload}
            onError={setError}
          />
          <MonthPulse
            data={data}
            remaining={effectiveRemaining}
            savingsEntries={savingsEntries}
            prefs={pulsePrefs}
          />
          {pulsePrefs.showInsights && data.insights.length > 0 && (
            <ul className="insights">
              {data.insights.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <div className="home-aside">
            <div className="split-stats">
              <div>
                <span>Weekdays</span>
                <strong className="figure">{lek(data.weekday)}</strong>
              </div>
              <div>
                <span>Weekends</span>
                <strong className="figure">{lek(data.weekend)}</strong>
              </div>
            </div>
            <CategoryPie
              userId={userId}
              categories={displayCategories}
              spent={categorySpent}
              active={category}
              onSelect={(slug) =>
                setCategory((current) => (current === slug ? "all" : slug))
              }
            />
          </div>
        </section>
      )}

      {data && appTab === "expenses" && (
        <section className="tab-panel">
          <TabTitle
            title="Expenses"
            copy="Every line this month. Filter, search, or open a past month."
          />
          <div className="layout">
            <aside className="rail">
              <MonthList data={data} onOpen={showMonth} />
              <CategoryPie
                userId={userId}
                categories={displayCategories}
                spent={categorySpent}
                active={category}
                showLegend={false}
                onSelect={(slug) =>
                  setCategory((current) => (current === slug ? "all" : slug))
                }
              />
              <CategoriesRail
                userId={userId}
                categories={displayCategories}
                spent={categorySpent}
                active={category}
                onSelect={(slug) =>
                  setCategory((current) => (current === slug ? "all" : slug))
                }
              />
            </aside>

            <section className="ledger">
              <div className="ledger-head">
                <div>
                  <h2>Ledger</h2>
                  <p>
                    {savingsOnly
                      ? `${countLines(savingsMonthDeposits.length)} · ${lek(visibleSpent)}`
                      : filtersOn
                        ? `${countLines(filtered.length)} · ${lek(visibleSpent)}`
                        : `${countLines(data.count)} · ${lek(data.spent)}`}
                  </p>
                </div>
                <div className="ledger-tools">
                  <input
                    type="search"
                    value={query}
                    placeholder="Search kafe, naft…"
                    aria-label="Search expenses"
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  {filtersOn && (
                    <button
                      type="button"
                      className="btn"
                      onClick={clearFilters}
                    >
                      Clear
                    </button>
                  )}
                  {canAdd && (
                    <button
                      type="button"
                      className="btn primary add-expense-ledger"
                      onClick={() => startAdd(data.closed ? "past" : "open")}
                    >
                      {addTarget ? "Close" : "Add expense"}
                    </button>
                  )}
                </div>
              </div>

              {data.closed && data.month === data.pastMonth && (
                <p className="closed-note">
                  {formatMonth(data.month)} is the past month. A line you add
                  here stays in {formatMonth(data.month)}.
                </p>
              )}
              {data.closed && data.month !== data.pastMonth && (
                <p className="closed-note">
                  {formatMonth(data.month)} is only in the list.
                  {data.pastMonth
                    ? ` You can still add a line to ${formatMonth(data.pastMonth)}.`
                    : ""}
                </p>
              )}

              {ledgerDays.length === 0 && (
                <p className="empty">
                  {data.closed
                    ? "Nothing in this month."
                    : "Nothing in this month yet. A line you add stays here."}
                </p>
              )}

              {ledgerDays.map((day) => (
                <section key={day.date} className="day-group">
                  <header className="day">
                    <h3>
                      {formatDay(day.date)}
                      {isWeekend(day.date) && <span>weekend</span>}
                    </h3>
                    <strong className="figure">{lek(day.total)}</strong>
                  </header>
                  {day.moneyIn.map((entry) =>
                    entry.kind === "savings-out" ? (
                      <SavingsLedgerRow
                        key={`savings-out-${entry.id}`}
                        entry={entry}
                        direction="out"
                      />
                    ) : (
                      <MoneyInRow
                        key={entry.id}
                        entry={entry}
                        month={data.month}
                        monthEntries={siteEntries}
                        editing={editingId === `money-in:${entry.id}`}
                        onEdit={() => setEditingId(`money-in:${entry.id}`)}
                        onCancel={() => setEditingId(null)}
                        onSaved={(payload) => {
                          applyPayload(payload);
                          setEditingId(null);
                        }}
                        onError={setError}
                      />
                    ),
                  )}
                  {day.savingsIn.map((entry) => (
                    <SavingsLedgerRow
                      key={`savings-in-${entry.id}`}
                      entry={entry}
                      direction="in"
                    />
                  ))}
                  {(day.pendingSplits || []).map((split) => (
                    <PendingSplitRow
                      key={`pending-split-${split.groupId || split.id}`}
                      split={split}
                      categories={data.categories}
                    />
                  ))}
                  {day.items.map((tx) => (
                    <TransactionRow
                      key={tx.id}
                      tx={tx}
                      categories={data.categories}
                      editing={editingId === tx.id}
                      onEdit={() => setEditingId(tx.id)}
                      onCancel={() => setEditingId(null)}
                      onCategory={(slug) => onCategoryChange(tx, slug)}
                      onFixed={(fixed) => onFixedChange(tx, fixed)}
                      onSaved={(payload) => {
                        applyPayload(payload);
                        setEditingId(null);
                      }}
                      onError={setError}
                    />
                  ))}
                </section>
              ))}
            </section>
          </div>
          <p className="footnote">
            You can correct a date, an amount, or a category on any line.
            Starting a new month clears this page and keeps the old one in Past
            months.
          </p>
        </section>
      )}

      {data && appTab === "search" && (
        <section className="tab-panel">
          <TabTitle
            title="Search"
            copy="Find spending by amount or name across every month."
          />
          <SearchPanel
            userId={userId}
            categories={data.categories}
            monthList={data.monthList || []}
            savingsEntries={savingsEntries}
            siteEntries={allSiteEntries}
            onOpenMonth={(monthKey) => {
              showMonth(monthKey);
              setAppTab("expenses");
            }}
            onError={setError}
          />
        </section>
      )}

      {data && appTab === "config" && (
        <section className="tab-panel">
          <TabTitle
            title="Config"
            copy="Tune Home cards, rename categories, account settings, or remove this ledger."
          />
          <ConfigPanel
            user={currentUser || data.user}
            userId={userId}
            categories={data.categories}
            month={data.month}
            income={data.income}
            nextIncome={data.nextIncome}
            earlyWage={data.earlyWage || 0}
            canClaimEarlyWage={Boolean(data.canClaimEarlyWage)}
            closed={Boolean(data.closed)}
            remaining={effectiveRemaining}
            currency={data.currency || data.user?.currency || "ALL"}
            rates={data.rates}
            heroPrefs={heroPrefs}
            pulsePrefs={pulsePrefs}
            savingsEntries={savingsEntries}
            fixedTemplates={data.fixedTemplates || []}
            accountBusy={authBusy}
            accountAction={accountAction}
            onAccountSettings={onAccountSettings}
            onSignOut={onSignOut}
            onSavingsChange={applyPayload}
            onHeroPref={updateHeroPref}
            onPulsePref={updatePulsePref}
            onSaved={(payload) => {
              applyPayload(payload);
              if (payload?.user) {
                setUsers((list) => {
                  if (!list?.length) return [payload.user];
                  return list.map((item) =>
                    item.id === payload.user.id ? payload.user : item,
                  );
                });
              }
              setError("");
            }}
            onDeleted={async () => {
              const deletedUserId = userId;
              clearFinanceLocalData(deletedUserId);
              setUsers([]);
              setStoredUserId(null);
              setUserId(null);
              setMonth("");
              setData(null);
              setAddTarget(null);
              setEditingId(null);
              clearFilters();
              setError("");
              setAuthBusy(true);
              try {
                if (authUser && typeof authUser.delete === "function") {
                  await authUser.delete();
                } else if (authUser) {
                  await authUser.signOut();
                }
              } catch (err) {
                setError(
                  err.humanReadableMessage ||
                    err.message ||
                    "Ledger removed, but the Hexclave account could not be deleted.",
                );
              } finally {
                markShowHello();
                setAuthUser(null);
                setAuthBusy(false);
                setScreen("auth");
              }
            }}
            onError={setError}
          />
        </section>
      )}

      {addTarget && data && (
        <AddExpenseModal
          key={`${addTarget}-${data.month}`}
          userId={userId}
          categories={data.categories}
          monthKey={addTarget === "past" ? data.month : data.openMonth}
          onClose={() => setAddTarget(null)}
          onSaved={(payload) => {
            applyPayload(payload);
          }}
          onError={setError}
        />
      )}

      {scanOpen && data && (
        <ScanInvoiceModal
          userId={userId}
          categories={data.categories}
          monthKey={data.closed ? data.month : data.openMonth}
          onClose={() => setScanOpen(false)}
          onSaved={(payload) => {
            applyPayload(payload);
            setScanOpen(false);
            setError("");
          }}
          onError={setError}
        />
      )}
    </div>
  );
}

function shareOf(part, total) {
  const pct = (part / total) * 100;
  if (pct > 0 && pct < 1) return "<1%";
  return `${Math.round(pct)}%`;
}

function polar(cx, cy, radius, angleDeg) {
  const radians = ((angleDeg - 90) * Math.PI) / 180;
  return [cx + radius * Math.cos(radians), cy + radius * Math.sin(radians)];
}

function pieSlicePath(cx, cy, radius, startAngle, endAngle) {
  const sweep = endAngle - startAngle;
  if (sweep >= 359.999) {
    return `M ${cx} ${cy - radius} A ${radius} ${radius} 0 1 1 ${cx - 0.01} ${cy - radius} Z`;
  }
  const [x1, y1] = polar(cx, cy, radius, startAngle);
  const [x2, y2] = polar(cx, cy, radius, endAngle);
  return `M ${cx} ${cy} L ${x1} ${y1} A ${radius} ${radius} 0 ${sweep > 180 ? 1 : 0} 1 ${x2} ${y2} Z`;
}

function pieOpenStorageKey(userId) {
  return `finance-pie-open:${userId || "anon"}`;
}

function readPieOpen(userId) {
  const raw = localStorage.getItem(pieOpenStorageKey(userId));
  if (raw == null) return true;
  return raw === "1";
}

function categoriesOpenStorageKey(userId) {
  return `finance-categories-open:${userId || "anon"}`;
}

function readCategoriesOpen(userId) {
  const raw = localStorage.getItem(categoriesOpenStorageKey(userId));
  if (raw == null) return true;
  return raw === "1";
}

function CategoriesRail({ userId, categories, spent, active, onSelect }) {
  const [open, setOpen] = useState(() => readCategoriesOpen(userId));

  useEffect(() => {
    setOpen(readCategoriesOpen(userId));
  }, [userId]);

  const rows = (categories || [])
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total);
  const max = Math.max(...rows.map((item) => item.total), 1);

  function toggleOpen() {
    setOpen((prev) => {
      const next = !prev;
      localStorage.setItem(categoriesOpenStorageKey(userId), next ? "1" : "0");
      return next;
    });
  }

  return (
    <div
      className={
        open
          ? "rail-block categories-fold"
          : "rail-block categories-fold folded"
      }
    >
      <button
        type="button"
        className="pie-toggle"
        aria-expanded={open}
        aria-controls="categories-fold-body"
        onClick={toggleOpen}
      >
        <h2>Categories</h2>
        <span className="pie-chevron" aria-hidden="true" />
      </button>
      <div className="categories-fold-body" id="categories-fold-body">
        <p className="hint">
          Grouped from the words on each line. Change a row if a guess is wrong.
        </p>
        <div className="cat-list">
          {rows.map((item) => {
            const selected = active === item.slug;
            return (
              <button
                key={item.slug}
                type="button"
                className={selected ? "cat on" : "cat"}
                aria-pressed={selected}
                onClick={() => onSelect(item.slug)}
              >
                <span className="swatch" style={{ background: item.color }} />
                <span className="cat-name">
                  {item.name}
                  <small>{item.count}</small>
                </span>
                <span className="cat-amt">
                  <span className="figure">{lek(item.total)}</span>
                  {spent > 0 && <small>{shareOf(item.total, spent)}</small>}
                </span>
                <span className="cat-bar" aria-hidden="true">
                  <i
                    style={{
                      width: `${(item.total / max) * 100}%`,
                      background: item.color,
                    }}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function matchesSearchNeedle(haystack, needle, amount) {
  const text = String(haystack || "").toLowerCase();
  if (text.includes(needle)) return true;
  const digits = needle.replace(/\D/g, "");
  if (!digits) return false;
  const amountAll = Number(amount) || 0;
  const amountText = String(amountAll);
  if (amountText.includes(digits)) return true;
  const display = fromAll(amountAll);
  if (display == null) return false;
  const displayDigits = String(display).replace(/\D/g, "");
  return displayDigits.includes(digits);
}

function SearchPanel({
  userId,
  categories,
  monthList,
  savingsEntries = [],
  siteEntries = [],
  onOpenMonth,
  onError,
}) {
  const [draft, setDraft] = useState("");
  const [needle, setNeedle] = useState("");
  const [category, setCategory] = useState("");
  const [monthFilter, setMonthFilter] = useState("");
  const [dayFilter, setDayFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);

  useEffect(() => {
    const id = setTimeout(() => setNeedle(draft.trim()), 280);
    return () => clearTimeout(id);
  }, [draft]);

  const monthChips = useMemo(() => {
    const keys = new Set();
    for (const item of monthList || []) {
      if ((Number(item.spent) || 0) > 0) keys.add(item.month);
    }
    for (const entry of savingsEntries) {
      const key = String(entry.date || "").slice(0, 7);
      if (key) keys.add(key);
    }
    for (const entry of siteEntries) {
      const key = String(entry.date || "").slice(0, 7);
      if (key) keys.add(key);
    }
    return [...keys].sort((a, b) => b.localeCompare(a));
  }, [monthList, savingsEntries, siteEntries]);

  useEffect(() => {
    let cancelled = false;
    const active = Boolean(needle || category || monthFilter || dayFilter);
    if (!active) {
      setResults([]);
      setLoading(false);
      return undefined;
    }

    function inMonth(date) {
      if (!monthFilter) return true;
      return String(date || "").startsWith(monthFilter);
    }

    function inDay(date) {
      if (!dayFilter) return true;
      const weekend = isWeekend(date);
      return dayFilter === "weekend" ? weekend : !weekend;
    }

    function collectLocal(txs = []) {
      const local = [];
      const savingsMatch = !category || category === SAVINGS_CATEGORY.slug;
      const moneyInMatch = !category || category === MONEY_IN_CATEGORY.slug;

      if (needle) {
        const lower = needle.toLowerCase();
        if (savingsMatch) {
          for (const entry of savingsEntries) {
            if (!inMonth(entry.date) || !inDay(entry.date)) continue;
            const title =
              entry.direction === "out" ? "From savings" : "To savings";
            if (matchesSearchNeedle(title, lower, entry.amount)) {
              local.push({
                kind: entry.direction === "out" ? "savings-out" : "savings-in",
                id: `savings:${entry.id}`,
                amount: entry.amount,
                description: title,
                spentOn: entry.date,
                people: [],
              });
            }
          }
        }
        if (moneyInMatch) {
          for (const entry of siteEntries) {
            if (!inMonth(entry.date) || !inDay(entry.date)) continue;
            if (
              matchesSearchNeedle(
                `${entry.title} money in`,
                lower,
                entry.amount,
              )
            ) {
              local.push({
                kind: "money-in",
                id: `money-in:${entry.id}`,
                amount: entry.amount,
                description: entry.title,
                spentOn: entry.date,
                people: [],
              });
            }
          }
        }
      } else if (
        category === SAVINGS_CATEGORY.slug ||
        category === MONEY_IN_CATEGORY.slug ||
        (!category && (monthFilter || dayFilter))
      ) {
        if (savingsMatch) {
          for (const entry of savingsEntries) {
            if (!inMonth(entry.date) || !inDay(entry.date)) continue;
            local.push({
              kind: entry.direction === "out" ? "savings-out" : "savings-in",
              id: `savings:${entry.id}`,
              amount: entry.amount,
              description:
                entry.direction === "out" ? "From savings" : "To savings",
              spentOn: entry.date,
              people: [],
            });
          }
        }
        if (moneyInMatch) {
          for (const entry of siteEntries) {
            if (!inMonth(entry.date) || !inDay(entry.date)) continue;
            local.push({
              kind: "money-in",
              id: `money-in:${entry.id}`,
              amount: entry.amount,
              description: entry.title,
              spentOn: entry.date,
              people: [],
            });
          }
        }
      }
      return [...txs, ...local].sort((a, b) => {
        if (a.spentOn !== b.spentOn) {
          return String(b.spentOn).localeCompare(String(a.spentOn));
        }
        return String(b.id).localeCompare(String(a.id));
      });
    }

    if (
      category === SAVINGS_CATEGORY.slug ||
      category === MONEY_IN_CATEGORY.slug
    ) {
      setResults(collectLocal());
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    const apiCategory = category || "";
    searchTransactions({
      q: needle,
      category: apiCategory,
      month: monthFilter,
      day: dayFilter,
    })
      .then((payload) => {
        if (cancelled) return;
        const txs = (payload.transactions || []).map((tx) => ({
          kind: "tx",
          ...tx,
        }));
        setResults(collectLocal(txs));
        onError("");
      })
      .catch((err) => {
        if (cancelled) return;
        setResults([]);
        onError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    needle,
    category,
    monthFilter,
    dayFilter,
    userId,
    monthList,
    savingsEntries,
    siteEntries,
    onError,
  ]);

  const groups = useMemo(() => {
    const next = [];
    for (const item of results) {
      const last = next[next.length - 1];
      if (!last || last.date !== item.spentOn) {
        next.push({ date: item.spentOn, items: [item], total: item.amount });
      } else {
        last.items.push(item);
        last.total += item.amount;
      }
    }
    return next;
  }, [results]);

  const categoryChips = useMemo(() => {
    const list = (categories || []).map((item) => ({
      slug: item.slug,
      name: item.name,
      color: item.color,
    }));
    if ((siteEntries || []).length > 0) {
      list.push({
        slug: MONEY_IN_CATEGORY.slug,
        name: MONEY_IN_CATEGORY.name,
        color: MONEY_IN_CATEGORY.color,
      });
    }
    const savingsTotal = Math.max(0, savingsBalance(savingsEntries));
    if (savingsTotal > 0) {
      list.push({
        slug: SAVINGS_CATEGORY.slug,
        name: SAVINGS_CATEGORY.name,
        color: SAVINGS_CATEGORY.color,
      });
    }
    return list;
  }, [categories, savingsEntries, siteEntries]);

  const active = Boolean(needle || category || monthFilter || dayFilter);
  const pendingQuery = draft.trim() !== needle;
  const searching =
    loading ||
    (pendingQuery &&
      Boolean(draft.trim() || category || monthFilter || dayFilter));
  const selectedName =
    categoryChips.find((item) => item.slug === category)?.name || "";
  const selectedMonthLabel = monthFilter ? formatMonth(monthFilter) : "";
  const selectedDayLabel =
    dayFilter === "weekend"
      ? "Weekends"
      : dayFilter === "weekday"
        ? "Weekdays"
        : "";

  return (
    <section className="search-panel">
      <label
        className={searching ? "search-field is-searching" : "search-field"}
      >
        <span className="sr-only">Search spending</span>
        <input
          type="search"
          value={draft}
          placeholder="Amount or name…"
          aria-busy={searching}
          onChange={(event) => setDraft(event.target.value)}
        />
        {searching ? (
          <span className="search-field-spinner" aria-hidden="true">
            <SpinnerIcon size={16} />
          </span>
        ) : null}
      </label>
      <div className="search-cats" role="group" aria-label="Day type">
        {[
          { id: "weekday", label: "Weekdays" },
          { id: "weekend", label: "Weekends" },
        ].map((item) => {
          const on = dayFilter === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={on ? "search-cat on" : "search-cat"}
              aria-pressed={on}
              onClick={() =>
                setDayFilter((current) => (current === item.id ? "" : item.id))
              }
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {monthChips.length > 0 && (
        <div className="search-cats" role="group" aria-label="Months">
          {monthChips.map((key) => {
            const on = monthFilter === key;
            return (
              <button
                key={key}
                type="button"
                className={on ? "search-cat on" : "search-cat"}
                aria-pressed={on}
                onClick={() =>
                  setMonthFilter((current) => (current === key ? "" : key))
                }
              >
                {formatMonth(key)}
              </button>
            );
          })}
        </div>
      )}
      {categoryChips.length > 0 && (
        <div className="search-cats" role="group" aria-label="Categories">
          {categoryChips.map((item) => {
            const on = category === item.slug;
            return (
              <button
                key={item.slug}
                type="button"
                className={on ? "search-cat on" : "search-cat"}
                aria-pressed={on}
                onClick={() =>
                  setCategory((current) =>
                    current === item.slug ? "" : item.slug,
                  )
                }
              >
                <span className="swatch" style={{ background: item.color }} />
                {item.name}
              </button>
            );
          })}
        </div>
      )}
      {active && searching && (
        <p className="search-loading" role="status" aria-live="polite">
          <SpinnerIcon size={14} />
          <span>Searching…</span>
        </p>
      )}
      {active && !searching && results.length === 0 && (
        <p className="empty">
          {needle
            ? `No spending matched “${needle}”.`
            : selectedName || selectedMonthLabel || selectedDayLabel
              ? `No spending${selectedName ? ` in ${selectedName}` : ""}${selectedMonthLabel ? ` · ${selectedMonthLabel}` : ""}${selectedDayLabel ? ` · ${selectedDayLabel}` : ""} yet.`
              : "No spending matched."}
        </p>
      )}
      {active && !searching && groups.length > 0 && (
        <div className="search-results">
          <p className="hint">
            {countLines(results.length)}
            {selectedMonthLabel
              ? ` · ${selectedMonthLabel}`
              : " across all months"}
            {selectedDayLabel ? ` · ${selectedDayLabel}` : ""}
            {selectedName ? ` · ${selectedName}` : ""}
          </p>
          {groups.map((day) => (
            <section key={day.date} className="day-group">
              <header className="day">
                <h3>
                  {formatDay(day.date)}
                  <span className="search-month">
                    {formatMonth(String(day.date || "").slice(0, 7))}
                  </span>
                </h3>
                <strong className="figure">{lek(day.total)}</strong>
              </header>
              {day.items.map((item) => {
                const monthKey = String(item.spentOn || "").slice(0, 7);
                if (item.kind === "savings-in" || item.kind === "savings-out") {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="search-hit"
                      onClick={() => onOpenMonth(monthKey)}
                    >
                      <SavingsLedgerRow
                        entry={{
                          id: item.id,
                          amount: item.amount,
                          date: item.spentOn,
                        }}
                        direction={item.kind === "savings-out" ? "out" : "in"}
                      />
                    </button>
                  );
                }
                if (item.kind === "money-in") {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="search-hit"
                      onClick={() => onOpenMonth(monthKey)}
                    >
                      <article className="row money-in">
                        <div className="row-main">
                          <span className="row-mark money-in-mark" />
                          <div>
                            <h4>{item.description}</h4>
                            <p className="meta">
                              <span className="tag">money in</span>
                            </p>
                          </div>
                          <div className="row-side">
                            <strong className="figure money-in-amt">
                              + {lek(item.amount)}
                            </strong>
                          </div>
                        </div>
                      </article>
                    </button>
                  );
                }
                const color =
                  categories.find((cat) => cat.slug === item.category)?.color ||
                  "#8a8175";
                return (
                  <button
                    key={item.id}
                    type="button"
                    className="search-hit"
                    onClick={() => onOpenMonth(monthKey)}
                  >
                    <article className="row">
                      <div className="row-main">
                        <span
                          className="row-mark"
                          style={{ background: color }}
                        />
                        <div>
                          <h4>{item.description}</h4>
                          <p className="meta">
                            {item.fixed && (
                              <span className="tag">fixed payment</span>
                            )}
                          </p>
                        </div>
                        <div className="row-side">
                          <strong className="figure">{lek(item.amount)}</strong>
                        </div>
                      </div>
                    </article>
                  </button>
                );
              })}
            </section>
          ))}
        </div>
      )}
    </section>
  );
}

function CategoryPie({
  userId,
  categories,
  spent,
  active,
  onSelect,
  showLegend = true,
}) {
  const [open, setOpen] = useState(() => readPieOpen(userId));

  useEffect(() => {
    setOpen(readPieOpen(userId));
  }, [userId]);

  const slices = (categories || [])
    .filter((item) => item.total > 0)
    .sort((a, b) => b.total - a.total);
  if (!slices.length || spent <= 0) return null;

  const size = 180;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 78;
  let angle = 0;
  const arcs = slices.map((item) => {
    const portion = item.total / spent;
    const sweep = portion * 360;
    const start = angle;
    const end = angle + sweep;
    const mid = start + sweep / 2;
    angle = end;
    const [lx, ly] = polar(cx, cy, radius * 0.62, mid);
    return {
      ...item,
      start,
      end,
      mid,
      portion,
      lx,
      ly,
      showLabel: portion >= 0.08,
    };
  });

  function toggleOpen() {
    setOpen((prev) => {
      const next = !prev;
      localStorage.setItem(pieOpenStorageKey(userId), next ? "1" : "0");
      return next;
    });
  }

  return (
    <div
      className={
        open ? "rail-block category-pie" : "rail-block category-pie folded"
      }
    >
      <button
        type="button"
        className="pie-toggle"
        aria-expanded={open}
        aria-controls="category-pie-body"
        onClick={toggleOpen}
      >
        <h2>Spending by category</h2>
        <span className="pie-chevron" aria-hidden="true" />
      </button>
      <div className="pie-body" id="category-pie-body">
        <p className="hint">{"Share of this month's spending."}</p>
        <svg
          className="pie-chart"
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label="Spending by category"
        >
          {arcs.map((item) => {
            const selected = active === item.slug;
            return (
              <path
                key={item.slug}
                d={pieSlicePath(cx, cy, radius, item.start, item.end)}
                fill={item.color}
                className={selected ? "pie-slice on" : "pie-slice"}
                onClick={() => onSelect(item.slug)}
              >
                <title>
                  {item.name}: {lek(item.total)} ({shareOf(item.total, spent)})
                </title>
              </path>
            );
          })}
          {arcs
            .filter((item) => item.showLabel)
            .map((item) => (
              <text
                key={`${item.slug}-label`}
                x={item.lx}
                y={item.ly}
                className="pie-label"
                textAnchor="middle"
                dominantBaseline="middle"
              >
                {shareOf(item.total, spent)}
              </text>
            ))}
        </svg>
        {showLegend && (
          <ul className="pie-legend">
            {arcs.map((item) => {
              const selected = active === item.slug;
              return (
                <li key={item.slug}>
                  <button
                    type="button"
                    className={
                      selected ? "pie-legend-item on" : "pie-legend-item"
                    }
                    onClick={() => onSelect(item.slug)}
                  >
                    <span
                      className="swatch"
                      style={{ background: item.color }}
                    />
                    <span className="pie-legend-name">{item.name}</span>
                    <span className="pie-legend-pct">
                      {shareOf(item.total, spent)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function BootScreen({ onReady }) {
  const word = "Net";
  const [count, setCount] = useState(0);
  const [fading, setFading] = useState(false);
  const readySentRef = useRef(false);
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;
  const reduceMotion =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

  useEffect(() => {
    if (reduceMotion) {
      setCount(word.length);
      return undefined;
    }
    if (count >= word.length) return undefined;
    const id = setTimeout(() => setCount((value) => value + 1), 340);
    return () => clearTimeout(id);
  }, [count, reduceMotion, word.length]);

  useEffect(() => {
    if (count < word.length || readySentRef.current) return undefined;

    if (reduceMotion) {
      readySentRef.current = true;
      onReadyRef.current?.();
      return undefined;
    }

    const hold = setTimeout(() => setFading(true), 700);
    const done = setTimeout(() => {
      readySentRef.current = true;
      onReadyRef.current?.();
    }, 700 + 1100);
    return () => {
      clearTimeout(hold);
      clearTimeout(done);
    };
  }, [count, reduceMotion, word.length]);

  return (
    <div className="boot-screen" aria-busy="true" aria-label="Loading Net">
      <p className={fading ? "boot-type fading" : "boot-type"}>
        <span className="boot-type-text">{word.slice(0, count)}</span>
        {!fading && <span className="boot-cursor" aria-hidden="true" />}
      </p>
    </div>
  );
}

function HelloScreen({ name, onDone }) {
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const done = setTimeout(() => onDoneRef.current(), 3000);
    return () => clearTimeout(done);
  }, []);

  return (
    <section className="hello-screen" aria-live="polite">
      <p className="hello-line">
        <span className="hello-word">Hello</span>
        <span className="hello-name">{name}</span>
      </p>
    </section>
  );
}

const AUTH_ROTATE_WORDS = ["ledger", "spending", "month"];

function AuthGate({ busy, onSignIn, onSignUp }) {
  const [wordIndex, setWordIndex] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setWordIndex((value) => (value + 1) % AUTH_ROTATE_WORDS.length);
    }, 2800);
    return () => window.clearInterval(id);
  }, []);

  const rotateWord = AUTH_ROTATE_WORDS[wordIndex];

  return (
    <>
      <img
        className="auth-gate-logo"
        src="/net-mark.svg"
        width="104"
        height="78"
        alt="Net"
      />
      <section className="start-flow auth-gate">
        <div className="auth-gate-inner">
          <h1 className="auth-title">
            <span className="auth-title-line">
              {"Sign in to your".split(" ").map((word, index) => (
                <span
                  key={word}
                  className="auth-word"
                  style={{ animationDelay: `${120 + index * 90}ms` }}
                >
                  {word}
                </span>
              ))}
            </span>
            <span className="auth-title-line auth-title-rotate-line">
              <span className="auth-rotate" key={rotateWord}>
                {rotateWord}
              </span>
            </span>
          </h1>
          <p className="hint auth-gate-copy">
            Create an account or sign in with email, Google, or GitHub. Your
            spending stays private to you.
          </p>
          <div className="editor-actions auth-gate-actions">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={onSignIn}
            >
              <BusyLabel busy={busy}>Sign in</BusyLabel>
            </button>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={onSignUp}
            >
              Create account
            </button>
          </div>
        </div>
      </section>
    </>
  );
}

function StartPage({ mode, defaultName = "", onCreated, onCancel, onSignOut }) {
  const [step, setStep] = useState(0);
  const [dir, setDir] = useState(1);
  const [name, setName] = useState(defaultName);
  const [net, setNet] = useState("");
  const [currency, setCurrency] = useState("EUR");
  const [categories, setCategories] = useState([]);
  const [editingSlug, setEditingSlug] = useState("");
  const [adding, setAdding] = useState("");
  const [saving, setSaving] = useState(false);
  const [localError, setLocalError] = useState("");

  useEffect(() => {
    if (defaultName && !name) setName(defaultName);
  }, [defaultName]);

  useEffect(() => {
    getCategoryDefaults()
      .then((payload) => {
        setCategories((payload.categories || []).map((item) => ({ ...item })));
      })
      .catch(() => {
        setCategories([]);
      });
  }, []);

  function go(next) {
    setLocalError("");
    setDir(next > step ? 1 : -1);
    setStep(next);
  }

  function onNameNext(event) {
    event.preventDefault();
    const cleanName = name.trim().replace(/\s+/g, " ");
    if (!cleanName) {
      setLocalError("Enter a name.");
      return;
    }
    setName(cleanName);
    go(1);
  }

  function onNetNext(event) {
    event.preventDefault();
    const amount = parseMoneyAllowZero(net, currency);
    if (amount == null || amount < 0) {
      setLocalError(
        currency === "ALL"
          ? "Enter the income as a whole number."
          : "Enter the income amount (up to 2 decimals).",
      );
      return;
    }
    go(2);
  }

  function renameCategoryDraft(slug, value) {
    setCategories((list) =>
      list.map((item) =>
        item.slug === slug ? { ...item, name: value } : item,
      ),
    );
  }

  function addCategoryDraft(event) {
    event.preventDefault();
    const clean = adding.trim().replace(/\s+/g, " ");
    if (!clean) return;
    if (
      categories.some((item) => item.name.toLowerCase() === clean.toLowerCase())
    ) {
      setLocalError("That category already exists.");
      return;
    }
    const base =
      clean
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 32) || "category";
    let slug = base;
    let n = 2;
    while (categories.some((item) => item.slug === slug)) {
      slug = `${base.slice(0, 28)}-${n}`;
      n += 1;
    }
    setCategories((list) => [
      ...list,
      {
        slug,
        name: clean,
        color: AVATAR_COLORS[list.length % AVATAR_COLORS.length],
      },
    ]);
    setAdding("");
    setLocalError("");
  }

  function removeCategoryDraft(slug) {
    if (categories.length <= 1) {
      setLocalError("Keep at least one category.");
      return;
    }
    setCategories((list) => list.filter((item) => item.slug !== slug));
    if (editingSlug === slug) setEditingSlug("");
    setLocalError("");
  }

  async function onStart(event) {
    event.preventDefault();
    const cleanName = name.trim().replace(/\s+/g, " ");
    const amount = parseMoneyAllowZero(net, currency);
    const cleaned = categories
      .map((item) => ({ ...item, name: item.name.trim().replace(/\s+/g, " ") }))
      .filter((item) => item.name);
    if (amount == null || amount < 0) {
      setLocalError(
        currency === "ALL"
          ? "Enter the income as a whole number."
          : "Enter the income amount (up to 2 decimals).",
      );
      return;
    }
    if (!cleaned.length) {
      setLocalError("Keep at least one category.");
      return;
    }
    setSaving(true);
    setLocalError("");
    try {
      await onCreated(cleanName, amount, cleaned, currency);
    } catch (err) {
      setLocalError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const titles = ["Your name", "Your income", "Your categories"];
  const hints = [
    "This is how you’ll show up on your ledger.",
    "How much income do you start this month with? Pick a currency — amounts convert with today’s reference rate.",
    "These start as the defaults. Rename, remove, or add your own.",
  ];

  return (
    <>
      <img
        className="auth-gate-logo"
        src="/net-mark.svg"
        width="104"
        height="78"
        alt="Net"
      />
      <section
        className={step === 2 ? "start-flow start-flow-wide" : "start-flow"}
      >
        <div className="start-progress" aria-hidden="true">
          {[0, 1, 2].map((index) => (
            <span key={index} className={index <= step ? "on" : ""} />
          ))}
        </div>
        <div
          key={step}
          className={dir >= 0 ? "start-step in-right" : "start-step in-left"}
        >
          <p className="eyebrow">
            {mode === "create" ? "Set up ledger" : "Welcome"}
          </p>
          <h1>{titles[step]}</h1>
          <p className="hint">{hints[step]}</p>

          {step === 0 && (
            <form className="start-form" onSubmit={onNameNext}>
              <label>
                Name
                <input
                  value={name}
                  autoFocus
                  placeholder="Your name"
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
              {localError && (
                <p className="banner" role="alert">
                  {localError}
                </p>
              )}
              <div className="editor-actions">
                <button className="btn primary" type="submit">
                  Next
                </button>
                {onCancel && (
                  <button className="btn" type="button" onClick={onCancel}>
                    Cancel
                  </button>
                )}
                {onSignOut && (
                  <button className="btn" type="button" onClick={onSignOut}>
                    Sign out
                  </button>
                )}
              </div>
            </form>
          )}

          {step === 1 && (
            <form className="start-form" onSubmit={onNetNext}>
              <div className="currency-income-row">
                <label className="currency-pick">
                  Currency
                  <select
                    value={currency}
                    onChange={(event) => setCurrency(event.target.value)}
                    aria-label="Display currency"
                  >
                    {CURRENCIES.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="currency-amount">
                  Income amount
                  <input
                    value={net}
                    autoFocus
                    inputMode="decimal"
                    placeholder={currency === "ALL" ? "120000" : "1340.00"}
                    onChange={(event) => setNet(event.target.value)}
                  />
                </label>
              </div>
              <p className="hint">
                Values convert with today’s Frankfurter reference rate.
              </p>
              {localError && (
                <p className="banner" role="alert">
                  {localError}
                </p>
              )}
              <div className="editor-actions">
                <button className="btn" type="button" onClick={() => go(0)}>
                  Back
                </button>
                <button className="btn primary" type="submit">
                  Next
                </button>
              </div>
            </form>
          )}

          {step === 2 && (
            <div className="start-form">
              <div className="config-block start-cat-block">
                <div className="config-cat-grid">
                  {categories.map((item, index) => {
                    const editing = editingSlug === item.slug;
                    return (
                      <div
                        className={
                          editing
                            ? "config-cat-card editing"
                            : "config-cat-card"
                        }
                        key={item.slug}
                        style={{ animationDelay: `${index * 40}ms` }}
                      >
                        <span
                          className="swatch"
                          style={{ background: item.color }}
                        />
                        {editing ? (
                          <input
                            aria-label={`Name for ${item.name}`}
                            value={item.name}
                            autoFocus
                            onChange={(event) =>
                              renameCategoryDraft(item.slug, event.target.value)
                            }
                          />
                        ) : (
                          <strong className="config-cat-name">
                            {item.name}
                          </strong>
                        )}
                        <div className="config-cat-actions">
                          {editing ? (
                            <button
                              className="btn"
                              type="button"
                              disabled={!item.name.trim()}
                              onClick={() => setEditingSlug("")}
                            >
                              Save
                            </button>
                          ) : (
                            <>
                              <button
                                type="button"
                                className="icon-btn pen-btn"
                                aria-label={`Edit ${item.name}`}
                                onClick={() => setEditingSlug(item.slug)}
                              >
                                <PenIcon />
                              </button>
                              <button
                                type="button"
                                className="icon-btn cat-remove-btn"
                                aria-label={`Remove ${item.name}`}
                                disabled={categories.length <= 1}
                                onClick={() => removeCategoryDraft(item.slug)}
                              >
                                ×
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <form
                  className="settings-row add-row config-cat-add"
                  onSubmit={addCategoryDraft}
                >
                  <input
                    aria-label="New category"
                    placeholder="New category"
                    value={adding}
                    onChange={(event) => setAdding(event.target.value)}
                  />
                  <button className="btn primary" type="submit">
                    Add
                  </button>
                </form>
              </div>
              {localError && (
                <p className="banner" role="alert">
                  {localError}
                </p>
              )}
              <div className="editor-actions">
                <button className="btn" type="button" onClick={() => go(1)}>
                  Back
                </button>
                <button
                  className="btn primary"
                  type="button"
                  disabled={saving}
                  onClick={onStart}
                >
                  <BusyLabel busy={saving}>Start</BusyLabel>
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}

function UserBadge({ user, profileImageUrl = null }) {
  const color = avatarColor(user.id);
  const [imageBroken, setImageBroken] = useState(false);
  const firstName =
    String(user.name || "")
      .trim()
      .split(/\s+/)[0] || "";
  const shortName =
    firstName.length > 8 ? `${firstName.slice(0, 8)}…` : firstName;
  const showPhoto = Boolean(profileImageUrl) && !imageBroken;

  useEffect(() => {
    setImageBroken(false);
  }, [profileImageUrl]);

  return (
    <div className="user-badge" aria-label={user.name}>
      {showPhoto ? (
        <img
          className="avatar avatar-photo"
          src={profileImageUrl}
          alt=""
          onError={() => setImageBroken(true)}
        />
      ) : (
        <span className="avatar" style={{ background: color }}>
          {user.initial}
        </span>
      )}
      {shortName ? (
        <small className="user-badge-name" title={user.name}>
          {shortName}
        </small>
      ) : null}
    </div>
  );
}

function MonthPulse({
  data,
  remaining,
  savingsEntries = [],
  prefs = DEFAULT_PULSE_PREFS,
}) {
  const fixedSpent = data.transactions.reduce(
    (sum, tx) => sum + (tx.fixed ? tx.amount : 0),
    0,
  );
  const left = remaining ?? data.remaining;
  const wage = data.prepaid ? 0 : data.income;
  const pool =
    wage + (data.site || 0) + (data.carried || 0) + (data.earlyWage || 0);
  // Chart opening excludes site money so those land on the days they were added.
  const chartOpening = wage + (data.carried || 0) + (data.earlyWage || 0);
  const monthSiteEntries = (data.siteEntries || []).filter((entry) =>
    String(entry.date || "").startsWith(data.month),
  );
  // Day-to-day pace: expenses only (ignore fixed + savings transfers).
  const pace = monthPace(
    data.month,
    chartOpening,
    data.spent - fixedSpent,
    left,
    data.transactions,
    todayIso(),
    savingsEntries,
    monthSiteEntries,
  );
  const previous = [...(data.monthList || [])]
    .filter((item) => item.month < data.month)
    .sort((a, b) => b.month.localeCompare(a.month))[0];

  const today = todayIso();
  const spentToday = data.transactions
    .filter((tx) => tx.spentOn === today)
    .reduce((sum, tx) => sum + tx.amount, 0);
  let weekendSpent = 0;
  let weekendDays = 0;
  for (let day = 1; day <= pace.elapsed; day += 1) {
    const iso = `${data.month}-${String(day).padStart(2, "0")}`;
    if (!isWeekend(iso)) continue;
    weekendDays += 1;
    weekendSpent += data.transactions
      .filter((tx) => tx.spentOn === iso)
      .reduce((sum, tx) => sum + tx.amount, 0);
  }
  const projected = pace.avg * pace.length;
  const spentPct = pool > 0 ? (data.spent / pool) * 100 : null;
  const weekendBurn = weekendDays > 0 ? weekendSpent / weekendDays : null;
  const todayRoom = pace.safe - spentToday;
  const thisFullAvg = pace.elapsed > 0 ? data.spent / pace.elapsed : null;
  const lastFullAvg = previous
    ? previous.spent / daysInMonth(previous.month)
    : null;
  const vsLastMonth =
    thisFullAvg != null && lastFullAvg != null
      ? thisFullAvg - lastFullAvg
      : null;
  const fixedLoad = pool > 0 ? (fixedSpent / pool) * 100 : null;

  const openMetrics = [
    {
      key: "showDaysLeft",
      label: "Days left",
      value: pace.daysLeft,
      tone: "plain",
    },
    {
      key: "showSafeDay",
      label: "Safe to spend / day",
      value: lek(pace.safe),
      tone: "plain",
    },
    {
      key: "showAvgDaily",
      label: "Avg daily spend",
      value: lek(pace.avg),
      tone: "plain",
    },
    {
      key: "showRunway",
      label: "Runway",
      value: formatRunway(pace.runway),
      tone: pace.runway != null && pace.runway < 0 ? "neg" : "plain",
    },
    {
      key: "showPaceVsPlan",
      label: "Pace vs plan",
      value: lek(projected),
      tone: projected > pool ? "neg" : "plain",
    },
    {
      key: "showSpentPct",
      label: "Spent % of pool",
      value: spentPct == null ? "—" : formatPct(spentPct),
      tone: spentPct != null && spentPct > 100 ? "neg" : "plain",
    },
    {
      key: "showWeekendBurn",
      label: "Weekend burn",
      value: weekendBurn == null ? "—" : lek(weekendBurn),
      tone: "plain",
    },
    {
      key: "showTodayRoom",
      label: "Today’s room",
      value: lek(todayRoom),
      tone: todayRoom < 0 ? "neg" : "plain",
    },
    {
      key: "showVsLastMonth",
      label: "Vs last month",
      value: vsLastMonth == null ? "—" : lek(vsLastMonth),
      tone: vsLastMonth != null && vsLastMonth > 0 ? "neg" : "plain",
    },
    {
      key: "showFixedLoad",
      label: "Fixed load",
      value: fixedLoad == null ? "—" : formatPct(fixedLoad),
      tone: "plain",
    },
  ].filter((item) => prefs[item.key]);

  const showMetrics = pace.closed || openMetrics.length > 0;

  return (
    <section className={showMetrics ? "pulse" : "pulse pulse-chart-only"}>
      {showMetrics ? (
        <div>
          <h2>{pace.closed ? "That month" : "Right now"}</h2>
          <dl className="pulse-metrics">
            {pace.closed ? (
              <>
                <div>
                  <dt>Average per day</dt>
                  <dd className="figure">{lek(pace.avg)}</dd>
                </div>
                <div>
                  <dt>Days</dt>
                  <dd className="figure">{pace.length}</dd>
                </div>
                <div>
                  <dt>Left at the end</dt>
                  <dd className="figure">{lek(left)}</dd>
                </div>
                <div>
                  <dt>Lines</dt>
                  <dd className="figure">{data.count}</dd>
                </div>
              </>
            ) : (
              openMetrics.map((item) => (
                <div key={item.key}>
                  <dt>{item.label}</dt>
                  <dd
                    className={
                      item.tone === "neg" ? "figure negative" : "figure"
                    }
                  >
                    {item.value}
                  </dd>
                </div>
              ))
            )}
          </dl>
          <p className="hint">
            {pace.closed
              ? "Average per day this month, not counting fixed payments or savings moves."
              : "Safe to spend splits what’s left across the days still ahead. Average ignores fixed payments and savings moves."}
          </p>
          {previous && (
            <p className="hint">
              {formatMonth(previous.month)} {lek(previous.spent)} →{" "}
              {formatMonth(data.month)} {lek(data.spent)}.
            </p>
          )}
        </div>
      ) : null}
      <div>
        <h2>Left through the month</h2>
        <BalanceChart
          points={pace.points}
          income={chartOpening}
          length={pace.length}
          month={data.month}
        />
        {!showMetrics && previous ? (
          <p className="hint">
            {formatMonth(previous.month)} {lek(previous.spent)} →{" "}
            {formatMonth(data.month)} {lek(data.spent)}.
          </p>
        ) : null}
      </div>
    </section>
  );
}

function compactLek(amountAll) {
  const currency = getDisplayCurrency();
  const suffix = currencySuffix(currency);
  const converted = fromAll(amountAll);
  if (converted == null) return lek(amountAll);

  const sign = converted < 0 ? "-" : "";
  const abs = Math.abs(converted);
  // EUR/USD labels are longer (“1 502.69 €”) — compact earlier so the axis fits.
  const kThreshold = currency === "ALL" ? 10_000 : 1_000;

  if (abs >= 1_000_000) {
    const millions = abs / 1_000_000;
    const text =
      millions >= 10
        ? Math.round(millions).toString()
        : millions.toFixed(1).replace(/\.0$/, "");
    return `${sign}${text}M ${suffix}`;
  }
  if (abs >= kThreshold) {
    const thousands = abs / 1000;
    const text =
      thousands >= 100
        ? Math.round(thousands).toString()
        : thousands.toFixed(1).replace(/\.0$/, "");
    return `${sign}${text}k ${suffix}`;
  }
  if (currency === "ALL") return lek(amountAll);
  const rounded = Math.round(abs * 100) / 100;
  const fixed = rounded.toFixed(rounded >= 100 || Number.isInteger(rounded) ? 0 : 2);
  const [whole, frac] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return frac != null
    ? `${sign}${grouped}.${frac} ${suffix}`
    : `${sign}${grouped} ${suffix}`;
}

function BalanceChart({ points, income, length, month }) {
  const [active, setActive] = useState(null);
  if (points.length === 0) {
    return (
      <p className="empty">
        The line starts on the first day of the month, from the income.
      </p>
    );
  }

  const width = 640;
  const height = 220;
  const pad = { l: 72, r: 14, t: 28, b: 28 };
  const values = points.map((point) => point.left);
  const dataMax = Math.max(...values, 1);
  const dataMin = Math.min(0, ...values);
  // Zoom to the line — only grow the top if the series actually reaches it.
  const max = dataMax * 1.06;
  const min = dataMin < 0 ? dataMin * 1.06 : 0;
  const span = max - min || 1;
  const days = Math.max(length || 1, 1);
  // Day 0 = month open; day N = end of that calendar day.
  const xAtDay = (day) =>
    pad.l + (Math.max(day, 0) / days) * (width - pad.l - pad.r);
  const yAt = (value) =>
    pad.t + (1 - (value - min) / span) * (height - pad.t - pad.b);

  const series = points.map((point) => ({
    ...point,
    x: xAtDay(point.day),
    y: yAt(point.left),
  }));
  const line = series
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${point.x.toFixed(1)} ${point.y.toFixed(1)}`,
    )
    .join(" ");
  const last = series[series.length - 1];
  const area = `${line} L${last.x.toFixed(1)} ${yAt(min).toFixed(1)} L${series[0].x.toFixed(1)} ${yAt(min).toFixed(1)} Z`;
  const stroke = last.left < 0 ? "#9c3b2e" : "#1e6b45";
  const fill =
    last.left < 0 ? "rgba(156,59,46,0.12)" : "rgba(30,107,69,0.14)";
  const guideStart = series.find((point) => point.open)?.left ?? income;
  const guide = `M${xAtDay(0).toFixed(1)} ${yAt(guideStart).toFixed(1)} L${xAtDay(days).toFixed(1)} ${yAt(0).toFixed(1)}`;

  const yTicks = [max, (max + min) / 2, 0]
    .map((value) => Math.round(value))
    .filter(
      (value, index, list) =>
        list.findIndex((item) => Math.abs(item - value) < span * 0.04) === index,
    );
  if (min < -span * 0.04) yTicks.push(Math.round(min));

  const dayLabels = [];
  for (let day = 1; day <= days; day += 1) {
    const show =
      day === 1 ||
      day === days ||
      day === last.day ||
      day % 5 === 0 ||
      (days <= 14 && day % 2 === 0);
    if (show) dayLabels.push(day);
  }

  const eventPoints = series.filter(
    (point) =>
      point.open ||
      point.spent > 0 ||
      point.moneyIn > 0 ||
      point.day === last.day,
  );

  const activePoint =
    active == null
      ? null
      : series.find((point, index) => index === active) || null;

  function pointFromClientX(clientX, svg) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return series.length - 1;
    const localX = ((clientX - rect.left) / rect.width) * width;
    let best = 0;
    let bestDist = Infinity;
    series.forEach((point, index) => {
      const dist = Math.abs(point.x - localX);
      if (dist < bestDist) {
        best = index;
        bestDist = dist;
      }
    });
    return best;
  }

  const summary = `Left started at ${lek(income)} and is ${lek(last.left)} after day ${last.day}.`;

  return (
    <div className="balance-chart-wrap">
      <svg
        className="balance-chart"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={summary}
        onMouseLeave={() => setActive(null)}
        onMouseMove={(event) => {
          setActive(pointFromClientX(event.clientX, event.currentTarget));
        }}
        onTouchStart={(event) => {
          const touch = event.changedTouches[0];
          if (!touch) return;
          setActive(pointFromClientX(touch.clientX, event.currentTarget));
        }}
        onTouchMove={(event) => {
          const touch = event.changedTouches[0];
          if (!touch) return;
          setActive(pointFromClientX(touch.clientX, event.currentTarget));
        }}
      >
        {Array.from({ length: days }, (_, index) => {
          const day = index + 1;
          const iso = `${month}-${String(day).padStart(2, "0")}`;
          if (!isWeekend(iso)) return null;
          const x = xAtDay(day - 1);
          const nextX = xAtDay(day);
          return (
            <rect
              key={`weekend-${day}`}
              x={x}
              y={pad.t}
              width={Math.max(nextX - x, 1)}
              height={height - pad.t - pad.b}
              fill="rgba(34,30,24,0.035)"
            />
          );
        })}

        {yTicks.map((value) => (
          <g key={`y-${value}`}>
            <line
              x1={pad.l}
              x2={width - pad.r}
              y1={yAt(value)}
              y2={yAt(value)}
              stroke="rgba(34,30,24,0.1)"
              strokeDasharray={value === 0 ? undefined : "3 5"}
            />
            <text
              className="balance-chart-y"
              x={pad.l - 8}
              y={yAt(value) + 4}
              textAnchor="end"
            >
              {compactLek(value)}
            </text>
          </g>
        ))}

        <path
          d={guide}
          fill="none"
          stroke="rgba(34,30,24,0.28)"
          strokeWidth="1.5"
          strokeDasharray="5 6"
        />

        <path d={area} fill={fill} />
        <path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth="2.6"
          strokeLinejoin="round"
          strokeLinecap="round"
        />

        {eventPoints.map((point) => (
          <circle
            key={`dot-${point.open ? "open" : "day"}-${point.day}`}
            cx={point.x}
            cy={point.y}
            r={point.day === last.day && !point.open ? 4.2 : 3.2}
            fill={
              point.moneyIn > 0
                ? "#1e6b45"
                : point.left < 0
                  ? "#9c3b2e"
                  : "#fffdf8"
            }
            stroke={point.left < 0 ? "#9c3b2e" : "#1e6b45"}
            strokeWidth="1.6"
          />
        ))}

        <line
          x1={xAtDay(last.day)}
          x2={xAtDay(last.day)}
          y1={pad.t}
          y2={height - pad.b}
          stroke="rgba(34,30,24,0.2)"
          strokeDasharray="2 4"
        />

        {dayLabels.map((day) => (
          <text
            key={`day-${day}`}
            x={xAtDay(day)}
            y={height - 8}
            textAnchor={day === 1 ? "start" : day === days ? "end" : "middle"}
          >
            {day}
          </text>
        ))}

        <text
          className="balance-chart-callout"
          x={series[0].x + 6}
          y={Math.max(series[0].y - 10, pad.t + 4)}
          textAnchor="start"
        >
          start {compactLek(series[0].left)}
        </text>
        <text
          className="balance-chart-callout"
          x={last.x - 6}
          y={Math.max(last.y - 10, pad.t + 4)}
          textAnchor="end"
        >
          now {compactLek(last.left)}
        </text>

        {activePoint ? (
          <g className="balance-chart-active">
            <line
              x1={activePoint.x}
              x2={activePoint.x}
              y1={pad.t}
              y2={height - pad.b}
              stroke="rgba(34,30,24,0.35)"
            />
            <circle
              cx={activePoint.x}
              cy={activePoint.y}
              r="5"
              fill="#fffdf8"
              stroke={activePoint.left < 0 ? "#9c3b2e" : "#1e6b45"}
              strokeWidth="2"
            />
          </g>
        ) : null}
      </svg>

      <div className="balance-chart-meta" aria-live="polite">
        {activePoint ? (
          <>
            <strong>
              {activePoint.open ? "Month open" : `Day ${activePoint.day}`}
            </strong>
            <span>Left {lek(activePoint.left)}</span>
            {activePoint.spent > 0 ? (
              <span>Out {lek(activePoint.spent)}</span>
            ) : null}
            {activePoint.moneyIn > 0 ? (
              <span>In {lek(activePoint.moneyIn)}</span>
            ) : null}
          </>
        ) : (
          <>
            <strong>Day {last.day}</strong>
            <span>Left {lek(last.left)}</span>
            <span className="balance-chart-guide">Dashed = even pace</span>
          </>
        )}
      </div>
    </div>
  );
}

function SiteMoneyForm({
  month,
  monthEntries = [],
  onSaved,
  onError,
  onCancel,
}) {
  const bounds = monthDayBounds(month);
  const [title, setTitle] = useState("");
  const [siteValue, setSiteValue] = useState("");
  const [spentOn, setSpentOn] = useState(() => defaultDateInMonth(month));
  const [saving, setSaving] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    const parsed = parseSiteAmount(siteValue);
    if (parsed == null) {
      onError("Enter a valid money-in amount.");
      return;
    }
    const cleanTitle = title.trim() || DEFAULT_SITE_TITLE;
    const existing = siteEntriesForApi(monthEntries);
    if (existing.length !== monthEntries.length) {
      onError("Exchange rates are unavailable. Try again in a moment.");
      return;
    }
    const entries = [
      ...existing,
      {
        title: cleanTitle,
        amount: parsed,
        date: spentOn,
      },
    ];
    const totalAll = entries.reduce(
      (sum, entry) => sum + (toAll(entry.amount) || 0),
      0,
    );
    if (totalAll > MAX_SITE_MONEY) {
      onError(
        `Money in can’t total more than ${MAX_SITE_MONEY.toLocaleString("en-US").replace(/,/g, " ")}.`,
      );
      return;
    }
    setSaving(true);
    try {
      onSaved(await saveSiteMoney(month, entries));
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="site-money-form" onSubmit={onSubmit}>
      <label className="site-money-title">
        <span>Title</span>
        <input
          value={title}
          placeholder={DEFAULT_SITE_TITLE}
          autoFocus
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <label className="site-money-amount">
        <span>Amount</span>
        <input
          value={siteValue}
          inputMode="decimal"
          placeholder={moneyInputValue(5000) || "5000"}
          onChange={(event) => setSiteValue(event.target.value)}
        />
      </label>
      <label className="site-money-date">
        <span>Date</span>
        <input
          type="date"
          min={bounds.min}
          max={bounds.max}
          value={spentOn}
          onChange={(event) => setSpentOn(event.target.value)}
        />
      </label>
      <div className="site-money-actions">
        <button className="btn primary" type="submit" disabled={saving}>
          <BusyLabel busy={saving}>Add</BusyLabel>
        </button>
        <button
          className="btn"
          type="button"
          onClick={onCancel}
          disabled={saving}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function Hero({
  data,
  userId,
  prefs = DEFAULT_HERO_PREFS,
  remaining: remainingProp,
  spentExtra = 0,
  onSaved,
  onError,
}) {
  const [siteOpen, setSiteOpen] = useState(false);
  const site = data.site || 0;
  const earlyWage = data.earlyWage || 0;
  const wage = data.prepaid ? 0 : data.income;
  const pool = wage + site + (data.carried || 0) + earlyWage;
  const spent = data.spent + spentExtra;
  const ratio = pool > 0 ? Math.min(spent / pool, 1) : 0;
  const remaining = remainingProp ?? data.remaining;
  const showMoneyIn = prefs.showEditLinks || siteOpen;

  return (
    <section className={prefs.showBreakdown ? "hero" : "hero hero-solo"}>
      <div>
        <p className="eyebrow">
          {remaining >= 0 ? "Left" : "Over budget"} · {formatMonth(data.month)}
        </p>
        <p className={remaining >= 0 ? "figure huge" : "figure huge negative"}>
          {lek(Math.abs(remaining))}
        </p>
        {prefs.showNetLine && (
          <p className="sub">
            of {lek(data.prepaid ? 0 : data.income)} income
            {data.prepaid ? " (already counted)" : ""}
          </p>
        )}
        {prefs.showCarry && earlyWage > 0 && (
          <p className="carry">
            + {lek(earlyWage)}
            <span className="carry-sep" aria-hidden="true">
              ·
            </span>
            <span className="carry-label">next month’s wage</span>
          </p>
        )}
        {prefs.showCarry && site > 0 && (
          <p className="carry">
            + {lek(site)}
            <span className="carry-sep" aria-hidden="true">
              ·
            </span>
            <span className="carry-label">{DEFAULT_SITE_TITLE}</span>
          </p>
        )}
        {prefs.showCarry && data.carried > 0 && (
          <p className="carry">
            + {lek(data.carried)}
            {data.carriedFrom && (
              <>
                <span className="carry-sep" aria-hidden="true">
                  ·
                </span>
                <span className="carry-label">
                  still on hand from {formatMonth(data.carriedFrom)}
                </span>
              </>
            )}
          </p>
        )}
        {prefs.showBar && (
          <div
            className="bar"
            role="img"
            aria-label={`${Math.round(ratio * 100)} percent of the income is spent`}
          >
            <span style={{ width: `${ratio * 100}%` }} />
          </div>
        )}
        {prefs.showSpentLine && (
          <p className="sub">
            {lek(spent)} spent across {countLines(data.count)}
          </p>
        )}
        {prefs.showEditLinks &&
          data.count === 0 &&
          data.income > 0 &&
          data.monthList?.some((item) => !item.open) && (
            <p className="sub">
              Income copied from the previous month. Change it in Config if this
              month is different.
            </p>
          )}
        {showMoneyIn && !siteOpen && prefs.showEditLinks && (
          <div className="income-actions">
            <button
              type="button"
              className="texty money-in-cta"
              onClick={() => setSiteOpen(true)}
            >
              Add money in
            </button>
          </div>
        )}
        {siteOpen && (
          <SiteMoneyForm
            month={data.month}
            monthEntries={siteEntriesForMonth(
              data.siteEntries || [],
              data.month,
            )}
            onSaved={(payload) => {
              onSaved(payload);
              setSiteOpen(false);
            }}
            onError={onError}
            onCancel={() => setSiteOpen(false)}
          />
        )}
      </div>
      {prefs.showBreakdown && (
        <dl className="stats">
          <div>
            <dt>Day to day</dt>
            <dd className="figure">{lek(data.dayToDay)}</dd>
          </div>
          <div>
            <dt>Money to people</dt>
            <dd className="figure">{lek(data.peopleTotal)}</dd>
          </div>
          <div>
            <dt>Fixed</dt>
            <dd className="figure">
              {lek(
                data.transactions.reduce(
                  (sum, tx) => sum + (tx.fixed ? tx.amount : 0),
                  0,
                ),
              )}
            </dd>
          </div>
        </dl>
      )}
    </section>
  );
}

function MonthList({ data, onOpen }) {
  const monthList = data.monthList || [];
  const past = monthList.filter((item) => !item.open);
  return (
    <div className="rail-block">
      <h2>Months</h2>
      <p className="hint">
        {past.length
          ? "Past months stay in this list. Open one whenever you want the old lines."
          : "When you add a line in a new month, this month stays in the list."}
      </p>
      <div className="month-list">
        {monthList
          .filter((item) => item.open)
          .map((item) => (
            <button
              key={item.month}
              type="button"
              className={
                data.month === item.month ? "month-link on" : "month-link"
              }
              aria-pressed={data.month === item.month}
              onClick={() => onOpen(item.month)}
            >
              <span>
                {formatMonth(item.month)}
                <small>this month</small>
              </span>
              <strong className="figure">{lek(item.spent)}</strong>
            </button>
          ))}
        {past.length > 0 && <p className="past-label">Past months</p>}
        {past.map((item) => (
          <button
            key={item.month}
            type="button"
            className={
              data.month === item.month ? "month-link on" : "month-link"
            }
            aria-pressed={data.month === item.month}
            onClick={() => onOpen(item.month)}
          >
            <span>
              {formatMonth(item.month)}
              <small>{countLines(item.count)}</small>
            </span>
            <strong className="figure">{lek(item.spent)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}

function SavingsLedgerRow({ entry, direction }) {
  const isOut = direction === "out";
  return (
    <article className={isOut ? "row money-in savings-row" : "row savings-row"}>
      <div className="row-main">
        <span
          className={
            isOut ? "row-mark money-in-mark" : "row-mark savings-in-mark"
          }
        />
        <div>
          <h4>{isOut ? "From savings" : "To savings"}</h4>
          <p className="meta">
            <span className="tag">{isOut ? "savings out" : "savings in"}</span>
            <span className="savings-arrow" aria-hidden="true">
              {isOut ? "←" : "→"}
            </span>
          </p>
        </div>
        <div className="row-side">
          <strong className={isOut ? "figure money-in-amt" : "figure"}>
            {isOut ? `+ ${lek(entry.amount)}` : lek(entry.amount)}
          </strong>
        </div>
      </div>
    </article>
  );
}

function MoneyInRow({
  entry,
  month,
  monthEntries = [],
  editing,
  onEdit,
  onCancel,
  onSaved,
  onError,
}) {
  const bounds = monthDayBounds(month);
  const [draft, setDraft] = useState({
    title: entry.title,
    amount: moneyInputValue(entry.amount),
    date: entry.date,
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setDraft({
      title: entry.title,
      amount: moneyInputValue(entry.amount),
      date: entry.date,
    });
  }, [entry.title, entry.amount, entry.date]);

  async function onSubmit(event) {
    event.preventDefault();
    const amount = parseSiteAmount(draft.amount);
    if (amount == null) {
      onError("Enter a valid money-in amount.");
      return;
    }
    const cleanTitle = draft.title.trim() || DEFAULT_SITE_TITLE;
    const entries = siteEntriesForApi(monthEntries, entry.id, {
      title: cleanTitle,
      amount,
      date: draft.date,
    });
    if (entries.length !== monthEntries.length) {
      onError("Exchange rates are unavailable. Try again in a moment.");
      return;
    }
    const totalAll = entries.reduce(
      (sum, item) => sum + (toAll(item.amount) || 0),
      0,
    );
    if (totalAll > MAX_SITE_MONEY) {
      onError(
        `Money in can’t total more than ${MAX_SITE_MONEY.toLocaleString("en-US").replace(/,/g, " ")}.`,
      );
      return;
    }
    setSaving(true);
    try {
      onSaved(await saveSiteMoney(month, entries));
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteEntry() {
    setDeleting(true);
    try {
      const remaining = monthEntries.filter((item) => item.id !== entry.id);
      const payload = siteEntriesForApi(remaining);
      if (payload.length !== remaining.length) {
        onError("Exchange rates are unavailable. Try again in a moment.");
        setDeleting(false);
        return;
      }
      onSaved(await saveSiteMoney(month, payload));
      onError("");
      setConfirmDelete(false);
    } catch (err) {
      onError(err.message);
      setDeleting(false);
    }
  }

  return (
    <article className="row money-in">
      <div className="row-main">
        <span className="row-mark money-in-mark" />
        <div>
          <h4>{entry.title}</h4>
          <p className="meta">
            <span className="tag">money in</span>
          </p>
        </div>
        <div className="row-side">
          <strong className="figure money-in-amt">+ {lek(entry.amount)}</strong>
          <button
            type="button"
            className="icon-btn pen-btn"
            aria-label={editing ? "Close editor" : "Edit money in"}
            onClick={editing ? onCancel : onEdit}
          >
            {editing ? "×" : <PenIcon />}
          </button>
        </div>
      </div>
      {editing && (
        <form className="editor inner" onSubmit={onSubmit}>
          <label className="grow">
            Title
            <input
              value={draft.title}
              onChange={(event) =>
                setDraft({ ...draft, title: event.target.value })
              }
            />
          </label>
          <label>
            Amount
            <input
              value={draft.amount}
              inputMode="decimal"
              onChange={(event) =>
                setDraft({ ...draft, amount: event.target.value })
              }
            />
          </label>
          <label>
            Date
            <input
              type="date"
              min={bounds.min}
              max={bounds.max}
              value={draft.date}
              onChange={(event) =>
                setDraft({ ...draft, date: event.target.value })
              }
            />
          </label>
          <div className="editor-actions">
            <button className="btn primary" type="submit" disabled={saving}>
              <BusyLabel busy={saving}>Save</BusyLabel>
            </button>
            <button
              className="btn danger"
              type="button"
              disabled={saving}
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </button>
          </div>
        </form>
      )}
      {confirmDelete && (
        <ConfirmModal
          title="Delete money in"
          message={`Delete ${entry.title}? This cannot be undone.`}
          confirmLabel="Delete"
          busy={deleting}
          onConfirm={confirmDeleteEntry}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </article>
  );
}

function TransactionRow({
  tx,
  categories,
  editing,
  onEdit,
  onCancel,
  onCategory,
  onFixed,
  onSaved,
  onError,
}) {
  const color =
    categories.find((item) => item.slug === tx.category)?.color || "#8a8175";
  const [draft, setDraft] = useState({
    amount: moneyInputValue(tx.amount),
    description: tx.description,
    spentOn: tx.spentOn,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft({
      amount: moneyInputValue(tx.amount),
      description: tx.description,
      spentOn: tx.spentOn,
    });
  }, [tx.amount, tx.description, tx.spentOn]);

  async function onSubmit(event) {
    event.preventDefault();
    const amount = parseMoney(draft.amount);
    if (!amount || !draft.description.trim()) {
      onError("Enter an amount and what it was for.");
      return;
    }
    setSaving(true);
    try {
      onSaved(
        await updateTransaction(tx.id, {
          amount,
          description: draft.description.trim(),
          spentOn: draft.spentOn,
        }),
      );
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  async function confirmDeleteTx() {
    setDeleting(true);
    try {
      onSaved(await deleteTransaction(tx.id));
      onError("");
      setConfirmDelete(false);
    } catch (err) {
      onError(err.message);
      setDeleting(false);
    }
  }

  return (
    <article className="row">
      <div className="row-main">
        <span className="row-mark" style={{ background: color }} />
        <div>
          <h4>{tx.description}</h4>
          <p className="meta">
            {tx.fixed && <span className="tag">fixed payment</span>}
            {tx.split?.with?.length ? (
              <span className="tag">split with {tx.split.with.join(", ")}</span>
            ) : null}
            {tx.split?.amountTotal ? (
              <span className="tag">bill {lek(tx.split.amountTotal)}</span>
            ) : null}
          </p>
        </div>
        <div className="row-side">
          <strong className="figure">{lek(tx.amount)}</strong>
          <select
            aria-label={`Category for ${tx.description}`}
            value={tx.category}
            onChange={(event) => onCategory(event.target.value)}
          >
            {categories.map((item) => (
              <option key={item.slug} value={item.slug}>
                {item.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="icon-btn pen-btn"
            aria-label={editing ? "Close editor" : "Edit line"}
            onClick={editing ? onCancel : onEdit}
          >
            {editing ? "×" : <PenIcon />}
          </button>
        </div>
      </div>
      {editing && (
        <form className="editor inner" onSubmit={onSubmit}>
          <label>
            Amount
            <input
              value={draft.amount}
              inputMode="decimal"
              onChange={(event) =>
                setDraft({ ...draft, amount: event.target.value })
              }
            />
          </label>
          <label className="grow">
            What it was
            <input
              value={draft.description}
              onChange={(event) =>
                setDraft({ ...draft, description: event.target.value })
              }
            />
          </label>
          <label>
            Date
            <input
              type="date"
              value={draft.spentOn}
              onChange={(event) =>
                setDraft({ ...draft, spentOn: event.target.value })
              }
            />
          </label>
          <div className="editor-actions">
            <button
              type="button"
              className={tx.fixed ? "add-fixed-pill on" : "add-fixed-pill"}
              aria-pressed={Boolean(tx.fixed)}
              disabled={saving || deleting}
              onClick={() => onFixed(!tx.fixed)}
            >
              Fixed
            </button>
            <button
              className="btn primary"
              type="submit"
              disabled={saving || deleting}
            >
              <BusyLabel busy={saving}>Save</BusyLabel>
            </button>
            <button
              className="btn danger"
              type="button"
              disabled={saving || deleting}
              onClick={() => setConfirmDelete(true)}
            >
              Delete
            </button>
          </div>
        </form>
      )}
      {confirmDelete && (
        <ConfirmModal
          title="Delete line"
          message={`Delete ${tx.description}? This cannot be undone.`}
          confirmLabel="Delete"
          busy={deleting}
          onConfirm={confirmDeleteTx}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </article>
  );
}

function ConfirmModal({
  title,
  message,
  confirmLabel = "Delete",
  cancelLabel = "Cancel",
  confirmClassName = "btn danger",
  busy = false,
  onConfirm,
  onCancel,
}) {
  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event) {
      if (event.key === "Escape" && !busy) onCancel();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [busy, onCancel]);

  return (
    <div
      className="modal-back confirm-back"
      onClick={() => !busy && onCancel()}
    >
      <div
        className="modal confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="confirm-title">{title}</h2>
        <p>{message}</p>
        <div className="editor-actions confirm-actions">
          <button
            className={confirmClassName}
            type="button"
            disabled={busy}
            onClick={onConfirm}
          >
            <BusyLabel busy={busy}>{confirmLabel}</BusyLabel>
          </button>
          <button
            className="btn"
            type="button"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function ConfigPanel({
  user,
  userId,
  categories,
  month,
  income,
  nextIncome = null,
  earlyWage = 0,
  canClaimEarlyWage = false,
  closed = false,
  remaining = 0,
  currency = "ALL",
  rates = null,
  heroPrefs,
  pulsePrefs = DEFAULT_PULSE_PREFS,
  savingsEntries = [],
  fixedTemplates: fixedTemplatesProp = [],
  accountBusy = false,
  accountAction = "",
  onAccountSettings,
  onSignOut,
  onSavingsChange,
  onHeroPref,
  onPulsePref,
  onSaved,
  onDeleted,
  onError,
}) {
  const bounds = monthDayBounds(month);
  const [drafts, setDrafts] = useState(() =>
    Object.fromEntries(categories.map((item) => [item.slug, item.name])),
  );
  const [editingSlug, setEditingSlug] = useState("");
  const [adding, setAdding] = useState("");
  const [savingSlug, setSavingSlug] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [currencyDraft, setCurrencyDraft] = useState(currency);
  const [currencySaving, setCurrencySaving] = useState(false);
  const [incomeOpen, setIncomeOpen] = useState(false);
  const [incomeValue, setIncomeValue] = useState(() =>
    moneyInputValue(income ?? 0, currency, rates),
  );
  const [incomeSaving, setIncomeSaving] = useState(false);
  const [confirmIncome, setConfirmIncome] = useState(false);
  const [pendingIncome, setPendingIncome] = useState(null);
  const [earlyWageSaving, setEarlyWageSaving] = useState(false);
  const [confirmEarlyWage, setConfirmEarlyWage] = useState(false);
  const [savingsOpen, setSavingsOpen] = useState(false);
  const [savingsAmount, setSavingsAmount] = useState("");
  const [savingsDate, setSavingsDate] = useState(() =>
    defaultDateInMonth(month),
  );
  const [savingsSource, setSavingsSource] = useState("account");
  const [savingsSaving, setSavingsSaving] = useState(false);
  const [savingsHistoryOpen, setSavingsHistoryOpen] = useState(false);
  const [fixedTemplates, setFixedTemplates] = useState(fixedTemplatesProp);
  const [fixedOpen, setFixedOpen] = useState(false);
  const [fixedAmount, setFixedAmount] = useState("");
  const [fixedDescription, setFixedDescription] = useState("");
  const [fixedCategory, setFixedCategory] = useState(
    () =>
      categories.find((item) => item.slug === "home")?.slug ||
      categories.find((item) => item.slug === "other")?.slug ||
      categories[0]?.slug ||
      "other",
  );
  const [fixedDay, setFixedDay] = useState(1);
  const [fixedSaving, setFixedSaving] = useState(false);
  const [fixedBusyId, setFixedBusyId] = useState(null);

  const savingsTotal = savingsBalance(savingsEntries);
  const accountLeft = Math.max(0, Number(remaining) || 0);
  const savingsHistory = [...savingsEntries].sort(
    (a, b) =>
      String(b.date).localeCompare(String(a.date)) ||
      String(b.id).localeCompare(String(a.id)),
  );
  const savingsHistoryLimit = 5;
  const savingsHistoryVisible = savingsHistoryOpen
    ? savingsHistory
    : savingsHistory.slice(0, savingsHistoryLimit);

  useEffect(() => {
    setIncomeValue(moneyInputValue(income ?? 0, currency, rates));
  }, [income, currency, rates]);

  useEffect(() => {
    setCurrencyDraft(currency);
  }, [currency]);

  useEffect(() => {
    setSavingsDate(defaultDateInMonth(month));
  }, [month]);

  useEffect(() => {
    setDrafts(
      Object.fromEntries(categories.map((item) => [item.slug, item.name])),
    );
  }, [categories]);

  useEffect(() => {
    if (
      !categories.some((item) => item.slug === fixedCategory) &&
      categories[0]
    ) {
      setFixedCategory(categories[0].slug);
    }
  }, [categories, fixedCategory]);

  useEffect(() => {
    setFixedTemplates(fixedTemplatesProp || []);
  }, [fixedTemplatesProp]);

  async function onSavingsSubmit(event) {
    event.preventDefault();
    const amount = parseMoney(savingsAmount, currency);
    const direction = savingsSource === "savings" ? "out" : "in";
    if (!amount) {
      onError("Enter a savings amount greater than zero.");
      return;
    }
    // Client-side checks use stored ALL totals; convert entered amount for compare.
    const amountAll = toAll(amount, currency, rates);
    if (amountAll == null) {
      onError("Exchange rates are unavailable right now.");
      return;
    }
    if (direction === "out" && amountAll > savingsTotal) {
      onError("Not enough in savings.");
      return;
    }
    if (direction !== "out" && amountAll > accountLeft) {
      onError(
        accountLeft <= 0
          ? "Nothing left on the account to move into savings."
          : `You only have ${lek(accountLeft)} left on the account.`,
      );
      return;
    }
    setSavingsSaving(true);
    try {
      const ledger = await createSavingsTransfer({
        amount,
        date: savingsDate,
        direction,
      });
      setSavingsAmount("");
      setSavingsOpen(false);
      setSavingsSource("account");
      onSavingsChange?.(ledger);
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSavingsSaving(false);
    }
  }

  async function saveName(slug) {
    const name = (drafts[slug] || "").trim();
    if (!name) {
      onError("Give the category a name.");
      return;
    }
    setSavingSlug(slug);
    try {
      onSaved(await renameCategory(slug, name, month));
      setEditingSlug("");
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSavingSlug("");
    }
  }

  async function addCategory(event) {
    event.preventDefault();
    const name = adding.trim();
    if (!name) {
      onError("Give the category a name.");
      return;
    }
    setSavingSlug("new");
    try {
      onSaved(await createCategory(name, month));
      setAdding("");
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSavingSlug("");
    }
  }

  async function removeCategory(slug) {
    if (slug === "other") {
      onError("Other stays — it’s the catch-all category.");
      return;
    }
    if (categories.length <= 1) {
      onError("Keep at least one category.");
      return;
    }
    const target = categories.find((item) => item.slug === slug);
    if (target?.hasRecords || target?.recordCount > 0) {
      onError("That category still has records. Move or delete them first.");
      return;
    }
    setSavingSlug(slug);
    try {
      const payload = await deleteCategory(slug, month);
      onSaved(payload);
      const nextQuick = readQuickCategorySlugs(
        userId,
        payload.categories || [],
      ).filter((item) => item !== slug);
      writeQuickCategorySlugs(userId, nextQuick);
      if (editingSlug === slug) setEditingSlug("");
      if (fixedCategory === slug) {
        setFixedCategory(
          payload.categories?.find((item) => item.slug === "other")?.slug ||
            payload.categories?.[0]?.slug ||
            "other",
        );
      }
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSavingSlug("");
    }
  }

  async function confirmDeleteUser() {
    setDeleting(true);
    try {
      const payload = await deleteCurrentUser();
      onError("");
      onDeleted(payload.users || []);
    } catch (err) {
      onError(err.message);
      setDeleting(false);
      setConfirmDelete(false);
    }
  }

  function applyFixedPayload(payload) {
    if (payload.templates) setFixedTemplates(payload.templates);
    if (payload.ledger) onSaved(payload.ledger);
    else if (payload.fixedTemplates) setFixedTemplates(payload.fixedTemplates);
  }

  async function onFixedSubmit(event) {
    event.preventDefault();
    const amount = parseMoney(fixedAmount, currency);
    if (!amount) {
      onError(
        currency === "ALL"
          ? "Enter the fixed amount as a whole number."
          : "Enter a valid fixed amount.",
      );
      return;
    }
    setFixedSaving(true);
    try {
      applyFixedPayload(
        await createFixedTemplate({
          amount,
          description: fixedDescription.trim(),
          category: fixedCategory,
          dayOfMonth: Number(fixedDay) || 1,
        }),
      );
      setFixedAmount("");
      setFixedDescription("");
      setFixedOpen(false);
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setFixedSaving(false);
    }
  }

  async function onFixedRemove(id) {
    setFixedBusyId(id);
    try {
      applyFixedPayload(await deleteFixedTemplate(id));
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setFixedBusyId(null);
    }
  }

  async function onIncomeSubmit(event) {
    event.preventDefault();
    const amount = parseMoneyAllowZero(incomeValue, currency);
    if (amount == null || amount < 0) {
      onError(
        currency === "ALL"
          ? "Enter the income as a whole number."
          : "Enter the income amount in your currency.",
      );
      return;
    }
    if (!closed) {
      setPendingIncome(amount);
      setConfirmIncome(true);
      return;
    }
    setIncomeSaving(true);
    try {
      onSaved(await saveIncome(month, amount));
      setIncomeOpen(false);
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setIncomeSaving(false);
    }
  }

  async function onConfirmIncomeNext() {
    if (pendingIncome == null) return;
    setIncomeSaving(true);
    try {
      onSaved(await saveIncome(month, pendingIncome, { scheduleNext: true }));
      setConfirmIncome(false);
      setPendingIncome(null);
      setIncomeOpen(false);
      setIncomeValue(moneyInputValue(income ?? 0, currency, rates));
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setIncomeSaving(false);
    }
  }

  async function onCurrencySave(event) {
    event.preventDefault();
    if (currencyDraft === currency) return;
    setCurrencySaving(true);
    try {
      const payload = await saveCurrency(currencyDraft, month);
      onSaved({
        ...(payload.ledger || {}),
        user: payload.user || payload.ledger?.user,
        currency: payload.currency || payload.ledger?.currency,
        rates: payload.rates || payload.ledger?.rates,
      });
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setCurrencySaving(false);
    }
  }

  async function onClaimEarlyWage() {
    setEarlyWageSaving(true);
    try {
      onSaved(await claimEarlyWage());
      setConfirmEarlyWage(false);
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setEarlyWageSaving(false);
    }
  }

  const label = user?.name || "this user";

  return (
    <>
      <section className="config-block config-enter">
        <h2>Income</h2>
        <p className="hint">
          Monthly income for {formatMonth(month)}. This is the base of your Left
          card.
          {!closed ? " Changes apply from next month." : ""}
        </p>
        {incomeOpen ? (
          <form
            className="income-form income-form-inline"
            onSubmit={onIncomeSubmit}
          >
            <label>
              Income amount
              <input
                value={incomeValue}
                inputMode="decimal"
                autoFocus
                onChange={(event) => setIncomeValue(event.target.value)}
              />
            </label>
            <button
              className="btn primary"
              type="submit"
              disabled={incomeSaving}
            >
              <BusyLabel busy={incomeSaving}>
                {closed ? "Save" : "Continue"}
              </BusyLabel>
            </button>
            <button
              className="btn"
              type="button"
              disabled={incomeSaving}
              onClick={() => {
                setIncomeOpen(false);
                setIncomeValue(moneyInputValue(income ?? 0, currency, rates));
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <div className="config-income-row">
            <strong className="figure config-income-amt">
              {lek(income || 0)}
            </strong>
            <button
              type="button"
              className="icon-btn pen-btn"
              aria-label="Edit income"
              onClick={() => setIncomeOpen(true)}
            >
              <PenIcon />
            </button>
          </div>
        )}
        {!closed && nextIncome != null ? (
          <p className="hint income-next-note">
            From {formatMonth(shiftMonth(month, 1))}: {lek(nextIncome)}.
          </p>
        ) : null}
        {!closed && (canClaimEarlyWage || earlyWage > 0) && (
          <div className="early-wage-row">
            {earlyWage > 0 ? (
              <p className="hint early-wage-done">
                Next month’s wage ({lek(earlyWage)}) is already in Left. When
                the new month opens it won’t be added again.
              </p>
            ) : (
              <p className="early-wage-prompt">
                Did you get your wage today?{" "}
                <button
                  type="button"
                  className="texty early-wage-cta"
                  disabled={earlyWageSaving || incomeSaving}
                  onClick={() => setConfirmEarlyWage(true)}
                >
                  Add it
                </button>
              </p>
            )}
          </div>
        )}
      </section>

      <section
        className="config-block config-enter"
        style={{ animationDelay: "40ms" }}
      >
        <h2>Savings</h2>
        <p className="hint">
          Record a move: take from the account into savings, or transfer savings
          back. Deposits leave Left; transfers back show up as money in.
        </p>
        {savingsOpen ? (
          <form className="savings-form" onSubmit={onSavingsSubmit}>
            <label>
              Amount
              <input
                value={savingsAmount}
                inputMode="decimal"
                placeholder={moneyInputValue(5000) || "5000"}
                autoFocus
                onChange={(event) => setSavingsAmount(event.target.value)}
              />
            </label>
            <label>
              From
              <select
                className={
                  savingsSource === "savings"
                    ? "savings-source out"
                    : "savings-source in"
                }
                value={savingsSource}
                onChange={(event) => setSavingsSource(event.target.value)}
                aria-label="Move from account or savings"
              >
                <option value="account">Account → savings</option>
                <option value="savings">Savings → account</option>
              </select>
            </label>
            <label>
              Date
              <input
                type="date"
                min={bounds.min}
                max={bounds.max}
                value={savingsDate}
                onChange={(event) => setSavingsDate(event.target.value)}
              />
            </label>
            <button
              className="btn primary"
              type="submit"
              disabled={savingsSaving}
            >
              <BusyLabel busy={savingsSaving}>Save</BusyLabel>
            </button>
            <button
              className="btn"
              type="button"
              disabled={savingsSaving}
              onClick={() => {
                setSavingsOpen(false);
                setSavingsAmount("");
                setSavingsSource("account");
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <div className="config-income-row">
            <strong className="figure config-income-amt">
              {lek(savingsTotal)}
            </strong>
            <button
              type="button"
              className="icon-btn pen-btn"
              aria-label="Add savings move"
              onClick={() => setSavingsOpen(true)}
            >
              <PenIcon />
            </button>
          </div>
        )}
        {savingsHistory.length === 0 ? (
          <p className="hint savings-empty">No savings moves yet.</p>
        ) : (
          <>
            <ul className="savings-list">
              {savingsHistoryVisible.map((entry) => (
                <li key={entry.id} className="savings-list-item">
                  <span className="savings-list-date">
                    {formatDay(entry.date)}
                  </span>
                  <span className="savings-list-flow">
                    {entry.direction === "out"
                      ? "Savings → account"
                      : "Account → savings"}
                  </span>
                  <span
                    className={
                      entry.direction === "out"
                        ? "savings-list-amt out"
                        : "savings-list-amt in"
                    }
                  >
                    {lek(entry.amount)}
                  </span>
                </li>
              ))}
            </ul>
            {savingsHistory.length > savingsHistoryLimit && (
              <button
                type="button"
                className="texty savings-more"
                onClick={() => setSavingsHistoryOpen((value) => !value)}
              >
                {savingsHistoryOpen
                  ? "Show less"
                  : `Read more (${savingsHistory.length - savingsHistoryLimit})`}
              </button>
            )}
          </>
        )}
      </section>

      <section
        className="config-block config-enter"
        style={{ animationDelay: "60ms" }}
      >
        <h2>Fixed transactions</h2>
        <p className="hint">
          Recurring bills like rent. Net adds them every month on the day you
          pick, marked as fixed.
        </p>
        {fixedOpen ? (
          <form className="savings-form fixed-form" onSubmit={onFixedSubmit}>
            <label>
              Amount
              <input
                value={fixedAmount}
                inputMode="decimal"
                placeholder={moneyInputValue(25000) || "25000"}
                autoFocus
                onChange={(event) => setFixedAmount(event.target.value)}
              />
            </label>
            <label>
              Day each month
              <select
                value={fixedDay}
                onChange={(event) => setFixedDay(Number(event.target.value))}
              >
                {Array.from({ length: 31 }, (_, index) => index + 1).map(
                  (day) => (
                    <option key={day} value={day}>
                      {day}
                    </option>
                  ),
                )}
              </select>
            </label>
            <label>
              Category
              <select
                value={fixedCategory}
                onChange={(event) => setFixedCategory(event.target.value)}
              >
                {categories.map((item) => (
                  <option key={item.slug} value={item.slug}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grow">
              Note
              <input
                value={fixedDescription}
                placeholder="optional · rent, wifi…"
                onChange={(event) => setFixedDescription(event.target.value)}
              />
            </label>
            <button
              className="btn primary"
              type="submit"
              disabled={fixedSaving}
            >
              <BusyLabel busy={fixedSaving}>Add fixed</BusyLabel>
            </button>
            <button
              className="btn"
              type="button"
              disabled={fixedSaving}
              onClick={() => {
                setFixedOpen(false);
                setFixedAmount("");
                setFixedDescription("");
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <div className="config-income-row">
            <strong className="figure config-income-amt">
              {fixedTemplates.length
                ? lek(
                    fixedTemplates.reduce(
                      (sum, item) => sum + (Number(item.amount) || 0),
                      0,
                    ),
                  )
                : lek(0)}
            </strong>
            <button
              type="button"
              className="icon-btn pen-btn"
              aria-label="Add fixed transaction"
              onClick={() => setFixedOpen(true)}
            >
              <PenIcon />
            </button>
          </div>
        )}
        {fixedTemplates.length === 0 ? (
          <p className="hint savings-empty">No fixed transactions yet.</p>
        ) : (
          <ul className="savings-list fixed-list">
            {fixedTemplates.map((item) => {
              const cat = categories.find((row) => row.slug === item.category);
              return (
                <li key={item.id} className="savings-list-item fixed-list-item">
                  <span
                    className="swatch"
                    style={{ background: cat?.color || "var(--muted)" }}
                    aria-hidden="true"
                  />
                  <span className="fixed-list-copy">
                    <strong>{item.description}</strong>
                    <small>
                      Day {item.dayOfMonth} · {cat?.name || item.category}
                    </small>
                  </span>
                  <span className="savings-list-amt in">
                    {lek(item.amount)}
                  </span>
                  <button
                    type="button"
                    className="texty"
                    disabled={fixedBusyId === item.id}
                    onClick={() => onFixedRemove(item.id)}
                  >
                    <BusyLabel busy={fixedBusyId === item.id}>Remove</BusyLabel>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        className="config-block config-enter"
        style={{ animationDelay: "80ms" }}
      >
        <h2>Home card</h2>
        <p className="hint">
          Choose what stays on the Left card. The big remaining amount always
          stays.
        </p>
        <div className="config-widgets">
          {HERO_PREF_OPTIONS.map((option, index) => {
            const on = Boolean(heroPrefs[option.key]);
            return (
              <button
                key={option.key}
                type="button"
                className={on ? "config-widget on" : "config-widget"}
                style={{ animationDelay: `${80 + index * 60}ms` }}
                aria-pressed={on}
                onClick={() => onHeroPref(option.key, !on)}
              >
                <span className="config-widget-check" aria-hidden="true">
                  {on ? "✓" : ""}
                </span>
                <span className="config-widget-copy">
                  <strong>{option.label}</strong>
                  <small>{option.hint}</small>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section
        className="config-block config-enter"
        style={{ animationDelay: "120ms" }}
      >
        <h2>Right now</h2>
        <p className="hint">
          Choose which pace metrics show on Home. Turn on only what you use.
        </p>
        <div className="config-widgets">
          {PULSE_PREF_OPTIONS.map((option, index) => {
            const on = Boolean(pulsePrefs[option.key]);
            return (
              <button
                key={option.key}
                type="button"
                className={on ? "config-widget on" : "config-widget"}
                style={{ animationDelay: `${120 + index * 40}ms` }}
                aria-pressed={on}
                onClick={() => onPulsePref?.(option.key, !on)}
              >
                <span className="config-widget-check" aria-hidden="true">
                  {on ? "✓" : ""}
                </span>
                <span className="config-widget-copy">
                  <strong>{option.label}</strong>
                  <small>{option.hint}</small>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <form
        className="config-block config-enter"
        style={{ animationDelay: "200ms" }}
        onSubmit={addCategory}
      >
        <h2>Categories</h2>
        <p className="hint">
          Rename or add one. Empty categories can be removed; ones with records
          stay until those lines are moved. Monthly fixed bills live in Fixed
          transactions above.
        </p>
        <div className="config-cat-grid">
          {categories.map((item, index) => {
            const dirty = (drafts[item.slug] || "").trim() !== item.name;
            const editing = editingSlug === item.slug;
            const hasRecords = Boolean(item.hasRecords || item.recordCount > 0);
            const canRemove =
              item.slug !== "other" && categories.length > 1 && !hasRecords;
            return (
              <div
                className={
                  editing ? "config-cat-card editing" : "config-cat-card"
                }
                key={item.slug}
                style={{ animationDelay: `${240 + index * 40}ms` }}
              >
                <span className="swatch" style={{ background: item.color }} />
                {editing ? (
                  <input
                    aria-label={`Name for ${item.name}`}
                    value={drafts[item.slug] || ""}
                    autoFocus
                    onChange={(event) =>
                      setDrafts({ ...drafts, [item.slug]: event.target.value })
                    }
                  />
                ) : (
                  <strong className="config-cat-name">{item.name}</strong>
                )}
                <div className="config-cat-actions">
                  {editing ? (
                    <button
                      className="btn"
                      type="button"
                      disabled={!dirty || savingSlug === item.slug}
                      onClick={() => saveName(item.slug)}
                    >
                      <BusyLabel busy={savingSlug === item.slug}>
                        Save
                      </BusyLabel>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="icon-btn pen-btn"
                        aria-label={`Edit ${item.name}`}
                        disabled={Boolean(savingSlug)}
                        onClick={() => setEditingSlug(item.slug)}
                      >
                        <PenIcon />
                      </button>
                      {canRemove ? (
                        <button
                          type="button"
                          className="icon-btn cat-remove-btn"
                          aria-label={`Remove ${item.name}`}
                          disabled={Boolean(savingSlug)}
                          onClick={() => removeCategory(item.slug)}
                        >
                          {savingSlug === item.slug ? (
                            <SpinnerIcon size={14} />
                          ) : (
                            "×"
                          )}
                        </button>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="settings-row add-row config-cat-add">
          <input
            aria-label="New category"
            placeholder="New category"
            value={adding}
            onChange={(event) => setAdding(event.target.value)}
          />
          <button
            className="btn primary"
            type="submit"
            disabled={savingSlug === "new"}
          >
            <BusyLabel busy={savingSlug === "new"}>Add</BusyLabel>
          </button>
        </div>
      </form>

      <div
        className="account-split config-enter"
        style={{ animationDelay: "260ms" }}
      >
        <section className="config-block account-split-card">
          <h2>Currency</h2>
          <p className="hint">
            Display and enter amounts in this currency. Totals stay stored in
            lek.
          </p>
          <form className="currency-form" onSubmit={onCurrencySave}>
            <label>
              Show amounts in
              <select
                value={currencyDraft}
                onChange={(event) => setCurrencyDraft(event.target.value)}
                aria-label="Currency"
              >
                {CURRENCIES.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
            </label>
            <button
              className="btn primary"
              type="submit"
              disabled={currencySaving || currencyDraft === currency}
            >
              <BusyLabel busy={currencySaving}>Save currency</BusyLabel>
            </button>
          </form>
          <p className="hint currency-rate-hint">
            {formatRateHint(currencyDraft, rates)}
            {rates?.asOf ? ` · as of ${rates.asOf}` : ""}
          </p>
        </section>

        <section className="config-block account-split-card">
          <h2>Account</h2>
          <p className="hint">Manage this login, or sign out on this device.</p>
          <div className="config-account-actions">
            <button
              className="btn"
              type="button"
              disabled={accountBusy || !onAccountSettings}
              onClick={onAccountSettings}
            >
              <BusyLabel busy={accountBusy && accountAction === "settings"}>
                Account settings
              </BusyLabel>
            </button>
            <button
              className="btn"
              type="button"
              disabled={accountBusy || !onSignOut}
              onClick={onSignOut}
            >
              <BusyLabel busy={accountBusy && accountAction === "signOut"}>
                Sign out
              </BusyLabel>
            </button>
          </div>
        </section>
      </div>

      <div
        className="settings-danger config-enter"
        style={{ animationDelay: "320ms" }}
      >
        <div className="settings-danger-copy">
          <h3>Remove this ledger</h3>
          <p>
            Wipe{user?.name ? ` ${user.name}'s` : " this"} income, categories,
            every line, local savings prefs, and the Hexclave sign-in for good.
            You’ll land back at create account after.
          </p>
        </div>
        <button
          className="btn danger"
          type="button"
          disabled={deleting}
          onClick={() => setConfirmDelete(true)}
        >
          <BusyLabel busy={deleting}>Delete account</BusyLabel>
        </button>
      </div>

      {confirmIncome && pendingIncome != null && (
        <ConfirmModal
          title="Use this income next month?"
          message={`Keep this month at ${lek(income || 0)}. Start ${formatMonth(shiftMonth(month, 1))} with ${formatUserAmount(pendingIncome, currency)}?`}
          confirmLabel="Yes"
          cancelLabel="No"
          confirmClassName="btn primary"
          busy={incomeSaving}
          onConfirm={onConfirmIncomeNext}
          onCancel={() => {
            if (incomeSaving) return;
            setConfirmIncome(false);
            setPendingIncome(null);
          }}
        />
      )}

      {confirmEarlyWage && (
        <ConfirmModal
          title="Add next month’s wage?"
          message={`Add ${lek(income || 0)} into Left now? This month stays open — when the new month starts, that wage won’t be added again.`}
          confirmLabel="Yes"
          cancelLabel="No"
          confirmClassName="btn primary"
          busy={earlyWageSaving}
          onConfirm={onClaimEarlyWage}
          onCancel={() => !earlyWageSaving && setConfirmEarlyWage(false)}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title="Delete account"
          message={`Delete ${label}? The ledger, local savings data, and Hexclave login are removed and cannot be undone.`}
          confirmLabel="Delete"
          busy={deleting}
          onConfirm={confirmDeleteUser}
          onCancel={() => setConfirmDelete(false)}
        />
      )}
    </>
  );
}
