import { useEffect, useMemo, useRef, useState } from "react";
import { Html5Qrcode } from "html5-qrcode";
import {
  createSplit,
  createTransaction,
  scanInvoice,
  searchUsers,
} from "../api.js";
import {
  currencySuffix,
  defaultDateInMonth,
  formatMoney,
  formatUserAmount,
  getDisplayCurrency,
  lek,
  moneyInputValue,
  monthDayBounds,
  parseMoney,
} from "../format.js";
import {
  readQuickCategorySlugs,
  writeQuickCategorySlugs,
} from "../lib/quickCategories.js";
import { BusyLabel } from "./BusyLabel.jsx";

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

export function ScanInvoiceModal({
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
  const [panel, setPanel] = useState("confirm");
  const [splitAnim, setSplitAnim] = useState("");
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
      if (event.key !== "Escape" || saving || loading) return;
      if (panel === "split") {
        setSplitAnim("split-exit");
        window.setTimeout(() => {
          setPanel("confirm");
          setSplitAnim("");
        }, 200);
        return;
      }
      onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [onClose, saving, loading, panel]);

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
      // Fiscal totals from Tatime are always ALL; convert into the user’s currency.
      const amountAll = Number(invoice.amountAll ?? invoice.amount) || 0;
      const userCurrency = getDisplayCurrency();
      const converted = moneyInputValue(amountAll);
      const sameCurrency = userCurrency === "ALL";
      setDraft({
        description: invoice.description,
        amount: converted,
        category: invoice.category || "other",
        spentOn: clampDateToMonth(invoice.spentOn, monthKey),
        seller: invoice.seller,
        invoiceNumber: invoice.invoiceNumber,
        items: invoice.items || [],
        amountAll,
        invoiceCurrency: "ALL",
        documentCurrency: invoice.documentCurrency || invoice.currency || "ALL",
        converted,
        sameCurrency,
      });
      setPanel("confirm");
      setSplitAnim("");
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
  const selectedCategory = draft ? bySlug.get(draft.category) : null;
  const billAmount = draft ? parseMoney(draft.amount) || 0 : 0;
  const billNote =
    draft?.description?.trim() ||
    selectedCategory?.name ||
    draft?.category ||
    "Other";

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
      onClick={() => !loading && !saving && panel !== "split" && onClose()}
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

        {phase === "review" && draft && panel === "split" && (
          <div
            className={
              splitAnim === "split-exit"
                ? "add-panel-stack split-exit"
                : "add-panel-stack split-enter"
            }
          >
            <SplitBillPanel
              billAmount={billAmount}
              description={billNote}
              category={draft.category}
              spentOn={draft.spentOn}
              onBack={() => {
                setSplitAnim("split-exit");
                window.setTimeout(() => {
                  setPanel("confirm");
                  setSplitAnim("");
                }, 200);
              }}
              onSent={(payload) => {
                onSaved(payload.ledger || payload);
                onError("");
              }}
              onError={onError}
            />
          </div>
        )}

        {phase === "review" && draft && panel === "confirm" && (
          <form
            className={
              "editor add-form add-panel-stack add-confirm-form " +
              (splitAnim || "")
            }
            onSubmit={onSubmit}
          >
            <div className="add-sheet-head add-confirm-head">
              <div className="add-sheet-titles">
                <h2 id="scan-invoice-title">Confirm expense</h2>
                {draft.seller ? (
                  <p className="hint add-scan-seller">From {draft.seller}</p>
                ) : null}
              </div>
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

            <div className="add-head-meta add-confirm-meta">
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
              {billAmount ? (
                <button
                  type="button"
                  className="add-fixed-pill add-share-pill"
                  onClick={() => {
                    setSplitAnim("to-split");
                    window.setTimeout(() => setPanel("split"), 220);
                  }}
                >
                  Share
                </button>
              ) : null}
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
            </div>

            <div className="add-confirm-grid">
              <div className="add-confirm-money">
                <label className="add-amount">
                  Amount ({currencySuffix()})
                  <input
                    value={draft.amount}
                    inputMode="decimal"
                    autoFocus
                    onChange={(event) =>
                      setDraft({ ...draft, amount: event.target.value })
                    }
                  />
                </label>

                {draft.amountAll != null ? (
                  <p
                    className={
                      draft.sameCurrency
                        ? "hint scan-fx-note same"
                        : "hint scan-fx-note converted"
                    }
                    role="status"
                  >
                    {draft.sameCurrency ? (
                      <>
                        Same currency · no conversion ·{" "}
                        {formatMoney(draft.amountAll, "ALL")}
                        {draft.documentCurrency &&
                        draft.documentCurrency !== "ALL"
                          ? ` · document ${draft.documentCurrency}`
                          : ""}
                      </>
                    ) : (
                      <>
                        Converted {formatMoney(draft.amountAll, "ALL")} →{" "}
                        {formatUserAmount(Number(draft.converted) || 0)}
                        {draft.documentCurrency &&
                        draft.documentCurrency !== "ALL"
                          ? ` · document ${draft.documentCurrency}`
                          : ""}
                      </>
                    )}
                  </p>
                ) : null}

                {draft.items?.length > 1 ? (
                  <ul className="scan-items">
                    {draft.items.map((item, index) => (
                      <li key={`${item.name}-${index}`}>
                        <span>{item.name}</span>
                        <strong>{lek(item.amount)}</strong>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <div className="add-confirm-details">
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
              </div>
            </div>

            <div className="add-confirm-actions">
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
                  setPanel("confirm");
                  setSplitAnim("");
                  setShowAllCats(false);
                  setCamKey((value) => value + 1);
                  setPhase("scan");
                }}
              >
                Scan again
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export function AddExpenseModal({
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
          onAdded={(amount) => setFlash(`Added ${formatUserAmount(amount)}`)}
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
  const [saving, setSaving] = useState(false);
  const [panel, setPanel] = useState("add");
  const [splitAnim, setSplitAnim] = useState("");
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
      requestAnimationFrame(() => amountRef.current?.focus());
    } catch (err) {
      onError(err.message);
    } finally {
      setSaving(false);
    }
  }

  const billAmount = parseMoney(amount) || 0;
  const billNote =
    description.trim() || selectedCategory?.name || category || "Other";

  if (panel === "split") {
    return (
      <div
        className={
          splitAnim === "split-exit"
            ? "add-panel-stack split-exit"
            : "add-panel-stack split-enter"
        }
      >
        <SplitBillPanel
          billAmount={billAmount}
          description={billNote}
          category={category}
          spentOn={spentOn}
          onBack={() => {
            setSplitAnim("split-exit");
            window.setTimeout(() => {
              setPanel("add");
              setSplitAnim("");
            }, 200);
          }}
          onSent={(payload) => {
            onSaved(payload.ledger || payload);
            onError("");
            onClose();
          }}
          onError={onError}
        />
      </div>
    );
  }

  return (
    <form
      className={"editor add-form add-panel-stack " + (splitAnim || "")}
      onSubmit={onSubmit}
    >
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
          {parseMoney(amount) ? (
            <button
              type="button"
              className="add-fixed-pill add-share-pill"
              onClick={() => {
                setSplitAnim("to-split");
                window.setTimeout(() => setPanel("split"), 220);
              }}
            >
              Share
            </button>
          ) : null}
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
          inputMode="decimal"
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

function SplitBillPanel({
  billAmount,
  description,
  category,
  spentOn,
  onBack,
  onSent,
  onError,
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [shares, setShares] = useState([]);
  const [searching, setSearching] = useState(false);
  const [sending, setSending] = useState(false);

  const friendsTotal = shares.reduce(
    (sum, item) => sum + (parseMoney(item.amount) || 0),
    0,
  );
  const keep = Math.max(0, Math.round((billAmount - friendsTotal) * 100) / 100);
  const overBill =
    Math.round(friendsTotal * 100) > Math.round(billAmount * 100);
  const zeroKeep =
    shares.length > 0 &&
    Math.round(friendsTotal * 100) === Math.round(billAmount * 100);

  function equalShareAmounts(friendCount) {
    const people = Math.max(1, friendCount + 1);
    const currency = getDisplayCurrency();
    if (currency === "ALL") {
      const each = Math.floor(billAmount / people);
      return Array.from({ length: friendCount }, () => String(each || ""));
    }
    // Split in display currency (cents), leftover stays with you.
    const totalCents = Math.round(Number(billAmount) * 100);
    const eachCents = Math.floor(totalCents / people);
    const each = eachCents / 100;
    return Array.from({ length: friendCount }, () =>
      eachCents
        ? Number.isInteger(each)
          ? String(each)
          : each.toFixed(2)
        : "",
    );
  }

  useEffect(() => {
    const q = query.trim();
    if (q.length < 1) {
      setResults([]);
      return undefined;
    }
    let cancelled = false;
    const id = setTimeout(async () => {
      setSearching(true);
      try {
        const payload = await searchUsers(q);
        if (!cancelled) {
          const taken = new Set(shares.map((item) => item.user.id));
          setResults((payload.users || []).filter((user) => !taken.has(user.id)));
        }
      } catch (err) {
        if (!cancelled) onError(err.message);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [query, shares, onError]);

  function addFriend(user) {
    if (shares.some((item) => item.user.id === user.id)) {
      onError("That friend is already on this split.");
      return;
    }
    setShares((prev) => {
      const nextUsers = [...prev.map((item) => item.user), user];
      const amounts = equalShareAmounts(nextUsers.length);
      return nextUsers.map((friend, index) => ({
        user: friend,
        amount: amounts[index] || "",
      }));
    });
    setQuery("");
    setResults([]);
  }

  function updateShareAmount(userId, value) {
    setShares((prev) =>
      prev.map((item) =>
        item.user.id === userId ? { ...item, amount: value } : item,
      ),
    );
  }

  function removeShare(userId) {
    setShares((prev) => {
      const nextUsers = prev
        .filter((item) => item.user.id !== userId)
        .map((item) => item.user);
      if (!nextUsers.length) return [];
      const amounts = equalShareAmounts(nextUsers.length);
      return nextUsers.map((friend, index) => ({
        user: friend,
        amount: amounts[index] || "",
      }));
    });
  }

  async function onSend(event) {
    event.preventDefault();
    if (!shares.length) {
      onError("Add at least one friend by username.");
      return;
    }
    const parsed = [];
    for (const item of shares) {
      const amount = parseMoney(item.amount);
      if (!amount) {
        onError(`Enter ${item.user.name}'s share.`);
        return;
      }
      parsed.push({ toUserId: item.user.id, amount });
    }
    const totalFriends = parsed.reduce((sum, item) => sum + item.amount, 0);
    if (Math.round(totalFriends * 100) > Math.round(billAmount * 100)) {
      onError("The shares together can’t be bigger than the bill.");
      return;
    }
    setSending(true);
    try {
      const payload = await createSplit({
        amountTotal: billAmount,
        description,
        category,
        spentOn,
        shares: parsed,
      });
      onSent(payload);
    } catch (err) {
      onError(err.message);
    } finally {
      setSending(false);
    }
  }

  const suffix = currencySuffix();

  return (
    <form className="editor add-form split-form" onSubmit={onSend}>
      <div className="add-sheet-head">
        <div className="add-sheet-titles">
          <h2 id="add-expense-title">Split the bill</h2>
          <p className="hint">
            Bill {formatUserAmount(billAmount)} · {description}
          </p>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Back"
          onClick={onBack}
        >
          ←
        </button>
      </div>

      {shares.length > 0 && (
        <ul className="split-share-list">
          <li className="split-share-row split-share-you">
            <div className="split-share-who">
              <strong>You</strong>
            </div>
            <p className="split-share-keep figure">
              {formatUserAmount(keep)}
            </p>
          </li>
          {shares.map((item) => (
            <li key={item.user.id} className="split-share-row">
              <div className="split-share-who">
                <strong>{item.user.name}</strong>
                <button
                  type="button"
                  className="split-share-remove"
                  aria-label={`Remove ${item.user.name}`}
                  onClick={() => removeShare(item.user.id)}
                >
                  Remove
                </button>
              </div>
              <label>
                Their share ({suffix})
                <input
                  value={item.amount}
                  inputMode="decimal"
                  placeholder={getDisplayCurrency() === "ALL" ? "7500" : "8.38"}
                  onChange={(event) =>
                    updateShareAmount(
                      item.user.id,
                      event.target.value.replace(/[^\d.,]/g, ""),
                    )
                  }
                />
              </label>
            </li>
          ))}
        </ul>
      )}

      <label>
        {shares.length ? "Add another friend" : "Choose friend"}
        <input
          value={query}
          placeholder="Username"
          autoFocus={shares.length === 0}
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      {results.length > 0 && (
        <ul className="split-user-list">
          {results.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="split-user-btn"
                onClick={() => addFriend(item)}
              >
                {item.name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {searching ? <p className="hint">Searching…</p> : null}

      <p className={`hint${overBill ? " split-over" : ""}`}>
        Bill {formatUserAmount(billAmount)}. You {formatUserAmount(keep)} ·
        friends {formatUserAmount(friendsTotal)}.
        {overBill ? " Shares can’t exceed the bill." : ""}
        {zeroKeep
          ? " Your share is 0, so nothing will post for you."
          : ""}
      </p>

      <button
        className="btn primary add-submit"
        type="submit"
        disabled={sending || !shares.length || overBill}
      >
        <BusyLabel busy={sending}>Send</BusyLabel>
      </button>
    </form>
  );
}
