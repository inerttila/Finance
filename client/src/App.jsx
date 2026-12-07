import { useEffect, useMemo, useRef, useState } from "react";
import { useHexclaveApp } from "@hexclave/react";
import {
  createCategory,
  createFixedTemplate,
  createSavingsTransfer,
  createTransaction,
  createUser,
  deleteCategory,
  deleteCurrentUser,
  deleteFixedTemplate,
  deleteTransaction,
  getBootstrap,
  getCategoryDefaults,
  getSession,
  getStoredUserId,
  importSavings,
  openNextMonth,
  renameCategory,
  claimEarlyWage,
  saveIncome,
  saveSiteMoney,
  scanInvoice,
  searchTransactions,
  setStoredUserId,
  suggest,
  updateTransaction,
} from "./api.js";
import { Html5Qrcode } from "html5-qrcode";
import {
  countLines,
  daysInMonth,
  defaultDateInMonth,
  formatDay,
  formatMonth,
  formatRunway,
  isWeekend,
  lek,
  monthDayBounds,
  monthPace,
  parseMoney,
  todayIso,
} from "./format.js";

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

const SAVINGS_CATEGORY = {
  slug: "__savings",
  name: "Savings",
  color: "#221e18",
};

function siteEntriesKey(userId, month) {
  return `finance-site-entries:${userId || "anon"}:${month || ""}`;
}

function normalizeSiteEntry(entry, month) {
  return {
    ...entry,
    title: entry.title || DEFAULT_SITE_TITLE,
    amount: Number(entry.amount) || 0,
    date: entry.date || defaultDateInMonth(month),
  };
}

function readSiteEntries(userId, month, fallbackAmount = 0) {
  try {
    const raw = localStorage.getItem(siteEntriesKey(userId, month));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((entry) => normalizeSiteEntry(entry, month));
      }
    }
  } catch {
    /* ignore */
  }
  if (fallbackAmount > 0) {
    const seeded = [
      normalizeSiteEntry(
        {
          id: "seed",
          title: DEFAULT_SITE_TITLE,
          amount: fallbackAmount,
          date: defaultDateInMonth(month),
        },
        month,
      ),
    ];
    writeSiteEntries(userId, month, seeded);
    return seeded;
  }
  return [];
}

function writeSiteEntries(userId, month, entries) {
  localStorage.setItem(siteEntriesKey(userId, month), JSON.stringify(entries));
}

function siteEntriesTotal(entries) {
  return entries.reduce((sum, item) => sum + (Number(item.amount) || 0), 0);
}

function addSiteEntry(userId, month, title, amount, date, fallbackAmount = 0) {
  const entries = readSiteEntries(userId, month, fallbackAmount);
  const next = [
    ...entries,
    normalizeSiteEntry(
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: (title || "").trim() || DEFAULT_SITE_TITLE,
        amount,
        date: date || defaultDateInMonth(month),
      },
      month,
    ),
  ];
  writeSiteEntries(userId, month, next);
  return next;
}

function updateSiteEntry(userId, month, entryId, patch, fallbackAmount = 0) {
  const entries = readSiteEntries(userId, month, fallbackAmount);
  const next = entries.map((entry) =>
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
  writeSiteEntries(userId, month, next);
  return next;
}

function deleteSiteEntry(userId, month, entryId, fallbackAmount = 0) {
  const entries = readSiteEntries(userId, month, fallbackAmount);
  const next = entries.filter((entry) => entry.id !== entryId);
  writeSiteEntries(userId, month, next);
  return next;
}

function savingsKey(userId) {
  return `finance-savings:${userId || "anon"}`;
}

function normalizeSavingsEntry(entry) {
  return {
    id: entry.id,
    amount: Number(entry.amount) || 0,
    date: entry.date || "",
    direction: entry.direction === "out" ? "out" : "in",
  };
}

function readLocalSavingsEntries(userId) {
  try {
    const raw = localStorage.getItem(savingsKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map(normalizeSavingsEntry);
      }
    }
  } catch {
    /* ignore */
  }
  return [];
}

function clearLocalSavingsEntries(userId) {
  try {
    localStorage.removeItem(savingsKey(userId));
    localStorage.setItem(`finance-savings-migrated:${userId || "anon"}`, "1");
  } catch {
    /* ignore */
  }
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

const DEFAULT_QUICK_CATEGORY_SLUGS = [
  "coffee",
  "eating-out",
  "groceries",
  "fuel",
  "home",
  "other",
];

function quickCategoriesKey(userId) {
  return `finance-quick-categories:${userId || "anon"}`;
}

function readQuickCategorySlugs(userId, categories = []) {
  const available = new Set(categories.map((item) => item.slug));
  try {
    const raw = localStorage.getItem(quickCategoriesKey(userId));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed
          .map((slug) => String(slug || "").trim())
          .filter((slug) => slug && (!available.size || available.has(slug)));
        if (cleaned.length) return cleaned.slice(0, 8);
      }
    }
  } catch {
    /* fall through */
  }
  const defaults = DEFAULT_QUICK_CATEGORY_SLUGS.filter(
    (slug) => !available.size || available.has(slug),
  );
  if (defaults.length) return defaults;
  return categories.slice(0, 6).map((item) => item.slug);
}

function writeQuickCategorySlugs(userId, slugs) {
  localStorage.setItem(
    quickCategoriesKey(userId),
    JSON.stringify(slugs.slice(0, 8)),
  );
}

