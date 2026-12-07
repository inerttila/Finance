const DEFAULT_QUICK_CATEGORY_SLUGS = [
  "coffee",
  "eating-out",
  "groceries",
  "fuel",
  "home",
  "other",
];

export function quickCategoriesKey(userId) {
  return `finance-quick-categories:${userId || "anon"}`;
}

export function readQuickCategorySlugs(userId, categories = []) {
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

export function writeQuickCategorySlugs(userId, slugs) {
  localStorage.setItem(
    quickCategoriesKey(userId),
    JSON.stringify(slugs.slice(0, 8)),
  );
}