function clearFinanceLocalData(userId) {
  const id = userId || "anon";
  const exact = new Set([
    savingsKey(id),
    heroPrefsKey(id),
    pulsePrefsKey(id),
    quickCategoriesKey(id),
    `finance-pie-open:${id}`,
    `finance-categories-open:${id}`,
  ]);
  const sitePrefix = `finance-site-entries:${id}:`;
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (exact.has(key) || key.startsWith(sitePrefix)) keys.push(key);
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
  const [person, setPerson] = useState("all");
  const [query, setQuery] = useState("");
  const [addTarget, setAddTarget] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [loadId, setLoadId] = useState(0);
  const [welcomeName, setWelcomeName] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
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

  function applyPayload(payload) {
    setData(payload);
    if (payload.month !== month) setMonth(payload.month);
  }

  async function onCreateUser(name, net, categories) {
    const payload = await createUser(name, net, categories);
    setUsers(payload.users);
    setStoredUserId(payload.user.id);
    setUserId(payload.user.id);
    setMonth(payload.ledger?.month || "");
    setData(payload.ledger);
    setUserMenuOpen(false);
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
      setUserMenuOpen(false);
      setScreen("auth");
    } catch (err) {
      setError(
        err.humanReadableMessage || err.message || "Could not sign out.",
      );
    } finally {
      setAuthBusy(false);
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
    setAuthBusy(true);
    setError("");
    setUserMenuOpen(false);
    try {
      await hexclave.redirectToAccountSettings();
    } catch (err) {
      setError(
        err.humanReadableMessage ||
          err.message ||
          "Could not open account settings.",
      );
      setAuthBusy(false);
    }
  }

  const filtered = useMemo(() => {
    if (!data) return [];
    const needle = query.trim().toLowerCase();
    return data.transactions
      .filter((tx) => {
        if (category !== "all" && tx.category !== category) return false;
        if (person !== "all" && !tx.people.includes(person)) return false;
        if (!needle) return true;
        const haystack =
          `${tx.description} ${tx.people.join(" ")}`.toLowerCase();
        return haystack.includes(needle);
      })
      .slice()
      .sort((a, b) => {
        if (a.spentOn !== b.spentOn) return b.spentOn.localeCompare(a.spentOn);
        return b.id - a.id;
      });
  }, [data, category, person, query]);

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

  const filtersOn =
    category !== "all" || person !== "all" || query.trim() !== "";

  const siteEntries = useMemo(() => {
    if (!data) return [];
    return readSiteEntries(userId, data.month, data.site || 0);
  }, [data, userId, data?.month, data?.site]);

  const savingsEntries = useMemo(
    () => (data?.savings || []).map(normalizeSavingsEntry),
    [data?.savings],
  );

  useEffect(() => {
    if (!userId || !data) return undefined;
    let cancelled = false;
    const local = readLocalSavingsEntries(userId);
    if (!local.length) return undefined;
    if ((data.savings || []).length > 0) {
      clearLocalSavingsEntries(userId);
      return undefined;
    }
    importSavings(local)
      .then((payload) => {
        if (cancelled) return;
        clearLocalSavingsEntries(userId);
        if (payload?.ledger) applyPayload(payload.ledger);
      })
      .catch(() => {
        /* keep local copy if import fails; retry next load */
      });
    return () => {
      cancelled = true;
    };
  }, [userId, data?.user?.id]);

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

  const displayCategories = useMemo(() => {
    if (!data) return [];
    const base = data.categories.map((item) => ({ ...item }));
    // Only show Savings on months that actually moved money into savings.
    if (savingsMonthTotal > 0) {
      base.push({
        ...SAVINGS_CATEGORY,
        total: savingsMonthTotal,
        count: savingsMonthDeposits.length,
      });
    }
    return base;
  }, [data, savingsMonthTotal, savingsMonthDeposits.length]);

  const categorySpent = (data?.spent || 0) + savingsMonthTotal;

  const effectiveRemaining = data
    ? data.remaining - savingsFlow.monthIn + savingsFlow.monthOut
    : 0;

  const savingsOnly = category === SAVINGS_CATEGORY.slug;

  const ledgerDays = useMemo(() => {
    const byDate = new Map();
    for (const group of groups) {
      byDate.set(group.date, {
        date: group.date,
        items: group.items,
        moneyIn: [],
        savingsIn: [],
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
            day = { date, items: [], moneyIn: [], savingsIn: [], total: 0 };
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
          day = { date, items: [], moneyIn: [], savingsIn: [], total: 0 };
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
    return [...byDate.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [
    groups,
    siteEntries,
    savingsEntries,
    filtersOn,
    savingsOnly,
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
    setPerson("all");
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
            <UserMenu
              user={currentUser}
              authLabel={authUser?.primaryEmail || authUser?.displayName || ""}
              open={userMenuOpen}
              busy={authBusy}
              onToggle={() => setUserMenuOpen((value) => !value)}
              onClose={() => setUserMenuOpen(false)}
              onAccountSettings={onAccountSettings}
              onSignOut={onSignOut}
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

              {data.people.length > 0 && (
                <div className="rail-block">
                  <h2>Names in the notes</h2>
                  <div className="person-list">
                    {data.people.map((item) => {
                      const active = person === item.name;
                      return (
                        <button
                          key={item.name}
                          type="button"
                          className={active ? "person on" : "person"}
                          aria-pressed={active}
                          onClick={() => setPerson(active ? "all" : item.name)}
                        >
                          <span>{item.name}</span>
                          <strong className="figure">{lek(item.total)}</strong>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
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
                        userId={userId}
                        month={data.month}
                        currentTotal={data.site || 0}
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
            copy="Tune Home cards, rename categories, or remove this ledger."
          />
          <ConfigPanel
            user={currentUser || data.user}
            userId={userId}
            categories={data.categories}
            month={data.month}
            income={data.income}
            earlyWage={data.earlyWage || 0}
            canClaimEarlyWage={Boolean(data.canClaimEarlyWage)}
            closed={Boolean(data.closed)}
            remaining={effectiveRemaining}
            heroPrefs={heroPrefs}
            pulsePrefs={pulsePrefs}
            savingsEntries={savingsEntries}
            fixedTemplates={data.fixedTemplates || []}
            onSavingsChange={applyPayload}
            onHeroPref={updateHeroPref}
            onPulsePref={updatePulsePref}
            onSaved={(payload) => {
              applyPayload(payload);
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
                setUserMenuOpen(false);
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
  const amountText = String(Number(amount) || 0);
  return amountText.includes(digits);
}

function SearchPanel({
  userId,
  categories,
  monthList,
  savingsEntries = [],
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
    for (const item of monthList || []) {
      if (readSiteEntries(userId, item.month, 0).length > 0) {
        keys.add(item.month);
      }
    }
    return [...keys].sort((a, b) => b.localeCompare(a));
  }, [monthList, userId, savingsEntries]);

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
      if (needle) {
        const lower = needle.toLowerCase();
        const savingsMatch = !category || category === SAVINGS_CATEGORY.slug;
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
        if (!category) {
          for (const monthItem of monthList || []) {
            if (monthFilter && monthItem.month !== monthFilter) continue;
            for (const entry of readSiteEntries(userId, monthItem.month, 0)) {
              if (!inDay(entry.date)) continue;
              if (
                matchesSearchNeedle(
                  `${entry.title} money in`,
                  lower,
                  entry.amount,
                )
              ) {
                local.push({
                  kind: "money-in",
                  id: `money-in:${monthItem.month}:${entry.id}`,
                  amount: entry.amount,
                  description: entry.title,
                  spentOn: entry.date,
                  people: [],
                });
              }
            }
          }
        }
      } else if (
        category === SAVINGS_CATEGORY.slug ||
        (!category && (monthFilter || dayFilter))
      ) {
        if (!category || category === SAVINGS_CATEGORY.slug) {
          for (const entry of savingsEntries) {
            if (!inMonth(entry.date) || !inDay(entry.date)) continue;
            if (category && category !== SAVINGS_CATEGORY.slug) continue;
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
        if (!category) {
          for (const monthItem of monthList || []) {
            if (monthFilter && monthItem.month !== monthFilter) continue;
            for (const entry of readSiteEntries(userId, monthItem.month, 0)) {
              if (!inDay(entry.date)) continue;
              local.push({
                kind: "money-in",
                id: `money-in:${monthItem.month}:${entry.id}`,
                amount: entry.amount,
                description: entry.title,
                spentOn: entry.date,
                people: [],
              });
            }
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

    if (category === SAVINGS_CATEGORY.slug && !needle) {
      setResults(collectLocal());
      setLoading(false);
      return undefined;
    }

    setLoading(true);
    const apiCategory =
      category && category !== SAVINGS_CATEGORY.slug ? category : "";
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
    const savingsTotal = Math.max(0, savingsBalance(savingsEntries));
    if (savingsTotal > 0) {
      list.push({
        slug: SAVINGS_CATEGORY.slug,
        name: SAVINGS_CATEGORY.name,
        color: SAVINGS_CATEGORY.color,
      });
    }
    return list;
  }, [categories, savingsEntries]);

  const active = Boolean(needle || category || monthFilter || dayFilter);
  const pendingQuery = draft.trim() !== needle;
  const searching =
    loading || (pendingQuery && Boolean(draft.trim() || category || monthFilter || dayFilter));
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
      <label className={searching ? "search-field is-searching" : "search-field"}>
        <span className="sr-only">Search spending</span>
        <input
          type="search"
          value={draft}
          placeholder="Amount or name…"
          autoFocus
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
                setDayFilter((current) =>
                  current === item.id ? "" : item.id,
                )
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
                            {item.people?.length > 0 && (
                              <span className="tag">
                                {item.people.join(", ")}
                              </span>
                            )}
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
    const amount = Number(String(net).replace(/\s/g, ""));
    if (!Number.isInteger(amount) || amount < 0) {
      setLocalError("Enter the income as a whole number.");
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
    const amount = Number(String(net).replace(/\s/g, ""));
    const cleaned = categories
      .map((item) => ({ ...item, name: item.name.trim().replace(/\s+/g, " ") }))
      .filter((item) => item.name);
    if (!cleaned.length) {
      setLocalError("Keep at least one category.");
      return;
    }
    setSaving(true);
    setLocalError("");
    try {
      await onCreated(cleanName, amount, cleaned);
    } catch (err) {
      setLocalError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const titles = ["Your name", "Your income", "Your categories"];
  const hints = [
    "This is how you’ll show up on your ledger.",
    "How much income do you start this month with?",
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
      <section className="start-flow">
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
            <label>
              Income amount
              <input
                value={net}
                autoFocus
                inputMode="numeric"
                placeholder="Your income"
                onChange={(event) => setNet(event.target.value)}
              />
            </label>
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
            <div className="config-cat-grid start-cat-grid">
              {categories.map((item, index) => {
                const editing = editingSlug === item.slug;
                return (
                  <div
                    className={
                      editing ? "config-cat-card editing" : "config-cat-card"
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
                      <strong className="config-cat-name">{item.name}</strong>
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

function UserMenu({
  user,
  authLabel,
  open,
  busy,
  onToggle,
  onClose,
  onAccountSettings,
  onSignOut,
}) {
  useEffect(() => {
    if (!open) return undefined;
    function onDoc(event) {
      if (!event.target.closest(".user-menu")) onClose();
    }
    function onKey(event) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", onDoc);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const color = avatarColor(user.id);

  return (
    <div className={open ? "user-menu open" : "user-menu"}>
      <button
        type="button"
        className="avatar-btn"
        aria-label={`${user.name} account menu`}
        aria-expanded={open}
        onClick={onToggle}
        style={{ background: color }}
      >
        {user.initial}
      </button>
      <small className="user-menu-name">{user.name}</small>
      {open && (
        <div className="user-menu-panel" role="menu">
          <div className="user-menu-head">
            <span className="avatar" style={{ background: color }}>
              {user.initial}
            </span>
            <div className="user-menu-meta">
              <strong>{user.name}</strong>
              {authLabel ? <span>{authLabel}</span> : null}
            </div>
          </div>
          <div className="user-menu-divider" />
          <button
            type="button"
            className="user-menu-item"
            role="menuitem"
            disabled={busy}
            onClick={onAccountSettings}
          >
            <span className="user-menu-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="16" height="16">
                <path
                  fill="currentColor"
                  d="M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zm0 2c-4.2 0-8 2.1-8 4.7V21h16v-2.3c0-2.6-3.8-4.7-8-4.7z"
                />
              </svg>
            </span>
            Account settings
          </button>
          <div className="user-menu-divider" />
          <button
            type="button"
            className="user-menu-item danger"
            role="menuitem"
            disabled={busy}
            onClick={onSignOut}
          >
            <span className="user-menu-icon" aria-hidden="true">
              {busy ? (
                <SpinnerIcon size={16} />
              ) : (
                <svg viewBox="0 0 24 24" width="16" height="16">
                  <path
                    fill="currentColor"
                    d="M10 4v2h8v12h-8v2h10V4H10zm-1.3 5.3L6.4 12l2.3 2.7-1.4 1.2L3.6 12l3.7-3.9 1.4 1.2z"
                  />
                </svg>
              )}
            </span>
            Sign out
          </button>
        </div>
      )}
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
  // Day-to-day pace: expenses only (ignore fixed + savings transfers).
  const pace = monthPace(
    data.month,
    pool,
    data.spent - fixedSpent,
    left,
    data.transactions,
    todayIso(),
    savingsEntries,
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
        <BalanceChart points={pace.points} income={pool} />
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

function BalanceChart({ points, income }) {
  if (points.length === 0) {
    return (
      <p className="empty">
        The line starts on the first day of the month, from the income.
      </p>
    );
  }
  const width = 640;
  const height = 188;
  const pad = { l: 4, r: 4, t: 16, b: 24 };
  const values = points.map((point) => point.left);
  const max = Math.max(income, ...values, 1);
  const min = Math.min(0, ...values);
  const span = max - min || 1;
  const xAt = (index) =>
    pad.l + (index / Math.max(points.length - 1, 1)) * (width - pad.l - pad.r);
  const yAt = (value) =>
    pad.t + (1 - (value - min) / span) * (height - pad.t - pad.b);
  const line = points
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"}${xAt(index).toFixed(1)} ${yAt(point.left).toFixed(1)}`,
    )
    .join(" ");
  const area = `${line} L${xAt(points.length - 1).toFixed(1)} ${yAt(min).toFixed(1)} L${xAt(0).toFixed(1)} ${yAt(min).toFixed(1)} Z`;
  const last = points[points.length - 1];
  const stroke = last.left < 0 ? "#9c3b2e" : "#1e6b45";
  const labelIndexes = points
    .map((point, index) => ({ point, index }))
    .filter(({ point, index }) => {
      if (point.open) return true;
      if (index === points.length - 1) return true;
      if (points.length <= 10) return !point.open;
      return point.day % 7 === 1 && !point.open;
    })
    // Keep one label per day number (opening + end-of-day 1 both say "1").
    .filter(({ point }, pos, list) =>
      point.open
        ? true
        : !list.slice(0, pos).some(
            (item) => !item.point.open && item.point.day === point.day,
          ),
    );
  const summary = `Left started at ${lek(income)} and is ${lek(last.left)} after day ${last.day}.`;

  return (
    <svg
      className="balance-chart"
      viewBox={`0 0 ${width} ${height}`}
      role="img"
      aria-label={summary}
    >
      <path
        d={area}
        fill={last.left < 0 ? "rgba(156,59,46,0.12)" : "rgba(30,107,69,0.14)"}
      />
      {min < 0 && (
        <line
          x1={pad.l}
          x2={width - pad.r}
          y1={yAt(0)}
          y2={yAt(0)}
          stroke="rgba(34,30,24,0.18)"
        />
      )}
      <path
        d={line}
        fill="none"
        stroke={stroke}
        strokeWidth="2.5"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
      {labelIndexes.map(({ point, index }) => (
        <text
          key={`${point.open ? "open" : "day"}-${point.day}-${index}`}
          x={xAt(index)}
          y={height - 6}
          textAnchor={
            index === 0
              ? "start"
              : index === points.length - 1
                ? "end"
                : "middle"
          }
        >
          {point.day}
        </text>
      ))}
    </svg>
  );
}

function SiteMoneyForm({
  userId,
  month,
  currentTotal = 0,
  onSaved,
  onError,
  onCancel,
}) {
  const bounds = monthDayBounds(month);
  const [title, setTitle] = useState(DEFAULT_SITE_TITLE);
  const [siteValue, setSiteValue] = useState("");
  const [spentOn, setSpentOn] = useState(() => defaultDateInMonth(month));
  const [saving, setSaving] = useState(false);

  async function onSubmit(event) {
    event.preventDefault();
    const parsed = Number(String(siteValue).replace(/\s/g, ""));
    if (!Number.isInteger(parsed) || parsed <= 0) {
      onError("Enter a money-in amount greater than zero.");
      return;
    }
    if (!title.trim()) {
      onError("Give this money-in a title.");
      return;
    }
    setSaving(true);
    try {
      const entries = addSiteEntry(
        userId,
        month,
        title,
        parsed,
        spentOn,
        currentTotal,
      );
      const total = siteEntriesTotal(entries);
      onSaved(await saveSiteMoney(month, total));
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
          inputMode="numeric"
          placeholder="5000"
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
        <button className="btn" type="button" onClick={onCancel} disabled={saving}>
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
            userId={userId}
            month={data.month}
            currentTotal={site}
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

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatAddDate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return `${SHORT_MONTHS[month - 1]} ${day}, ${year}`;
}

function clampDateToMonth(iso, monthKey) {
  const bounds = monthDayBounds(monthKey);
  if (!iso) return defaultDateInMonth(monthKey);
  if (iso < bounds.min) return bounds.min;
  if (iso > bounds.max) return bounds.max;
  return iso;
}

function ScanInvoiceModal({
  userId,
  categories,
  monthKey,
  onClose,
  onSaved,
  onError,
}) {
  const [phase, setPhase] = useState("scan");
  const [paste, setPaste] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [camError, setCamError] = useState("");
  const [camReady, setCamReady] = useState(false);
  const [camKey, setCamKey] = useState(0);
  const [draft, setDraft] = useState(null);
  const [fixed, setFixed] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const [quickSlugs] = useState(() =>
    readQuickCategorySlugs(userId, categories),
  );
  const dateRef = useRef(null);
  const scannerRef = useRef(null);
  const handledRef = useRef(false);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event) {
      if (event.key === "Escape" && !saving && !loading) onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, saving, loading]);

  useEffect(() => {
    if (phase !== "scan") return undefined;
    handledRef.current = false;
    setCamReady(false);
    setCamError("");
    let scanner;
    let cancelled = false;

    (async () => {
      try {
        scanner = new Html5Qrcode("fiscal-qr-reader", { verbose: false });
        scannerRef.current = scanner;
        await scanner.start(
          { facingMode: "environment" },
          {
            fps: 8,
            qrbox: { width: 220, height: 220 },
            aspectRatio: 1,
          },
          async (decoded) => {
            if (handledRef.current || cancelled) return;
            handledRef.current = true;
            try {
              await scanner.stop();
            } catch {
              /* already stopped */
            }
            await lookup(decoded);
          },
        );
        if (!cancelled) {
          setCamError("");
          setCamReady(true);
        }
      } catch (err) {
        if (!cancelled) {
          setCamReady(false);
          setCamError(
            err?.message?.includes("Permission")
              ? "Camera permission is needed, or paste the invoice link below."
              : "Camera is unavailable here. Paste the invoice link below.",
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      setCamReady(false);
      const active = scannerRef.current;
      scannerRef.current = null;
      if (active?.isScanning) {
        active.stop().catch(() => {});
      }
    };
  }, [phase, camKey]);

  async function lookup(raw) {
    setLoading(true);
    setCamError("");
    try {
      const invoice = await scanInvoice(raw);
      setDraft({
        description: invoice.description,
        amount: String(invoice.amount),
        category: invoice.category || "other",
        spentOn: clampDateToMonth(invoice.spentOn, monthKey),
        seller: invoice.seller,
        invoiceNumber: invoice.invoiceNumber,
        items: invoice.items || [],
      });
      setPhase("review");
      onError("");
    } catch (err) {
      handledRef.current = false;
      setPhase("scan");
      setCamKey((value) => value + 1);
      setCamError(err.message);
      onError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(event) {
    event.preventDefault();
    const parsed = parseMoney(draft.amount);
    if (!parsed) {
      onError("Enter an amount.");
      return;
    }
    const selected = categories.find((item) => item.slug === draft.category);
    const note =
      draft.description.trim() ||
      selected?.name ||
      draft.category ||
      "Other";
    setSaving(true);
    try {
      onSaved(
        await createTransaction({
          amount: parsed,
          description: note,
          category: draft.category,
          spentOn: draft.spentOn,
          fixed,
        }),
      );
      onError("");
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  }

  function openDatePicker() {
    const input = dateRef.current;
    if (!input) return;
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
        return;
      } catch {
        /* fall through */
      }
    }
    input.focus();
    input.click();
  }

  const bounds = monthDayBounds(monthKey);
  const bySlug = useMemo(
    () => new Map(categories.map((item) => [item.slug, item])),
    [categories],
  );
  const quickCategories = useMemo(
    () => quickSlugs.map((slug) => bySlug.get(slug)).filter(Boolean),
    [bySlug, quickSlugs],
  );
  const moreCategories = useMemo(() => {
    const quick = new Set(quickSlugs);
    return categories.filter((item) => !quick.has(item.slug));
  }, [categories, quickSlugs]);
  const visibleCategories = showAllCats
    ? [...quickCategories, ...moreCategories]
    : quickCategories;
  const selectedCategory = draft
    ? bySlug.get(draft.category)
    : null;

  useEffect(() => {
    if (!draft || showAllCats) return;
    if (quickSlugs.includes(draft.category)) return;
    if (moreCategories.some((item) => item.slug === draft.category)) {
      setShowAllCats(true);
    }
  }, [draft, moreCategories, quickSlugs, showAllCats]);

  return (
    <div
      className="modal-back add-back"
      onClick={() => !loading && !saving && onClose()}
    >
      <div
        className="modal add-sheet scan-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="scan-invoice-title"
        onClick={(event) => event.stopPropagation()}
      >
        {phase === "scan" && (
          <>
            <div className="add-sheet-head">
              <div className="add-sheet-titles">
                <h2 id="scan-invoice-title">Scan fiscal QR</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                disabled={loading || saving}
                onClick={onClose}
              >
                ×
              </button>
            </div>
            <div className="scan-body">
              {camError || !camReady ? (
                <p className="hint">
                  {camError
                    ? "Paste the verify link from a Tatime fiscal invoice."
                    : "Checking camera… You can also paste the verify link below."}
                </p>
              ) : (
                <>
                  <p className="hint scan-hint-mobile">
                    Point the camera at the QR on a Tatime fiscal invoice.
                  </p>
                  <p className="hint scan-hint-desktop">
                    Point the camera at the QR on a Tatime fiscal invoice, or
                    paste the verify link.
                  </p>
                </>
              )}
              <div
                id="fiscal-qr-reader"
                className={
                  camReady ? "scan-camera scan-camera-on" : "scan-camera"
                }
                key={camKey}
                aria-hidden={!camReady}
              />
              {loading && <p className="hint">Reading invoice…</p>}
              {camError && (
                <p className="banner" role="alert">
                  {camError}
                </p>
              )}
              <label className="scan-paste">
                Invoice link
                <textarea
                  rows={3}
                  value={paste}
                  placeholder="https://efiskalizimi-app.tatime.gov.al/invoice-check/#/verify?iic=…"
                  onChange={(event) => setPaste(event.target.value)}
                />
              </label>
              <div className="editor-actions">
                <button
                  className="btn primary scan-paste-action"
                  type="button"
                  disabled={loading || !paste.trim()}
                  onClick={() => lookup(paste)}
                >
                  {loading ? "Reading…" : "Read link"}
                </button>
                <button className="btn" type="button" onClick={onClose}>
                  Cancel
                </button>
              </div>
            </div>
          </>
        )}

        {phase === "review" && draft && (
          <form className="editor add-form" onSubmit={onSubmit}>
            <div className="add-sheet-head">
              <div className="add-sheet-titles">
                <h2 id="scan-invoice-title">Confirm expense</h2>
                {draft.seller ? (
                  <p className="hint add-scan-seller">From {draft.seller}</p>
                ) : null}
              </div>
              <div className="add-head-meta">
                <button
                  type="button"
                  className="add-date-btn"
                  onClick={openDatePicker}
                  aria-label={`Date ${formatAddDate(draft.spentOn)}. Change date`}
                >
                  <span className="add-date-ico" aria-hidden="true">
                    ▤
                  </span>
                  <span>{formatAddDate(draft.spentOn)}</span>
                  <span className="add-date-edit" aria-hidden="true">
                    ✎
                  </span>
                </button>
                <button
                  type="button"
                  className={fixed ? "add-fixed-pill on" : "add-fixed-pill"}
                  aria-pressed={fixed}
                  onClick={() => setFixed((value) => !value)}
                >
                  Fixed
                </button>
              </div>
              <input
                ref={dateRef}
                className="add-date-input"
                type="date"
                min={bounds.min}
                max={bounds.max}
                value={draft.spentOn}
                tabIndex={-1}
                aria-hidden="true"
                onChange={(event) =>
                  setDraft({ ...draft, spentOn: event.target.value })
                }
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                disabled={saving}
                onClick={onClose}
              >
                ×
              </button>
            </div>

            <label className="add-amount">
              Amount
              <input
                value={draft.amount}
                inputMode="numeric"
                autoFocus
                onChange={(event) =>
                  setDraft({ ...draft, amount: event.target.value })
                }
              />
            </label>

            <div className="add-cats-block">
              <div className="add-cats-head">
                <span>Category</span>
              </div>
              <div className="add-cats" role="group" aria-label="Category">
                {visibleCategories.map((item) => {
                  const on = draft.category === item.slug;
                  return (
                    <button
                      key={item.slug}
                      type="button"
                      className={on ? "add-cat on" : "add-cat"}
                      aria-pressed={on}
                      onClick={() =>
                        setDraft({ ...draft, category: item.slug })
                      }
                    >
                      <span
                        className="add-cat-dot"
                        style={{
                          background: `${item.color}22`,
                          color: item.color,
                        }}
                        aria-hidden="true"
                      >
                        <span style={{ background: item.color }} />
                      </span>
                      {item.name}
                      {on ? (
                        <span className="add-cat-check" aria-hidden="true">
                          ✓
                        </span>
                      ) : null}
                    </button>
                  );
                })}
                {!showAllCats && moreCategories.length > 0 ? (
                  <button
                    type="button"
                    className="add-cat add-cat-more"
                    onClick={() => setShowAllCats(true)}
                    aria-label="More categories"
                  >
                    <span className="add-cat-dot more" aria-hidden="true">
                      ···
                    </span>
                    More
                  </button>
                ) : null}
              </div>
              <div className="add-cats-tools">
                {moreCategories.length > 0 ? (
                  <button
                    type="button"
                    className="add-cats-all"
                    onClick={() => setShowAllCats((open) => !open)}
                  >
                    {showAllCats ? "Less" : "All categories"}
                    <span aria-hidden="true">
                      {showAllCats ? " ↑" : " ›"}
                    </span>
                  </button>
                ) : null}
              </div>
            </div>

            <label className="add-note">
              What it was
              <input
                value={draft.description}
                placeholder={
                  selectedCategory?.name
                    ? `optional · ${selectedCategory.name}`
                    : "optional"
                }
                onChange={(event) =>
                  setDraft({ ...draft, description: event.target.value })
                }
              />
            </label>

            {draft.items?.length > 1 && (
              <ul className="scan-items">
                {draft.items.map((item, index) => (
                  <li key={`${item.name}-${index}`}>
                    <span>{item.name}</span>
                    <strong>{lek(item.amount)}</strong>
                  </li>
                ))}
              </ul>
            )}

            <button
              className="btn primary add-submit"
              type="submit"
              disabled={saving}
            >
              <BusyLabel busy={saving}>Add expense</BusyLabel>
            </button>
            <button
              className="btn add-scan-again"
              type="button"
              disabled={saving}
              onClick={() => {
                setDraft(null);
                setFixed(false);
                setShowAllCats(false);
                setCamKey((value) => value + 1);
                setPhase("scan");
              }}
            >
              Scan again
            </button>
          </form>
        )}
      </div>
    </div>
  );
}

function AddExpenseModal({
  userId,
  categories,
  monthKey,
  onClose,
  onSaved,
  onError,
}) {
  const [flash, setFlash] = useState("");

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose]);

  useEffect(() => {
    if (!flash) return undefined;
    const id = setTimeout(() => setFlash(""), 1600);
    return () => clearTimeout(id);
  }, [flash]);

  return (
    <div className="modal-back add-back" onClick={onClose}>
      <div
        className="modal add-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-expense-title"
        onClick={(event) => event.stopPropagation()}
      >
        <AddForm
          userId={userId}
          categories={categories}
          monthKey={monthKey}
          onClose={onClose}
          onSaved={onSaved}
          flash={flash}
          onAdded={(amount) => setFlash(`Added ${lek(amount)}`)}
          onError={onError}
        />
      </div>
    </div>
  );
}

function AddForm({
  userId,
  categories,
  monthKey,
  onClose,
  onSaved,
  flash,
  onAdded,
  onError,
}) {
  const bounds = monthDayBounds(monthKey);
  const amountRef = useRef(null);
  const dateRef = useRef(null);
  const [amount, setAmount] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState(
    () =>
      categories.find((item) => item.slug === "other")?.slug ||
      categories[0]?.slug ||
      "other",
  );
  const [spentOn, setSpentOn] = useState(() => defaultDateInMonth(monthKey));
  const [fixed, setFixed] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showAllCats, setShowAllCats] = useState(false);
  const [editingQuick, setEditingQuick] = useState(false);
  const [quickSlugs, setQuickSlugs] = useState(() =>
    readQuickCategorySlugs(userId, categories),
  );
  const [dragSlug, setDragSlug] = useState(null);
  const [overSlug, setOverSlug] = useState(null);
  const dragSlugRef = useRef(null);

  const bySlug = useMemo(
    () => new Map(categories.map((item) => [item.slug, item])),
    [categories],
  );

  const quickCategories = useMemo(
    () => quickSlugs.map((slug) => bySlug.get(slug)).filter(Boolean),
    [bySlug, quickSlugs],
  );

  const moreCategories = useMemo(() => {
    const quick = new Set(quickSlugs);
    return categories.filter((item) => !quick.has(item.slug));
  }, [categories, quickSlugs]);

  const visibleCategories =
    showAllCats || editingQuick
      ? [...quickCategories, ...moreCategories]
      : quickCategories;

  const selectedCategory = bySlug.get(category);

  useEffect(() => {
    setQuickSlugs(readQuickCategorySlugs(userId, categories));
  }, [userId, categories]);

  useEffect(() => {
    if (touched || !description.trim()) return undefined;
    const handle = setTimeout(() => {
      suggest(description)
        .then((result) => setCategory(result.category))
        .catch(() => {});
    }, 180);
    return () => clearTimeout(handle);
  }, [description, touched]);

  useEffect(() => {
    if (showAllCats || editingQuick) return;
    if (quickSlugs.includes(category)) return;
    if (moreCategories.some((item) => item.slug === category)) {
      setShowAllCats(true);
    }
  }, [category, editingQuick, moreCategories, quickSlugs, showAllCats]);

  function persistQuick(next) {
    const cleaned = next.filter((slug) => bySlug.has(slug)).slice(0, 8);
    setQuickSlugs(cleaned);
    writeQuickCategorySlugs(userId, cleaned);
    return cleaned;
  }

  function pickCategory(slug) {
    if (editingQuick) return;
    setTouched(true);
    setCategory(slug);
  }

  function reorderQuick(fromSlug, toSlug) {
    if (!fromSlug || !toSlug || fromSlug === toSlug) return;
    setQuickSlugs((prev) => {
      const from = prev.indexOf(fromSlug);
      const to = prev.indexOf(toSlug);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      writeQuickCategorySlugs(userId, next);
      return next;
    });
  }

  function toggleQuick(slug) {
    if (quickSlugs.includes(slug)) {
      if (quickSlugs.length <= 1) return;
      persistQuick(quickSlugs.filter((item) => item !== slug));
      return;
    }
    if (quickSlugs.length >= 8) return;
    persistQuick([...quickSlugs, slug]);
  }

  function onQuickDragStart(event, slug) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragSlugRef.current = slug;
    setDragSlug(slug);
    setOverSlug(slug);
  }

  function onQuickDragMove(event) {
    const from = dragSlugRef.current;
    if (!from) return;
    const node = document.elementFromPoint(event.clientX, event.clientY);
    const chip = node?.closest?.("[data-quick-slug]");
    const slug = chip?.getAttribute("data-quick-slug");
    if (!slug) return;
    setOverSlug(slug);
    if (slug !== from) reorderQuick(from, slug);
  }

  function onQuickDragEnd() {
    dragSlugRef.current = null;
    setDragSlug(null);
    setOverSlug(null);
  }

  function openDatePicker() {
    const input = dateRef.current;
    if (!input) return;
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker();
        return;
      } catch {
        // fall through to focus/click
      }
    }
    input.focus();
    input.click();
  }

  async function onSubmit(event) {
    event.preventDefault();
    if (editingQuick) return;
    const parsed = parseMoney(amount);
    if (!parsed) {
      onError("Enter an amount.");
      return;
    }
    const note =
      description.trim() || selectedCategory?.name || category || "Other";
    setSaving(true);
    try {
      onSaved(
        await createTransaction({
          amount: parsed,
          description: note,
          category,
          spentOn,
          fixed,
        }),
      );
      onError("");
      onAdded?.(parsed);
      setAmount("");
      setDescription("");
      setTouched(false);
      requestAnimationFrame(() => amountRef.current?.focus());
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="editor add-form" onSubmit={onSubmit}>
      <div className="add-sheet-head">
        <div className="add-sheet-titles">
          <h2 id="add-expense-title">Add expense</h2>
          {flash ? <p className="add-flash">{flash}</p> : null}
        </div>
        <div className="add-head-meta">
          <button
            type="button"
            className="add-date-btn"
            onClick={openDatePicker}
            aria-label={`Date ${formatAddDate(spentOn)}. Change date`}
          >
            <span className="add-date-ico" aria-hidden="true">
              ▤
            </span>
            <span>{formatAddDate(spentOn)}</span>
            <span className="add-date-edit" aria-hidden="true">
              ✎
            </span>
          </button>
          <button
            type="button"
            className={fixed ? "add-fixed-pill on" : "add-fixed-pill"}
            aria-pressed={fixed}
            onClick={() => setFixed((value) => !value)}
          >
            Fixed
          </button>
        </div>
        <input
          ref={dateRef}
          className="add-date-input"
          type="date"
          min={bounds.min}
          max={bounds.max}
          value={spentOn}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => setSpentOn(event.target.value)}
        />
        <button
          type="button"
          className="icon-btn"
          aria-label="Close"
          onClick={onClose}
        >
          ×
        </button>
      </div>

      <label className="add-amount">
        Amount
        <input
          ref={amountRef}
          value={amount}
          inputMode="numeric"
          placeholder="1 500"
          autoFocus
          onChange={(event) => setAmount(event.target.value)}
        />
      </label>

      <div className="add-cats-block">
        <div className="add-cats-head">
          <span>Category</span>
          {editingQuick ? (
            <button
              type="button"
              className="add-cats-all"
              onClick={() => setEditingQuick(false)}
            >
              Done
            </button>
          ) : null}
        </div>
        {editingQuick ? (
          <>
            <p className="hint add-cats-hint">
              Drag to rank · tap to pin or unpin · up to 8
            </p>
            <div
              className={
                dragSlug
                  ? "add-cats add-cats-quick is-dragging"
                  : "add-cats add-cats-quick"
              }
              role="list"
              aria-label="Quick categories"
            >
              {quickCategories.map((item) => {
                const dragging = dragSlug === item.slug;
                const over =
                  overSlug === item.slug && dragSlug && dragSlug !== item.slug;
                return (
                  <div
                    key={item.slug}
                    role="listitem"
                    data-quick-slug={item.slug}
                    className={[
                      "add-cat",
                      "on",
                      "add-cat-drag",
                      dragging ? "dragging" : "",
                      over ? "drag-over" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                  >
                    <button
                      type="button"
                      className="add-cat-handle"
                      aria-label={`Drag ${item.name}`}
                      onPointerDown={(event) =>
                        onQuickDragStart(event, item.slug)
                      }
                      onPointerMove={onQuickDragMove}
                      onPointerUp={onQuickDragEnd}
                      onPointerCancel={onQuickDragEnd}
                    >
                      ⠿
                    </button>
                    <span
                      className="add-cat-dot"
                      style={{
                        background: `${item.color}22`,
                        color: item.color,
                      }}
                      aria-hidden="true"
                    >
                      <span style={{ background: item.color }} />
                    </span>
                    <span className="add-cat-name">{item.name}</span>
                    <button
                      type="button"
                      className="add-cat-unpin"
                      aria-label={`Unpin ${item.name}`}
                      disabled={quickSlugs.length <= 1}
                      onClick={() => toggleQuick(item.slug)}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
            </div>
            {moreCategories.length > 0 ? (
              <div className="add-cats-more-block">
                <span className="add-cats-more-label">Tap to pin</span>
                <div
                  className="add-cats"
                  role="group"
                  aria-label="More categories"
                >
                  {moreCategories.map((item) => (
                    <button
                      key={item.slug}
                      type="button"
                      className="add-cat"
                      disabled={quickSlugs.length >= 8}
                      onClick={() => toggleQuick(item.slug)}
                    >
                      <span
                        className="add-cat-dot"
                        style={{
                          background: `${item.color}22`,
                          color: item.color,
                        }}
                        aria-hidden="true"
                      >
                        <span style={{ background: item.color }} />
                      </span>
                      {item.name}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div className="add-cats" role="group" aria-label="Category">
              {visibleCategories.map((item) => {
                const on = category === item.slug;
                return (
                  <button
                    key={item.slug}
                    type="button"
                    className={on ? "add-cat on" : "add-cat"}
                    aria-pressed={on}
                    onClick={() => pickCategory(item.slug)}
                  >
                    <span
                      className="add-cat-dot"
                      style={{
                        background: `${item.color}22`,
                        color: item.color,
                      }}
                      aria-hidden="true"
                    >
                      <span style={{ background: item.color }} />
                    </span>
                    {item.name}
                    {on ? (
                      <span className="add-cat-check" aria-hidden="true">
                        ✓
                      </span>
                    ) : null}
                  </button>
                );
              })}
              {!showAllCats && moreCategories.length > 0 ? (
                <button
                  type="button"
                  className="add-cat add-cat-more"
                  onClick={() => setShowAllCats(true)}
                  aria-label="More categories"
                >
                  <span className="add-cat-dot more" aria-hidden="true">
                    ···
                  </span>
                  More
                </button>
              ) : null}
            </div>
            <div className="add-cats-tools">
              <button
                type="button"
                className="add-cats-all"
                onClick={() => {
                  setEditingQuick(true);
                  setShowAllCats(true);
                }}
              >
                Customize
              </button>
              {moreCategories.length > 0 ? (
                <button
                  type="button"
                  className="add-cats-all"
                  onClick={() => setShowAllCats((open) => !open)}
                >
                  {showAllCats ? "Less" : "All categories"}
                  <span aria-hidden="true">{showAllCats ? " ↑" : " ›"}</span>
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>

      <label className="add-note">
        What it was
        <input
          value={description}
          placeholder={
            selectedCategory?.name
              ? `optional · ${selectedCategory.name}`
              : "optional"
          }
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>

      <button
        className="btn primary add-submit"
        type="submit"
        disabled={saving || editingQuick}
      >
        <BusyLabel busy={saving}>Add expense</BusyLabel>
      </button>
    </form>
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
  userId,
  month,
  currentTotal,
  editing,
  onEdit,
  onCancel,
  onSaved,
  onError,
}) {
  const bounds = monthDayBounds(month);
  const [draft, setDraft] = useState({
    title: entry.title,
    amount: String(entry.amount),
    date: entry.date,
  });
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setDraft({
      title: entry.title,
      amount: String(entry.amount),
      date: entry.date,
    });
  }, [entry.title, entry.amount, entry.date]);

  async function onSubmit(event) {
    event.preventDefault();
    const amount = Number(String(draft.amount).replace(/\s/g, ""));
    if (!Number.isInteger(amount) || amount <= 0) {
      onError("Enter a money-in amount greater than zero.");
      return;
    }
    if (!draft.title.trim()) {
      onError("Give this money-in a title.");
      return;
    }
    setSaving(true);
    try {
      const entries = updateSiteEntry(
        userId,
        month,
        entry.id,
        {
          title: draft.title,
          amount,
          date: draft.date,
        },
        currentTotal,
      );
      onSaved(await saveSiteMoney(month, siteEntriesTotal(entries)));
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
      const entries = deleteSiteEntry(userId, month, entry.id, currentTotal);
      onSaved(await saveSiteMoney(month, siteEntriesTotal(entries)));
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
              inputMode="numeric"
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
    amount: String(tx.amount),
    description: tx.description,
    spentOn: tx.spentOn,
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setDraft({
      amount: String(tx.amount),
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
            {tx.category === "people"
              ? tx.people.map((name) => (
                  <span className="tag" key={name}>
                    {name}
                  </span>
                ))
              : tx.people.map((name) => (
                  <span className="tag" key={name}>
                    with {name}
                  </span>
                ))}
            {tx.fixed && <span className="tag">fixed payment</span>}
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
              inputMode="numeric"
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
            <button className="btn primary" type="submit" disabled={saving || deleting}>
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
  earlyWage = 0,
  canClaimEarlyWage = false,
  closed = false,
  remaining = 0,
  heroPrefs,
  pulsePrefs = DEFAULT_PULSE_PREFS,
  savingsEntries = [],
  fixedTemplates: fixedTemplatesProp = [],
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
  const [incomeOpen, setIncomeOpen] = useState(false);
  const [incomeValue, setIncomeValue] = useState(String(income ?? 0));
  const [incomeSaving, setIncomeSaving] = useState(false);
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
    setIncomeValue(String(income ?? 0));
  }, [income]);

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
    const amount = Number(String(savingsAmount).replace(/\s/g, ""));
    const direction = savingsSource === "savings" ? "out" : "in";
    if (!Number.isInteger(amount) || amount <= 0) {
      onError("Enter a savings amount greater than zero.");
      return;
    }
    if (direction === "out" && amount > savingsTotal) {
      onError("Not enough in savings.");
      return;
    }
    if (direction !== "out" && amount > accountLeft) {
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
      const nextQuick = readQuickCategorySlugs(userId, payload.categories || []).filter(
        (item) => item !== slug,
      );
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
    const amount = Number(String(fixedAmount).replace(/\s/g, ""));
    if (!Number.isInteger(amount) || amount <= 0) {
      onError("Enter the fixed amount as a whole number.");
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
    const amount = Number(String(incomeValue).replace(/\s/g, ""));
    if (!Number.isInteger(amount) || amount < 0) {
      onError("Enter the income as a whole number.");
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
                inputMode="numeric"
                autoFocus
                onChange={(event) => setIncomeValue(event.target.value)}
              />
            </label>
            <button
              className="btn primary"
              type="submit"
              disabled={incomeSaving}
            >
              <BusyLabel busy={incomeSaving}>Save</BusyLabel>
            </button>
            <button
              className="btn"
              type="button"
              disabled={incomeSaving}
              onClick={() => {
                setIncomeOpen(false);
                setIncomeValue(String(income ?? 0));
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
        {!closed && (canClaimEarlyWage || earlyWage > 0) && (
          <div className="early-wage-row">
            {earlyWage > 0 ? (
              <p className="hint early-wage-done">
                Next month’s wage ({lek(earlyWage)}) is already in Left. When the
                new month opens it won’t be added again.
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
                inputMode="numeric"
                placeholder="5000"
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
                inputMode="numeric"
                placeholder="25000"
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
                : "0 L"}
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
                      <BusyLabel busy={savingSlug === item.slug}>Save</BusyLabel>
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
