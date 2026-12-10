import cors from "cors";
import express from "express";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { hexclaveServerApp } from "./hexclave/server.js";
import { resolveFiscalInvoice } from "./invoice.js";
import { CATEGORIES, isWeekendIso } from "./parse.js";
import {
  fromAll,
  getRates,
  isCurrency,
  normalizeCurrency,
  parseUserAmount,
} from "./rates.js";
import { ensureSchema } from "./schema.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadEnvFile() {
  const envPath = path.resolve(__dirname, "../../.env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] == null) process.env[key] = value;
  }
}

loadEnvFile();

const databaseUrl =
  process.env.DATABASE_URL ||
  "postgres://finance:finance@127.0.0.1:5555/finance";
const pool = new pg.Pool({
  connectionString: databaseUrl,
  ssl: /neon\.tech|sslmode=require/i.test(databaseUrl)
    ? { rejectUnauthorized: false }
    : undefined,
});

const clientDist = path.resolve(__dirname, "../../client/dist");
const port = Number(process.env.PORT) || 3001;
const host = process.env.HOST || "127.0.0.1";

const app = express();
app.use(cors());
app.use(express.json({ limit: "1mb" }));

const MONEY_SUFFIX = { ALL: "L", EUR: "€", USD: "$" };

function lek(amount) {
  return formatMoney(amount, "ALL");
}

function formatMoney(amountAll, currency = "ALL", rates = null) {
  const code = normalizeCurrency(currency, "ALL");
  const converted =
    code === "ALL" ? Math.round(Number(amountAll) || 0) : fromAll(amountAll, code, rates);
  if (converted == null) {
    const value = Math.round(Number(amountAll) || 0);
    const sign = value < 0 ? "-" : "";
    return `${sign}${Math.abs(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ")} L`;
  }
  const sign = converted < 0 ? "-" : "";
  const abs = Math.abs(converted);
  if (code === "ALL") {
    return `${sign}${Math.round(abs)
      .toString()
      .replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ${MONEY_SUFFIX.ALL}`;
  }
  const fixed = abs.toFixed(2);
  const [whole, frac] = fixed.split(".");
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}.${frac} ${MONEY_SUFFIX[code]}`;
}

function monthBounds(month) {
  const [yearText, monthText] = String(month).split("-");
  const year = Number(yearText);
  const monthNumber = Number(monthText);
  if (!year || monthNumber < 1 || monthNumber > 12) return null;
  const key = `${year}-${String(monthNumber).padStart(2, "0")}`;
  const start = `${key}-01`;
  const next =
    monthNumber === 12
    ? `${year + 1}-01-01`
    : `${year}-${String(monthNumber + 1).padStart(2, "0")}-01`;
  return { key, start, next };
}

function todayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function todayIso() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function shiftMonth(key, delta) {
  const [year, month] = key.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + delta, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

function resolveNextMonth(latest, force) {
  const today = todayKey();
  if (!latest) return today;
  if (today > latest.month) return today;
  if (force && latest.count > 0) return shiftMonth(latest.month, 1);
  return latest.month;
}

function parseAmountInput(value, currency = "ALL", rates = null, options = {}) {
  if (normalizeCurrency(currency, "ALL") === "ALL" && !rates) {
    const text = String(value ?? "")
      .trim()
      .replace(/\s/g, "");
    if (!/^\d+$/.test(text)) return null;
    const amount = Number(text);
    if (amount <= 0 || amount > 100_000_000) return null;
    return amount;
  }
  return parseUserAmount(value, currency, rates, options);
}

async function parseUserMoney(value, user, options = {}) {
  const rates = await getRates();
  const amount = parseUserAmount(value, user.currency, rates, options);
  return { amount, rates };
}

function mapTx(row) {
  const splitWith = row.split_with || row.splitWith || null;
  const splitTotal = row.split_amount_total ?? row.splitAmountTotal ?? null;
  return {
    id: row.id,
    amount: row.amount,
    description: row.description,
    category: row.category_slug,
    people: row.people || [],
    spentOn: row.spent_on,
    weekend: row.weekend,
    fixed: row.fixed,
    fixedTemplateId: row.fixed_template_id || null,
    split: splitWith?.length
      ? {
          with: splitWith,
          amountTotal: splitTotal,
        }
      : null,
  };
}

async function loadSplitMetaByTxIds(userId, txIds) {
  const ids = [
    ...new Set(txIds.filter((id) => Number.isInteger(id) && id > 0)),
  ];
  if (!ids.length) return new Map();

  const { rows } = await pool.query(
    `with linked as (
       select distinct s.group_id, s.from_tx_id as tx_id, s.amount_total
       from bill_splits s
       where s.from_tx_id = any($1::int[])
       union
       select s.group_id, s.to_tx_id as tx_id, s.amount_total
       from bill_splits s
       where s.to_tx_id = any($1::int[])
     )
     select l.tx_id,
            l.amount_total,
            coalesce(
              array_agg(distinct u.name order by u.name) filter (where u.id <> $2),
              '{}'
            ) as split_with
     from linked l
     join bill_splits s
       on s.group_id = l.group_id
      and s.status = 'accepted'
     join users u on u.id in (s.from_user_id, s.to_user_id)
     group by l.tx_id, l.amount_total`,
    [ids, userId],
  );

  return new Map(
    rows.map((row) => [
      row.tx_id,
      {
        split_with: row.split_with || [],
        split_amount_total: row.amount_total,
      },
    ]),
  );
}

function mapFixedTemplate(row) {
  return {
    id: row.id,
    amount: row.amount,
    description: row.description,
    category: row.category_slug,
    dayOfMonth: row.day_of_month,
    active: row.active,
  };
}

function mapSavingsTransfer(row) {
  return {
    id: row.id,
    amount: row.amount,
    direction: row.direction === "out" ? "out" : "in",
    date: row.transferred_on,
  };
}

function mapSiteMoneyEntry(row) {
  return {
    id: row.id,
    title: row.title || "Added money",
    amount: row.amount,
    date: row.received_on,
  };
}

async function listSiteMoneyEntries(userId) {
  await backfillSiteMoneyEntries(userId);
  const { rows } = await pool.query(
    `select id, title, amount,
            to_char(received_on, 'YYYY-MM-DD') as received_on
     from site_money_entries
     where user_id = $1
     order by received_on desc, id desc`,
    [userId],
  );
  return rows.map(mapSiteMoneyEntry);
}

async function backfillSiteMoneyEntries(userId) {
  await pool.query(
    `insert into site_money_entries (user_id, title, amount, received_on)
     select i.user_id,
            'Added money',
            i.site_amount,
            i.month
     from income i
     where i.user_id = $1
       and i.site_amount > 0
       and not exists (
         select 1
         from site_money_entries s
         where s.user_id = i.user_id
           and date_trunc('month', s.received_on)::date = i.month
       )`,
    [userId],
  );
}

function cleanSiteMoneyTitle(value) {
  const title = String(value || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!title || title.length > 80) return null;
  return title;
}

function parseSiteMoneyEntries(rawEntries, monthKey, currency = "ALL", rates = null) {
  const bounds = monthBounds(monthKey);
  if (!bounds) return { error: "Pick a month for money in." };
  if (!Array.isArray(rawEntries)) {
    return { error: "Enter the site money as a whole number." };
  }
  const entries = [];
  let total = 0;
  for (const item of rawEntries) {
    const title = cleanSiteMoneyTitle(item?.title) || "Added money";
    const amount = parseAmountInput(item?.amount, currency, rates);
    if (!amount) {
      return { error: "Enter each money-in amount as a positive number." };
    }
    if (amount > 100_000_000) {
      return { error: "Money in can’t total more than 100 000 000." };
    }
    const dateText = String(item?.date || "").trim();
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(dateText) ||
      !dateText.startsWith(bounds.key)
    ) {
      return { error: "Pick a date in this month for money in." };
    }
    total += amount;
    if (total > 100_000_000) {
      return { error: "Money in can’t total more than 100 000 000." };
    }
    entries.push({ title, amount, date: dateText });
  }
  return { bounds, entries, total };
}

async function replaceSiteMoneyEntries(userId, monthKey, rawEntries, currency = "ALL") {
  let rates = null;
  try {
    rates = await getRates();
  } catch {
    if (normalizeCurrency(currency, "ALL") !== "ALL") {
      return { error: "Exchange rates are unavailable right now." };
    }
  }
  const parsed = parseSiteMoneyEntries(rawEntries, monthKey, currency, rates);
  if (parsed.error) return parsed;

  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `delete from site_money_entries
       where user_id = $1
         and received_on >= $2::date
         and received_on < $3::date`,
      [userId, parsed.bounds.start, parsed.bounds.next],
    );
    for (const entry of parsed.entries) {
      await client.query(
        `insert into site_money_entries (user_id, title, amount, received_on)
         values ($1, $2, $3, $4::date)`,
        [userId, entry.title, entry.amount, entry.date],
      );
    }
    const existing = await client.query(
      "select amount, prepaid, early_wage, next_amount from income where user_id = $1 and month = $2",
      [userId, parsed.bounds.start],
    );
    await client.query(
      `insert into income (user_id, month, amount, site_amount, prepaid, early_wage, next_amount)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (user_id, month) do update
       set site_amount = excluded.site_amount`,
      [
        userId,
        parsed.bounds.start,
        existing.rows[0]?.amount ?? 0,
        parsed.total,
        Boolean(existing.rows[0]?.prepaid),
        existing.rows[0]?.early_wage ?? 0,
        existing.rows[0]?.next_amount ?? null,
      ],
    );
    await client.query("commit");
    return { ok: true };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

function mapBillSplit(row, kind = null) {
  const amountTotal = row.amount_total;
  const amountFriend = row.amount_friend;
  const status = row.status;
  return {
    id: row.id,
    groupId: row.group_id || String(row.id),
    kind:
      kind ||
      (status === "accepted"
        ? "accepted"
        : status === "declined"
          ? "declined"
          : "request"),
    fromUserId: row.from_user_id,
    toUserId: row.to_user_id,
    fromName: row.from_name || null,
    toName: row.to_name || null,
    amountTotal,
    amountFriend,
    amountSelf: amountTotal - amountFriend,
    description: row.description,
    category: row.category_slug,
    spentOn: row.spent_on,
    status,
    fromTxId: row.from_tx_id || null,
    toTxId: row.to_tx_id || null,
    createdAt: row.created_at || null,
    respondedAt: row.responded_at || null,
  };
}

function remainingSplitAmounts(amountTotal, remainingFriendCount) {
  const people = Math.max(1, remainingFriendCount + 1);
  const eachFriend = Math.floor(amountTotal / people);
  const amountSelf = Math.max(
    0,
    amountTotal - eachFriend * remainingFriendCount,
  );
  return { eachFriend, amountSelf, people };
}

async function maybePostCreatorShare(
  client,
  {
    groupRows,
    currentId,
    currentStatus,
    currentToTxId = null,
    groupKey,
    fallbackId,
  },
) {
  const pendingLeft = groupRows.filter(
    (row) => row.id !== currentId && row.status === "pending",
  );
  if (pendingLeft.length > 0) return null;

  const members = groupRows.map((row) =>
    row.id === currentId
      ? {
          ...row,
          status: currentStatus,
          to_tx_id: currentToTxId ?? row.to_tx_id,
        }
      : row,
  );
  const sample = members.find((row) => row.id === currentId) || members[0];
  const accepted = members.filter((row) => row.status === "accepted");
  const declined = members.filter((row) => row.status === "declined");
  const acceptedTotal = accepted.reduce(
    (sum, row) => sum + row.amount_friend,
    0,
  );

  // If anyone rejected, re-split the bill equally among who is left.
  // Otherwise keep the original agreed friend shares.
  let amountSelf;
  let friendShare = null;
  if (declined.length > 0) {
    const split = remainingSplitAmounts(sample.amount_total, accepted.length);
    amountSelf = split.amountSelf;
    friendShare = split.eachFriend;
  } else {
    amountSelf = Math.max(0, sample.amount_total - acceptedTotal);
  }

  let fromTxId = members.find((row) => row.from_tx_id)?.from_tx_id || null;

  async function nextSort(userId) {
    const { rows } = await client.query(
      "select coalesce(max(sort_order), 0) + 1 as next from transactions where user_id = $1",
      [userId],
    );
    return rows[0].next;
  }

  async function resolveCategory(userId, slug) {
    const exists = await client.query(
      "select 1 from categories where user_id = $1 and slug = $2",
      [userId, slug],
    );
    if (exists.rowCount) return slug;
    const other = await client.query(
      "select slug from categories where user_id = $1 and slug = 'other'",
      [userId],
    );
    if (other.rowCount) return "other";
    const any = await client.query(
      "select slug from categories where user_id = $1 order by sort_order, slug limit 1",
      [userId],
    );
    return any.rows[0]?.slug || slug;
  }

  if (friendShare != null) {
    for (const row of accepted) {
      if (row.amount_friend !== friendShare) {
        await client.query(
          `update bill_splits set amount_friend = $2 where id = $1`,
          [row.id, friendShare],
        );
      }
      if (row.to_tx_id) {
        await client.query(
          `update transactions set amount = $2 where id = $1`,
          [row.to_tx_id, friendShare],
        );
      }
    }
  }

  if (amountSelf > 0 && !fromTxId) {
    const fromCategory = await resolveCategory(
      sample.from_user_id,
      sample.category_slug,
    );
    const fromSort = await nextSort(sample.from_user_id);
    const weekend = isWeekendIso(sample.spent_on);
    const fromTx = await client.query(
      `insert into transactions
        (user_id, amount, description, category_slug, people, spent_on, weekend, sort_order, fixed)
       values ($1, $2, $3, $4, '{}', $5, $6, $7, false)
       returning id`,
      [
        sample.from_user_id,
        amountSelf,
        sample.description,
        fromCategory,
        sample.spent_on,
        weekend,
        fromSort,
      ],
    );
    fromTxId = fromTx.rows[0].id;
  } else if (amountSelf > 0 && fromTxId) {
    await client.query(`update transactions set amount = $2 where id = $1`, [
      fromTxId,
      amountSelf,
    ]);
  }

  if (fromTxId) {
    await client.query(
      `update bill_splits
       set from_tx_id = $2
       where ${groupKey ? "group_id = $1" : "id = $1"}`,
      [groupKey || fallbackId, fromTxId],
    );
  }

  return fromTxId;
}

function groupPendingSplits(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = row.group_id || String(row.id);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }
  return [...groups.values()].map((members) => {
    const first = members[0];
    const declined = members.filter((row) => row.status === "declined");
    const open = members.filter((row) => row.status !== "declined");
    const reEqualize = declined.length > 0;
    const { eachFriend, amountSelf } = reEqualize
      ? remainingSplitAmounts(first.amount_total, open.length)
      : {
          eachFriend: null,
          amountSelf: Math.max(
            0,
            first.amount_total -
              open.reduce((sum, row) => sum + row.amount_friend, 0),
          ),
        };
    const friends = members.map((row) => ({
      splitId: row.id,
      userId: row.to_user_id,
      name: row.to_name,
      amount:
        row.status === "declined"
          ? row.amount_friend
          : reEqualize
            ? eachFriend
            : row.amount_friend,
      status: row.status,
    }));
    const openFriends = friends.filter((item) => item.status !== "declined");
    const openFriendsTotal = openFriends.reduce(
      (sum, item) => sum + item.amount,
      0,
    );
    return {
      groupId: first.group_id || String(first.id),
      amountTotal: first.amount_total,
      amountSelf,
      friendsTotal: openFriendsTotal,
      description: first.description,
      category: first.category_slug,
      spentOn: first.spent_on,
      friends,
      // Keep flat fields for older UI paths.
      toName: openFriends.map((item) => item.name).join(", "),
      amountFriend: openFriendsTotal,
    };
  });
}

async function listPendingSplitsForUser(userId, { direction, monthKey } = {}) {
  const params = [userId];
  let where = "s.status = 'pending'";
  if (direction === "from") {
    where += " and s.from_user_id = $1";
  } else if (direction === "to") {
    where += " and s.to_user_id = $1";
  } else {
    where += " and (s.from_user_id = $1 or s.to_user_id = $1)";
  }
  if (monthKey) {
    const bounds = monthBounds(monthKey);
    if (bounds) {
      params.push(bounds.start, bounds.next);
      where += ` and s.spent_on >= $${params.length - 1}::date and s.spent_on < $${params.length}::date`;
    }
  }
  const { rows } = await pool.query(
    `select s.id, s.group_id, s.from_user_id, s.to_user_id, s.amount_total, s.amount_friend,
            s.description, s.category_slug,
            to_char(s.spent_on, 'YYYY-MM-DD') as spent_on,
            s.status, s.from_tx_id, s.to_tx_id, s.created_at, s.responded_at,
            f.name as from_name, t.name as to_name
     from bill_splits s
     join users f on f.id = s.from_user_id
     join users t on t.id = s.to_user_id
     where ${where}
     order by s.created_at desc, s.id desc`,
    params,
  );
  return rows;
}

async function listPendingSplitGroupsForUser(userId, monthKey) {
  const params = [userId];
  let monthClause = "";
  if (monthKey) {
    const bounds = monthBounds(monthKey);
    if (bounds) {
      params.push(bounds.start, bounds.next);
      monthClause = ` and s.spent_on >= $${params.length - 1}::date and s.spent_on < $${params.length}::date`;
    }
  }
  const { rows } = await pool.query(
    `select s.id, s.group_id, s.from_user_id, s.to_user_id, s.amount_total, s.amount_friend,
            s.description, s.category_slug,
            to_char(s.spent_on, 'YYYY-MM-DD') as spent_on,
            s.status, s.from_tx_id, s.to_tx_id, s.created_at, s.responded_at,
            f.name as from_name, t.name as to_name
     from bill_splits s
     join users f on f.id = s.from_user_id
     join users t on t.id = s.to_user_id
     where s.from_user_id = $1
       and s.group_id in (
         select distinct group_id
         from bill_splits
         where from_user_id = $1
           and status = 'pending'
           and group_id is not null
       )
       ${monthClause}
     order by s.created_at desc, s.id desc`,
    params,
  );
  return groupPendingSplits(rows);
}

async function listSplitInboxForUser(userId) {
  const { rows } = await pool.query(
    `select s.id, s.group_id, s.from_user_id, s.to_user_id, s.amount_total, s.amount_friend,
            s.description, s.category_slug,
            to_char(s.spent_on, 'YYYY-MM-DD') as spent_on,
            s.status, s.from_tx_id, s.to_tx_id, s.created_at, s.responded_at,
            f.name as from_name, t.name as to_name,
            case
              when s.status = 'pending' and s.to_user_id = $1 then 'request'
              when s.status = 'declined' then 'declined'
              else 'accepted'
            end as notice_kind
     from bill_splits s
     join users f on f.id = s.from_user_id
     join users t on t.id = s.to_user_id
     where
       (s.status = 'pending' and s.to_user_id = $1)
       or (
         s.status in ('accepted', 'declined')
         and s.from_user_id = $1
         and s.from_ack_at is null
       )
     order by coalesce(s.responded_at, s.created_at) desc, s.id desc`,
    [userId],
  );
  return rows.map((row) => mapBillSplit(row, row.notice_kind));
}

async function listSavingsTransfers(userId) {
  const { rows } = await pool.query(
    `select id, amount, direction,
            to_char(transferred_on, 'YYYY-MM-DD') as transferred_on
     from savings_transfers
     where user_id = $1
     order by transferred_on desc, id desc`,
    [userId],
  );
  return rows.map(mapSavingsTransfer);
}

function savingsBalanceFrom(entries) {
  return entries.reduce((sum, entry) => {
    const amount = Number(entry.amount) || 0;
    return sum + (entry.direction === "out" ? -amount : amount);
  }, 0);
}

async function monthAccountLeft(userId, monthKey) {
  const bounds = monthBounds(monthKey);
  if (!bounds) return 0;
  const summaries = await monthSummaries(userId);
  const viewed = summaries.find((item) => item.month === bounds.key);
  const carried = viewed?.carried ?? 0;
  const [incomeResult, spentResult, savingsResult] = await Promise.all([
    pool.query(
      "select amount, site_amount, prepaid, early_wage from income where user_id = $1 and month = $2",
      [userId, bounds.start],
    ),
    pool.query(
      `select coalesce(sum(amount), 0)::int as spent
       from transactions
       where user_id = $1 and spent_on >= $2 and spent_on < $3`,
      [userId, bounds.start, bounds.next],
    ),
    pool.query(
      `select direction, coalesce(sum(amount), 0)::int as total
       from savings_transfers
       where user_id = $1
         and transferred_on >= $2::date
         and transferred_on < $3::date
       group by direction`,
      [userId, bounds.start, bounds.next],
    ),
  ]);
  const prepaid = Boolean(incomeResult.rows[0]?.prepaid);
  const income = prepaid ? 0 : (incomeResult.rows[0]?.amount ?? 0);
  const site = incomeResult.rows[0]?.site_amount ?? 0;
  const earlyWage = incomeResult.rows[0]?.early_wage ?? 0;
  const spent = spentResult.rows[0]?.spent ?? 0;
  let monthIn = 0;
  let monthOut = 0;
  for (const row of savingsResult.rows) {
    if (row.direction === "out") monthOut += row.total;
    else monthIn += row.total;
  }
  return income + site + carried + earlyWage - spent - monthIn + monthOut;
}

function daysInMonthKey(monthKey) {
  const [year, month] = monthKey.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function spentOnForTemplate(monthKey, dayOfMonth) {
  const last = daysInMonthKey(monthKey);
  const day = Math.min(Math.max(1, Number(dayOfMonth) || 1), last);
  return `${monthKey}-${String(day).padStart(2, "0")}`;
}

async function listFixedTemplates(userId) {
  const { rows } = await pool.query(
    `select id, amount, description, category_slug, day_of_month, active
     from fixed_templates
     where user_id = $1
     order by sort_order, id`,
    [userId],
  );
  return rows.map(mapFixedTemplate);
}

async function createFixedTemplateRow(
  userId,
  { amount, description, category, dayOfMonth },
) {
  const { rows: orderRows } = await pool.query(
    "select coalesce(max(sort_order), 0) + 1 as next from fixed_templates where user_id = $1",
    [userId],
  );
  const created = await pool.query(
    `insert into fixed_templates
      (user_id, amount, description, category_slug, day_of_month, active, sort_order)
     values ($1, $2, $3, $4, $5, true, $6)
     returning id`,
    [userId, amount, description, category, dayOfMonth, orderRows[0].next],
  );
  return created.rows[0].id;
}

async function ensureFixedForMonth(userId, monthKey) {
  const bounds = monthBounds(monthKey);
  if (!bounds) return 0;
  const today = todayIso();
  const todayMonth = today.slice(0, 7);
  // Never post into a future month. For the current month, wait until the day.
  if (monthKey > todayMonth) return 0;
  // Never rewrite past months when browsing — only the open month gets fixed lines.
  const summaries = await monthSummaries(userId);
  const openMonth = summaries[0]?.month;
  if (openMonth && monthKey !== openMonth) return 0;

  const { rows: templates } = await pool.query(
    `select id, amount, description, category_slug, day_of_month
     from fixed_templates
     where user_id = $1 and active = true
     order by sort_order, id`,
    [userId],
  );
  if (!templates.length) return 0;

  let created = 0;
  for (const template of templates) {
    const spentOn = spentOnForTemplate(bounds.key, template.day_of_month);
    if (monthKey === todayMonth && spentOn > today) continue;

    const exists = await pool.query(
      `select 1 from transactions
       where user_id = $1
         and fixed_template_id = $2
         and spent_on >= $3::date
         and spent_on < $4::date
       limit 1`,
      [userId, template.id, bounds.start, bounds.next],
    );
    if (exists.rowCount) continue;

    const { rows } = await pool.query(
      "select coalesce(max(sort_order), 0) + 1 as next from transactions where user_id = $1",
      [userId],
    );
    await pool.query(
      `insert into transactions
        (user_id, amount, description, category_slug, people, spent_on, weekend, sort_order, fixed, fixed_template_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, true, $9)`,
      [
        userId,
        template.amount,
        template.description,
        template.category_slug,
        [],
        spentOn,
        isWeekendIso(spentOn),
        rows[0].next,
        template.id,
      ],
    );
    created += 1;
  }
  return created;
}

async function categoryExists(userId, slug) {
  const { rowCount } = await pool.query(
    "select 1 from categories where user_id = $1 and slug = $2",
    [userId, slug],
  );
  return rowCount > 0;
}

function cleanCategoryName(value) {
  const name = String(value || "")
    .trim()
    .replace(/\s+/g, " ");
  if (!name || name.length > 40) return null;
  return name;
}

function slugify(name) {
  const base = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return base || "category";
}

const NEW_COLORS = [
  "#9a4d6b",
  "#3f6b4a",
  "#6a5428",
  "#355c7d",
  "#7d4e2d",
  "#4a5d48",
  "#6b3f55",
  "#3d5a62",
];

async function uniqueSlug(userId, base) {
  let slug = base;
  let n = 2;
  for (;;) {
    const found = await pool.query(
      "select 1 from categories where user_id = $1 and slug = $2",
      [userId, slug],
    );
    if (!found.rowCount) return slug;
    slug = `${base.slice(0, 28)}-${n}`;
    n += 1;
  }
}

async function seedCategoriesForUser(userId, list = CATEGORIES) {
  for (const [index, category] of list.entries()) {
    await pool.query(
      `insert into categories (user_id, slug, name, color, sort_order)
       values ($1, $2, $3, $4, $5)
       on conflict (user_id, slug) do update
       set name = excluded.name,
           color = excluded.color,
           sort_order = excluded.sort_order`,
      [userId, category.slug, category.name, category.color, index],
    );
  }
}

function normalizeCategorySetup(input) {
  const source = Array.isArray(input) && input.length ? input : CATEGORIES;
  const out = [];
  const seen = new Set();
  for (const [index, item] of source.entries()) {
    const name = cleanCategoryName(item?.name) || cleanCategoryName(item?.slug);
    if (!name) continue;
    let slug = slugify(String(item?.slug || name));
    if (seen.has(slug)) slug = `${slug}-${index + 1}`;
    seen.add(slug);
    const color =
      String(item?.color || "").trim() || NEW_COLORS[index % NEW_COLORS.length];
    out.push({ slug, name, color });
  }
  if (!out.some((item) => item.slug === "other")) {
    const fallback = CATEGORIES.find((item) => item.slug === "other");
    out.push({
      slug: fallback.slug,
      name: fallback.name,
      color: fallback.color,
    });
  }
  return out.length ? out : CATEGORIES.map((item) => ({ ...item }));
}

function mapUser(row) {
  return {
    id: row.id,
    name: row.name,
    authId: row.auth_id || null,
    currency: normalizeCurrency(row.currency, "ALL"),
    initial:
      String(row.name || "?")
        .trim()
        .charAt(0)
        .toUpperCase() || "?",
  };
}

function mapAuthUser(authUser) {
  return {
    id: authUser.id,
    email: authUser.primaryEmail || null,
    displayName: authUser.displayName || null,
  };
}

async function listUsers() {
  const { rows } = await pool.query(
    "select id, name, auth_id, currency from users order by id",
  );
  return rows.map(mapUser);
}

async function getUser(id) {
  const { rows } = await pool.query(
    "select id, name, auth_id, currency from users where id = $1",
    [id],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

async function getUserByAuthId(authId) {
  const { rows } = await pool.query(
    "select id, name, auth_id, currency from users where auth_id = $1",
    [authId],
  );
  return rows[0] ? mapUser(rows[0]) : null;
}

async function ratesPayload() {
  try {
    return await getRates();
  } catch {
    return {
      base: "ALL",
      rates: { ALL: 1, EUR: null, USD: null },
      asOf: null,
      unavailable: true,
    };
  }
}

async function requireAuthUser(req) {
  const authUser = await hexclaveServerApp.getUser({ tokenStore: req });
  if (!authUser) {
    const error = new Error("Sign in to continue.");
    error.status = 401;
    throw error;
  }
  return authUser;
}

async function resolveUserId(req) {
  const authUser = await requireAuthUser(req);
  const user = await getUserByAuthId(authUser.id);
  if (!user) {
    const error = new Error("Create your ledger first.");
    error.status = 404;
    throw error;
  }
  return user;
}

async function monthSummaries(userId) {
  const { rows } = await pool.query(
    `
    with months as (
      select month from income where user_id = $1
      union
      select date_trunc('month', spent_on)::date as month from transactions where user_id = $1
    )
    select to_char(m.month, 'YYYY-MM') as month,
           coalesce(i.amount, 0)::int as income,
           coalesce(i.site_amount, 0)::int as site,
           coalesce(i.prepaid, false) as prepaid,
           coalesce(i.early_wage, 0)::int as early_wage,
           coalesce(t.spent, 0)::int as spent,
           coalesce(t.line_count, 0)::int as line_count
    from months m
    left join income i on i.month = m.month and i.user_id = $1
    left join (
      select date_trunc('month', spent_on)::date as month,
             sum(amount)::int as spent,
             count(*)::int as line_count
      from transactions
      where user_id = $1
      group by 1
    ) t on t.month = m.month
    order by m.month desc
  `,
    [userId],
  );
  const plain = rows.map((row) => ({
    month: row.month,
    income: row.income,
    site: row.site,
    prepaid: Boolean(row.prepaid),
    earlyWage: row.early_wage || 0,
    spent: row.spent,
    count: row.line_count,
  }));
  return applyCarry(plain);
}

function applyCarry(summaries) {
  const ordered = [...summaries].sort((a, b) => a.month.localeCompare(b.month));
  let onHand = 0;
  let from = null;
  const enriched = new Map();
  for (const item of ordered) {
    const carried = onHand;
    // Prepaid wage was already counted via the previous month's early wage.
    const wage = item.prepaid ? 0 : item.income;
    const remaining =
      wage + (item.site || 0) + carried + (item.earlyWage || 0) - item.spent;
    enriched.set(item.month, {
      ...item,
      carried,
      carriedFrom: carried > 0 ? from : null,
      remaining,
    });
    onHand = Math.max(remaining, 0);
    from = item.month;
  }
  return summaries.map((item) => enriched.get(item.month));
}

async function ensureIncome(userId, monthKey, amount = null) {
  const bounds = monthBounds(monthKey);
  if (!bounds) return;
  const existing = await pool.query(
    "select amount from income where user_id = $1 and month = $2",
    [userId, bounds.start],
  );
  if (existing.rowCount) return;
  let net = amount;
  let prepaid = false;
  if (net == null) {
  const previous = await pool.query(
      "select amount, next_amount, early_wage from income where user_id = $1 and month < $2 order by month desc limit 1",
      [userId, bounds.start],
  );
  if (!previous.rowCount) return;
    const prev = previous.rows[0];
    // Scheduled next-month income wins over the previous month's current amount.
    net = prev.next_amount != null ? prev.next_amount : prev.amount;
    // Wage already sat in last month's pool — open this month without re-adding it.
    prepaid = (prev.early_wage || 0) > 0;
  }
  await pool.query(
    `insert into income (user_id, month, amount, site_amount, prepaid, early_wage)
     values ($1, $2, $3, 0, $4, 0)
     on conflict (user_id, month) do nothing`,
    [userId, bounds.start, net, prepaid],
  );
}

async function loadMonth(userId, month) {
  const user = await getUser(userId);
  if (!user) {
    const error = new Error("That user is gone.");
    error.status = 401;
    throw error;
  }

  const summaries = await monthSummaries(userId);
  const openMonth = summaries[0]?.month || month || todayKey();
  const key = month || openMonth;
  const bounds = monthBounds(key);
  if (!bounds) {
    const error = new Error("That month is not valid.");
    error.status = 400;
    throw error;
  }

  const [
    incomeResult,
    txResult,
    categoryResult,
    usageResult,
    fixedUsageResult,
  ] = await Promise.all([
    pool.query(
      "select amount, site_amount, prepaid, early_wage, next_amount from income where user_id = $1 and month = $2",
      [userId, bounds.start],
    ),
    pool.query(
      `select id, amount, description, category_slug, people,
              to_char(spent_on, 'YYYY-MM-DD') as spent_on,
                weekend, fixed, fixed_template_id
       from transactions
         where user_id = $1 and spent_on >= $2 and spent_on < $3
         order by spent_on desc, sort_order desc, id desc`,
      [userId, bounds.start, bounds.next],
    ),
    pool.query(
      "select slug, name, color from categories where user_id = $1 order by sort_order, slug",
      [userId],
    ),
    pool.query(
      `select category_slug, count(*)::int as n
         from transactions
         where user_id = $1
         group by category_slug`,
      [userId],
    ),
    pool.query(
      `select category_slug, count(*)::int as n
         from fixed_templates
         where user_id = $1
         group by category_slug`,
      [userId],
    ),
  ]);

  const splitMeta = await loadSplitMetaByTxIds(
    userId,
    txResult.rows.map((row) => row.id),
  );
  const transactions = txResult.rows.map((row) => {
    const meta = splitMeta.get(row.id);
    return mapTx(meta ? { ...row, ...meta } : row);
  });
  const income = incomeResult.rows[0]?.amount ?? 0;
  const site = incomeResult.rows[0]?.site_amount ?? 0;
  const prepaid = Boolean(incomeResult.rows[0]?.prepaid);
  const earlyWage = incomeResult.rows[0]?.early_wage ?? 0;
  const nextIncome =
    incomeResult.rows[0]?.next_amount == null
      ? null
      : incomeResult.rows[0].next_amount;
  const spent = transactions.reduce((sum, tx) => sum + tx.amount, 0);
  const usageBySlug = new Map(
    usageResult.rows.map((row) => [row.category_slug, row.n]),
  );
  const fixedUsageBySlug = new Map(
    fixedUsageResult.rows.map((row) => [row.category_slug, row.n]),
  );
  const byCategory = categoryResult.rows.map((category) => {
    const rows = transactions.filter((tx) => tx.category === category.slug);
    const recordCount =
      (usageBySlug.get(category.slug) || 0) +
      (fixedUsageBySlug.get(category.slug) || 0);
    return {
      slug: category.slug,
      name: category.name,
      color: category.color,
      total: rows.reduce((sum, tx) => sum + tx.amount, 0),
      count: rows.length,
      recordCount,
      hasRecords: recordCount > 0,
    };
  });

  const peopleTotal =
    byCategory.find((category) => category.slug === "people")?.total ?? 0;
  const bankTotal =
    byCategory.find((category) => category.slug === "bank")?.total ?? 0;
  const fixedTotal = transactions
    .filter((tx) => tx.fixed)
    .reduce((sum, tx) => sum + tx.amount, 0);
  const weekend = transactions
    .filter((tx) => tx.weekend)
    .reduce((sum, tx) => sum + tx.amount, 0);
  const largest = transactions.reduce(
    (best, tx) => (tx.amount > (best?.amount ?? -1) ? tx : best),
    null,
  );
  const busiest = [...byCategory]
    .filter((category) => category.count > 0)
    .sort((a, b) => b.count - a.count)[0];
  const fuel = byCategory.find((category) => category.slug === "fuel");

  const viewed = summaries.find((item) => item.month === bounds.key);
  const carried = viewed?.carried ?? 0;
  const monthList = summaries.map((item) => ({
    ...item,
    open: item.month === openMonth,
  }));
  const closed = bounds.key !== openMonth;
  const wageInPool = prepaid ? 0 : income;
  const remaining = wageInPool + site + carried + earlyWage - spent;

  const rates = await ratesPayload();
  const money = (amount) => formatMoney(amount, user.currency, rates);

  const insights = [];
  if (largest)
    insights.push(
      `${money(largest.amount)} on “${largest.description}” is the biggest line.`,
    );
  if (busiest) {
    const noun = busiest.count === 1 ? "line" : "lines";
    insights.push(`${busiest.name} is on ${busiest.count} ${noun}.`);
  }
  if (fuel?.total)
    insights.push(
      `Fuel for the car and motorcycle comes to ${money(fuel.total)}.`,
    );

  return {
    user,
    currency: user.currency,
    rates,
    month: bounds.key,
    months: summaries.map((item) => item.month).sort(),
    monthList,
    openMonth,
    pastMonth:
      summaries.find((item) => item.month !== openMonth)?.month ?? null,
    closed,
    income,
    nextIncome,
    prepaid,
    site,
    earlyWage,
    canClaimEarlyWage: !closed && !prepaid && earlyWage === 0 && income > 0,
    carried,
    carriedFrom: viewed?.carriedFrom ?? null,
    spent,
    remaining,
    dayToDay: spent - fixedTotal,
    peopleTotal,
    bankTotal,
    weekend,
    weekday: spent - weekend,
    count: transactions.length,
    categories: byCategory,
    people: [],
    insights,
    transactions,
    fixedTemplates: await listFixedTemplates(userId),
    savings: await listSavingsTransfers(userId),
    siteEntries: await listSiteMoneyEntries(userId),
    pendingSplits: await listPendingSplitGroupsForUser(userId, bounds.key),
    splitInbox: await listSplitInboxForUser(userId),
  };
}

app.get("/api/health", async (_req, res, next) => {
  try {
    await pool.query("select 1");
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

app.get("/api/session", async (req, res, next) => {
  try {
    const authUser = await requireAuthUser(req);
    const user = await getUserByAuthId(authUser.id);
    const rates = await ratesPayload();
    res.set("Cache-Control", "private, no-store");
    res.json({
      auth: mapAuthUser(authUser),
      user,
      currency: user?.currency || "EUR",
      rates,
      needsSetup: !user,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/rates", async (_req, res, next) => {
  try {
    res.set("Cache-Control", "private, no-store");
    res.json(await ratesPayload());
  } catch (error) {
    next(error);
  }
});

app.put("/api/me/currency", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const currency = String(req.body?.currency || "").trim().toUpperCase();
    if (!isCurrency(currency)) {
      return res
        .status(400)
        .json({ error: "Pick EUR, USD, or ALL." });
    }
    const { rows } = await pool.query(
      `update users set currency = $1
       where id = $2
       returning id, name, auth_id, currency`,
      [currency, user.id],
    );
    const updated = mapUser(rows[0]);
    const month = String(req.body?.month || "").trim();
    res.set("Cache-Control", "private, no-store");
    res.json({
      user: updated,
      currency: updated.currency,
      rates: await ratesPayload(),
      ledger: await loadMonth(updated.id, month || undefined),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/users", async (req, res, next) => {
  try {
    const authUser = await requireAuthUser(req);
    const user = await getUserByAuthId(authUser.id);
    res.set("Cache-Control", "private, no-store");
    res.json({ users: user ? [user] : [] });
  } catch (error) {
    next(error);
  }
});

app.get("/api/users/search", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const q = String(req.query?.q || "").trim();
    if (q.length < 1) {
      return res.json({ users: [] });
    }
    if (q.length > 40) {
      return res.status(400).json({ error: "Search is too long." });
    }
    const pattern = `${q.replace(/[%_\\]/g, "\\$&")}%`;
    const { rows } = await pool.query(
      `select id, name
       from users
       where id <> $1
         and lower(name) like lower($2) escape '\\'
       order by lower(name)
       limit 8`,
      [user.id, pattern],
    );
    res.set("Cache-Control", "private, no-store");
    res.json({
      users: rows.map((row) => ({ id: row.id, name: row.name })),
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/category-defaults", (_req, res) => {
  res.json({ categories: CATEGORIES });
});

app.post("/api/users", async (req, res, next) => {
  try {
    const authUser = await requireAuthUser(req);
    const existing = await getUserByAuthId(authUser.id);
    if (existing) {
      return res.status(400).json({ error: "Your ledger already exists." });
    }
    const name = String(
      req.body?.name || authUser.displayName || authUser.primaryEmail || "",
    )
      .trim()
      .replace(/\s+/g, " ");
    const currency = normalizeCurrency(req.body?.currency, "EUR");
    let rates;
    try {
      rates = await getRates();
    } catch {
      if (currency !== "ALL") {
        return res.status(503).json({
          error: "Exchange rates are unavailable. Try again or pick ALL.",
        });
      }
      rates = { base: "ALL", rates: { ALL: 1, EUR: null, USD: null }, asOf: null };
    }
    const net = parseUserAmount(req.body?.net, currency, rates, {
      allowZero: true,
    });
    if (!name || name.length > 40) {
      return res.status(400).json({ error: "Enter a name." });
    }
    if (net == null || net < 0) {
      return res.status(400).json({
        error:
          currency === "ALL"
            ? "Enter the net as a whole number."
            : "Enter the net amount in your currency.",
      });
    }
    const taken = await pool.query(
      "select 1 from users where lower(name) = lower($1)",
      [name],
    );
    if (taken.rowCount) {
      return res.status(400).json({ error: "That name is already used." });
    }
    const setup = normalizeCategorySetup(req.body?.categories);
    let rows;
    try {
      ({ rows } = await pool.query(
        "insert into users (name, auth_id, currency) values ($1, $2, $3) returning id, name, auth_id, currency",
        [name, authUser.id, currency],
      ));
    } catch (error) {
      if (error.code === "23505") {
        return res.status(400).json({ error: "That name is already used." });
      }
      throw error;
    }
    const user = mapUser(rows[0]);
    await seedCategoriesForUser(user.id, setup);
    await ensureIncome(user.id, todayKey(), net);
    res.set("Cache-Control", "private, no-store");
    res.status(201).json({
      user,
      users: [user],
      currency: user.currency,
      rates: await ratesPayload(),
      ledger: await loadMonth(user.id),
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/users/me", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(
        "delete from bill_splits where from_user_id = $1 or to_user_id = $1",
        [user.id],
      );
      await client.query("delete from transactions where user_id = $1", [
        user.id,
      ]);
      await client.query("delete from fixed_templates where user_id = $1", [
        user.id,
      ]);
      await client.query("delete from savings_transfers where user_id = $1", [
        user.id,
      ]);
      await client.query("delete from site_money_entries where user_id = $1", [
        user.id,
      ]);
      await client.query("delete from income where user_id = $1", [user.id]);
      await client.query("delete from categories where user_id = $1", [
        user.id,
      ]);
      await client.query("delete from users where id = $1", [user.id]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
    res.set("Cache-Control", "private, no-store");
    res.json({ users: [] });
  } catch (error) {
    next(error);
  }
});

app.get("/api/bootstrap", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const summaries = await monthSummaries(user.id);
    const openMonth = summaries[0]?.month || todayKey();
    const requested = String(req.query.month || "").trim();
    await ensureFixedForMonth(user.id, openMonth);
    res.json(await loadMonth(user.id, requested || undefined));
  } catch (error) {
    next(error);
  }
});

app.post("/api/invoice-scan", async (req, res, next) => {
  try {
    await resolveUserId(req);
    const raw = req.body?.url || req.body?.qr || req.body?.text || "";
    const invoice = await resolveFiscalInvoice(raw);
    res.json({
      ...invoice,
      category: "other",
    });
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ error: error.message });
    }
    next(error);
  }
});

app.post("/api/categories", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const name = cleanCategoryName(req.body?.name);
    if (!name)
      return res.status(400).json({ error: "Give the category a name." });
    const taken = await pool.query(
      "select 1 from categories where user_id = $1 and lower(name) = lower($2)",
      [user.id, name],
    );
    if (taken.rowCount)
      return res.status(400).json({ error: "That category already exists." });
    const slug = await uniqueSlug(user.id, slugify(name));
    const count = await pool.query(
      "select count(*)::int as n from categories where user_id = $1",
      [user.id],
    );
    const sort = await pool.query(
      "select coalesce(max(sort_order), 0) + 1 as next from categories where user_id = $1",
      [user.id],
    );
    await pool.query(
      `insert into categories (user_id, slug, name, color, sort_order) values ($1, $2, $3, $4, $5)`,
      [
        user.id,
        slug,
        name,
        NEW_COLORS[count.rows[0].n % NEW_COLORS.length],
        sort.rows[0].next,
      ],
    );
    res.status(201).json(await loadMonth(user.id, req.body?.month));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/categories/:slug", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const slug = String(req.params.slug);
    if (!(await categoryExists(user.id, slug)))
      return res.status(404).json({ error: "That category is gone." });
    const name = cleanCategoryName(req.body?.name);
    if (!name)
      return res.status(400).json({ error: "Give the category a name." });
    const taken = await pool.query(
      "select 1 from categories where user_id = $1 and lower(name) = lower($2) and slug <> $3",
      [user.id, name, slug],
    );
    if (taken.rowCount)
      return res.status(400).json({ error: "That category already exists." });
    await pool.query(
      "update categories set name = $1 where user_id = $2 and slug = $3",
      [name, user.id, slug],
    );
    res.json(await loadMonth(user.id, req.body?.month));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/categories/:slug", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const slug = String(req.params.slug);
    if (!(await categoryExists(user.id, slug))) {
      return res.status(404).json({ error: "That category is gone." });
    }
    if (slug === "other") {
      return res
        .status(400)
        .json({ error: "Other stays — it’s the catch-all category." });
    }
    const count = await pool.query(
      "select count(*)::int as n from categories where user_id = $1",
      [user.id],
    );
    if ((count.rows[0]?.n || 0) <= 1) {
      return res.status(400).json({ error: "Keep at least one category." });
    }
    const [txUsage, fixedUsage] = await Promise.all([
      pool.query(
        "select count(*)::int as n from transactions where user_id = $1 and category_slug = $2",
        [user.id, slug],
      ),
      pool.query(
        "select count(*)::int as n from fixed_templates where user_id = $1 and category_slug = $2",
        [user.id, slug],
      ),
    ]);
    const records = (txUsage.rows[0]?.n || 0) + (fixedUsage.rows[0]?.n || 0);
    if (records > 0) {
      return res.status(400).json({
        error: "That category still has records. Move or delete them first.",
      });
    }
    await pool.query(
      "delete from categories where user_id = $1 and slug = $2",
      [user.id, slug],
    );
    res.json(await loadMonth(user.id, req.body?.month || req.query?.month));
  } catch (error) {
    next(error);
  }
});

app.post("/api/months", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const summaries = await monthSummaries(user.id);
    const latest = summaries[0] || null;
    const key = resolveNextMonth(latest, Boolean(req.body?.force));
    if (!latest || key !== latest.month) await ensureIncome(user.id, key);
    await ensureFixedForMonth(user.id, key);
    res.status(201).json(await loadMonth(user.id, key));
  } catch (error) {
    next(error);
  }
});

app.get("/api/fixed-templates", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    res.json({ templates: await listFixedTemplates(user.id) });
  } catch (error) {
    next(error);
  }
});

app.get("/api/savings", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    res.set("Cache-Control", "private, no-store");
    res.json({ savings: await listSavingsTransfers(user.id) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/savings", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const { amount } = await parseUserMoney(req.body?.amount, user);
    const direction = req.body?.direction === "out" ? "out" : "in";
    const date = String(req.body?.date || "").trim();
    if (!amount) {
      return res
        .status(400)
        .json({ error: "Enter a savings amount greater than zero." });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ error: "That date is not valid." });
    }

    const entries = await listSavingsTransfers(user.id);
    const balance = savingsBalanceFrom(entries);
    if (direction === "out" && amount > balance) {
      return res.status(400).json({ error: "Not enough in savings." });
    }
    if (direction !== "out") {
      const accountLeft = await monthAccountLeft(user.id, date.slice(0, 7));
      if (amount > accountLeft) {
        const leftLabel =
          accountLeft <= 0
            ? null
            : formatMoney(accountLeft, user.currency, await ratesPayload());
        return res.status(400).json({
          error:
            accountLeft <= 0
              ? "Nothing left on the account to move into savings."
              : `You only have ${leftLabel} left on the account.`,
        });
      }
    }

    await pool.query(
      `insert into savings_transfers (user_id, amount, direction, transferred_on)
       values ($1, $2, $3, $4::date)`,
      [user.id, amount, direction, date],
    );
    res.set("Cache-Control", "private, no-store");
    res.status(201).json(await loadMonth(user.id, date.slice(0, 7)));
  } catch (error) {
    next(error);
  }
});

app.post("/api/fixed-templates", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const { amount } = await parseUserMoney(req.body?.amount, user);
    const category = String(req.body?.category || "");
    const dayOfMonth = Number(req.body?.dayOfMonth);
    let description = String(req.body?.description || "")
      .trim()
      .replace(/\s+/g, " ");
    if (!amount || !(await categoryExists(user.id, category))) {
      return res
        .status(400)
        .json({ error: "Amount and category are required." });
    }
    if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
      return res
        .status(400)
        .json({ error: "Pick a day of the month from 1 to 31." });
    }
    if (!description) {
      const named = await pool.query(
        "select name from categories where user_id = $1 and slug = $2",
        [user.id, category],
      );
      description = named.rows[0]?.name || "Fixed";
    }
    if (description.length > 180) {
      return res.status(400).json({ error: "Write a shorter note." });
    }
    const { rows: orderRows } = await pool.query(
      "select coalesce(max(sort_order), 0) + 1 as next from fixed_templates where user_id = $1",
      [user.id],
    );
    const { rows } = await pool.query(
      `insert into fixed_templates
        (user_id, amount, description, category_slug, day_of_month, active, sort_order)
       values ($1, $2, $3, $4, $5, true, $6)
       returning id, amount, description, category_slug, day_of_month, active`,
      [user.id, amount, description, category, dayOfMonth, orderRows[0].next],
    );
    const summaries = await monthSummaries(user.id);
    const openMonth = summaries[0]?.month || todayKey();
    await ensureIncome(user.id, openMonth);
    await ensureFixedForMonth(user.id, openMonth);
    res.status(201).json({
      template: mapFixedTemplate(rows[0]),
      templates: await listFixedTemplates(user.id),
      ledger: await loadMonth(user.id, openMonth),
    });
  } catch (error) {
    next(error);
  }
});

app.patch("/api/fixed-templates/:id", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const id = Number(req.params.id);
    const current = await pool.query(
      `select id, amount, description, category_slug, day_of_month, active
       from fixed_templates where id = $1 and user_id = $2`,
      [id, user.id],
    );
    if (!current.rows[0]) {
      return res.status(404).json({ error: "That fixed payment is gone." });
    }

    const fields = [];
    const values = [];
    const set = (column, value) => {
      values.push(value);
      fields.push(`${column} = $${values.length}`);
    };

    if (req.body?.amount != null) {
      const { amount } = await parseUserMoney(req.body.amount, user);
      if (!amount)
        return res
          .status(400)
          .json({ error: "Enter a valid amount." });
      set("amount", amount);
    }
    if (req.body?.description != null) {
      const description = String(req.body.description)
        .trim()
        .replace(/\s+/g, " ");
      if (!description || description.length > 180) {
        return res.status(400).json({ error: "Write what the money was for." });
      }
      set("description", description);
    }
    if (req.body?.category != null) {
      const category = String(req.body.category);
      if (!(await categoryExists(user.id, category))) {
        return res.status(400).json({ error: "That category does not exist." });
      }
      set("category_slug", category);
    }
    if (req.body?.dayOfMonth != null) {
      const dayOfMonth = Number(req.body.dayOfMonth);
      if (!Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
        return res
          .status(400)
          .json({ error: "Pick a day of the month from 1 to 31." });
      }
      set("day_of_month", dayOfMonth);
    }
    if (req.body?.active != null) {
      set("active", Boolean(req.body.active));
    }

    if (fields.length) {
      values.push(id);
      values.push(user.id);
      await pool.query(
        `update fixed_templates set ${fields.join(", ")}
         where id = $${values.length - 1} and user_id = $${values.length}`,
        values,
      );
    }

    const updated = await pool.query(
      `select id, amount, description, category_slug, day_of_month, active
       from fixed_templates where id = $1 and user_id = $2`,
      [id, user.id],
    );
    const template = mapFixedTemplate(updated.rows[0]);
    const summaries = await monthSummaries(user.id);
    const openMonth = summaries[0]?.month || todayKey();

    if (template.active) {
      const openBounds = monthBounds(openMonth);
      const existing = await pool.query(
        `select id from transactions
         where user_id = $1 and fixed_template_id = $2
           and spent_on >= $3::date and spent_on < $4::date
         limit 1`,
        [user.id, id, openBounds.start, openBounds.next],
      );
      if (existing.rows[0]) {
        const spentOn = spentOnForTemplate(openMonth, template.dayOfMonth);
        await pool.query(
          `update transactions
           set amount = $1,
               description = $2,
               category_slug = $3,
               spent_on = $4,
               weekend = $5,
               fixed = true
           where id = $6 and user_id = $7`,
          [
            template.amount,
            template.description,
            template.category,
            spentOn,
            isWeekendIso(spentOn),
            existing.rows[0].id,
            user.id,
          ],
        );
      } else {
        await ensureFixedForMonth(user.id, openMonth);
      }
    }

    res.json({
      template,
      templates: await listFixedTemplates(user.id),
      ledger: await loadMonth(user.id, openMonth),
    });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/fixed-templates/:id", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const id = Number(req.params.id);
    const current = await pool.query(
      "select id from fixed_templates where id = $1 and user_id = $2",
      [id, user.id],
    );
    if (!current.rows[0]) {
      return res.status(404).json({ error: "That fixed payment is gone." });
    }
    await pool.query(
      "delete from fixed_templates where id = $1 and user_id = $2",
      [id, user.id],
    );
    const summaries = await monthSummaries(user.id);
    const openMonth = summaries[0]?.month || todayKey();
    res.json({
      templates: await listFixedTemplates(user.id),
      ledger: await loadMonth(user.id, openMonth),
    });
  } catch (error) {
    next(error);
  }
});

app.put("/api/income", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const bounds = monthBounds(req.body?.month);
    if (!bounds) {
      return res
        .status(400)
        .json({ error: "Enter the net as a whole number." });
    }

    const hasAmount = req.body?.amount != null;
    const scheduleNext = Boolean(req.body?.scheduleNext);
    if (!hasAmount) {
      return res
        .status(400)
        .json({ error: "Enter the net as a whole number." });
    }

    const { amount } = await parseUserMoney(req.body.amount, user, {
      allowZero: true,
    });

    if (amount == null || amount < 0) {
      return res.status(400).json({
        error:
          user.currency === "ALL"
            ? "Enter the net as a whole number."
            : "Enter the net amount in your currency.",
      });
    }

    const existing = await pool.query(
      "select amount, site_amount, prepaid, early_wage, next_amount from income where user_id = $1 and month = $2",
      [user.id, bounds.start],
    );
    const currentAmount = existing.rows[0]?.amount ?? 0;
    const nextSite = existing.rows[0]?.site_amount ?? 0;
    const prepaid = Boolean(existing.rows[0]?.prepaid);
    const earlyWage = existing.rows[0]?.early_wage ?? 0;

    if (scheduleNext) {
      const summaries = await monthSummaries(user.id);
      const openMonth = summaries[0]?.month || null;
      if (openMonth && bounds.key !== openMonth) {
        return res.status(400).json({
          error: "Schedule next-month income from the open month.",
        });
    }
    await pool.query(
        `insert into income (user_id, month, amount, site_amount, prepaid, early_wage, next_amount)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (user_id, month) do update
         set next_amount = excluded.next_amount`,
        [
          user.id,
          bounds.start,
          currentAmount,
          nextSite,
          prepaid,
          earlyWage,
          amount,
        ],
      );
      return res.json(await loadMonth(user.id, bounds.key));
    }

    await pool.query(
      `insert into income (user_id, month, amount, site_amount, prepaid, early_wage)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (user_id, month) do update
       set amount = excluded.amount`,
      [user.id, bounds.start, amount, nextSite, prepaid, earlyWage],
    );
    res.json(await loadMonth(user.id, bounds.key));
  } catch (error) {
    next(error);
  }
});

app.put("/api/site-money", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const result = await replaceSiteMoneyEntries(
      user.id,
      req.body?.month,
      req.body?.entries,
      user.currency,
    );
    if (result.error) {
      return res.status(400).json({ error: result.error });
    }
    res.json(await loadMonth(user.id, String(req.body?.month || "").trim()));
  } catch (error) {
    next(error);
  }
});

app.get("/api/splits/inbox", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const inbox = await listSplitInboxForUser(user.id);
    res.set("Cache-Control", "private, no-store");
    res.json({ splits: inbox, count: inbox.length });
  } catch (error) {
    next(error);
  }
});

app.post("/api/splits/:id/ack", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "That split was not found." });
    }
    const result = await pool.query(
      `update bill_splits
       set from_ack_at = now()
       where id = $1
         and from_user_id = $2
         and status in ('accepted', 'declined')
         and from_ack_at is null
       returning id`,
      [id, user.id],
    );
    if (!result.rowCount) {
      return res.status(404).json({ error: "That notice was not found." });
    }
    res.set("Cache-Control", "private, no-store");
    res.json({ ledger: await loadMonth(user.id) });
  } catch (error) {
    next(error);
  }
});

app.post("/api/splits", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    let rates;
    try {
      rates = await getRates();
    } catch {
      if (user.currency !== "ALL") {
        return res
          .status(503)
          .json({ error: "Exchange rates are unavailable right now." });
      }
      rates = { base: "ALL", rates: { ALL: 1 } };
    }
    const amountTotal = parseAmountInput(
      req.body?.amountTotal ?? req.body?.amount,
      user.currency,
      rates,
    );
    const description = String(req.body?.description || "")
      .trim()
      .replace(/\s+/g, " ");
    const category = String(req.body?.category || "");
    const spentOn = String(req.body?.spentOn || "");

    let shareInputs = Array.isArray(req.body?.shares) ? req.body.shares : null;
    if (!shareInputs) {
      shareInputs = [
        {
          toUserId: req.body?.toUserId ?? req.body?.friendId,
          friendName: req.body?.friendName,
          amount: req.body?.amountFriend,
        },
      ];
    }

    if (!amountTotal) {
      return res.status(400).json({ error: "Enter the bill amount." });
    }
    if (!description || description.length > 180) {
      return res.status(400).json({ error: "Write what the money was for." });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn)) {
      return res.status(400).json({ error: "That date is not valid." });
    }
    if (!(await categoryExists(user.id, category))) {
      return res.status(400).json({ error: "That category does not exist." });
    }

    const shares = [];
    const seen = new Set();
    for (const raw of shareInputs) {
      const amount = parseAmountInput(
        raw?.amount ?? raw?.amountFriend,
        user.currency,
        rates,
      );
      if (!amount) {
        return res
          .status(400)
          .json({ error: "Enter each friend’s share as a positive amount." });
      }
      let friend = null;
      const friendId = Number(raw?.toUserId ?? raw?.friendId);
      const friendName = String(raw?.friendName || raw?.name || "").trim();
      if (Number.isInteger(friendId) && friendId > 0) {
        friend = await getUser(friendId);
      } else if (friendName) {
        const found = await pool.query(
          "select id, name, auth_id, currency from users where lower(name) = lower($1)",
          [friendName],
        );
        friend = found.rows[0] ? mapUser(found.rows[0]) : null;
      }
      if (!friend || friend.id === user.id) {
        return res
          .status(400)
          .json({ error: "Choose each friend by their username." });
      }
      if (seen.has(friend.id)) {
        return res
          .status(400)
          .json({ error: "Each friend can only appear once." });
      }
      seen.add(friend.id);
      shares.push({ friend, amount });
    }

    if (!shares.length) {
      return res.status(400).json({ error: "Add at least one friend." });
    }

    let friendsTotal = shares.reduce((sum, item) => sum + item.amount, 0);
    // EUR/USD → ALL rounding can push equal shares 1–N lek over the bill total.
    if (friendsTotal > amountTotal) {
      let drift = friendsTotal - amountTotal;
      if (drift <= shares.length) {
        for (let i = shares.length - 1; i >= 0 && drift > 0; i -= 1) {
          const take = Math.min(drift, Math.max(0, shares[i].amount - 1));
          shares[i].amount -= take;
          drift -= take;
        }
        friendsTotal = shares.reduce((sum, item) => sum + item.amount, 0);
      }
    }
    if (friendsTotal > amountTotal || shares.some((item) => item.amount <= 0)) {
      return res.status(400).json({
        error: "The shares together can’t be bigger than the bill.",
      });
    }

    const summaries = await monthSummaries(user.id);
    const openMonth = summaries[0]?.month || null;
    const pastMonth =
      summaries.find((item) => item.month !== openMonth)?.month || null;
    const targetMonth = spentOn.slice(0, 7);
    if (openMonth && targetMonth < openMonth && targetMonth !== pastMonth) {
      return res.status(400).json({
        error: "You can split a bill in this month or the past month.",
      });
    }

    const groupIdResult = await pool.query("select gen_random_uuid() as id");
    const groupId = groupIdResult.rows[0].id;
    const createdIds = [];
    for (const share of shares) {
      const { rows } = await pool.query(
        `insert into bill_splits
          (group_id, from_user_id, to_user_id, amount_total, amount_friend, description, category_slug, spent_on, status)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')
         returning id`,
        [
          groupId,
          user.id,
          share.friend.id,
          amountTotal,
          share.amount,
          description,
          category,
          spentOn,
        ],
      );
      createdIds.push(rows[0].id);
    }

    const created = await pool.query(
      `select s.id, s.group_id, s.from_user_id, s.to_user_id, s.amount_total, s.amount_friend,
              s.description, s.category_slug,
              to_char(s.spent_on, 'YYYY-MM-DD') as spent_on,
              s.status, s.from_tx_id, s.to_tx_id, s.created_at, s.responded_at,
              f.name as from_name, t.name as to_name
       from bill_splits s
       join users f on f.id = s.from_user_id
       join users t on t.id = s.to_user_id
       where s.id = any($1::int[])
       order by s.id`,
      [createdIds],
    );

    res.set("Cache-Control", "private, no-store");
    res.status(201).json({
      splits: created.rows.map((row) => mapBillSplit(row, "request")),
      pendingGroup: groupPendingSplits(created.rows)[0] || null,
      ledger: await loadMonth(user.id, spentOn.slice(0, 7)),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/splits/:id/accept", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "That split was not found." });
    }

    const peek = await pool.query(
      `select id, group_id, from_user_id, to_user_id, amount_total, amount_friend,
              description, category_slug,
              to_char(spent_on, 'YYYY-MM-DD') as spent_on, status
       from bill_splits where id = $1`,
      [id],
    );
    const preview = peek.rows[0];
    if (!preview) {
      return res.status(404).json({ error: "That split was not found." });
    }
    if (preview.to_user_id !== user.id) {
      return res
        .status(403)
        .json({ error: "Only the friend can accept this split." });
    }
    if (preview.status !== "pending") {
      return res.status(400).json({ error: "That split is already settled." });
    }

    const spentOn = preview.spent_on;
    const monthKey = spentOn.slice(0, 7);
    await ensureIncome(preview.from_user_id, monthKey);
    await ensureIncome(preview.to_user_id, monthKey);

    const client = await pool.connect();
    try {
      await client.query("begin");
      const groupKey = preview.group_id;
      const groupRows = await client.query(
        `select id, group_id, from_user_id, to_user_id, amount_total, amount_friend,
                description, category_slug,
                to_char(spent_on, 'YYYY-MM-DD') as spent_on, status, from_tx_id
         from bill_splits
         where ${groupKey ? "group_id = $1" : "id = $1"}
         for update`,
        [groupKey || id],
      );
      const split = groupRows.rows.find((row) => row.id === id);
      if (!split || split.status !== "pending") {
        await client.query("rollback");
        return res
          .status(400)
          .json({ error: "That split is already settled." });
      }

      async function nextSort(userId) {
        const { rows } = await client.query(
          "select coalesce(max(sort_order), 0) + 1 as next from transactions where user_id = $1",
          [userId],
        );
        return rows[0].next;
      }

      async function resolveCategory(userId, slug) {
        const exists = await client.query(
          "select 1 from categories where user_id = $1 and slug = $2",
          [userId, slug],
        );
        if (exists.rowCount) return slug;
        const other = await client.query(
          "select slug from categories where user_id = $1 and slug = 'other'",
          [userId],
        );
        if (other.rowCount) return "other";
        const any = await client.query(
          "select slug from categories where user_id = $1 order by sort_order, slug limit 1",
          [userId],
        );
        return any.rows[0]?.slug || slug;
      }

      const toCategory = await resolveCategory(
        split.to_user_id,
        split.category_slug,
      );
      const weekend = isWeekendIso(split.spent_on);
      const note = split.description;
      const toSort = await nextSort(split.to_user_id);
      const toTx = await client.query(
        `insert into transactions
          (user_id, amount, description, category_slug, people, spent_on, weekend, sort_order, fixed)
         values ($1, $2, $3, $4, '{}', $5, $6, $7, false)
         returning id`,
        [
          split.to_user_id,
          split.amount_friend,
          note,
          toCategory,
          split.spent_on,
          weekend,
          toSort,
        ],
      );
      const toTxId = toTx.rows[0].id;

      await client.query(
        `update bill_splits
         set status = 'accepted',
             to_tx_id = $2,
             responded_at = now()
         where id = $1`,
        [split.id, toTxId],
      );

      await maybePostCreatorShare(client, {
        groupRows: groupRows.rows,
        currentId: split.id,
        currentStatus: "accepted",
        currentToTxId: toTxId,
        groupKey,
        fallbackId: id,
      });

      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }

    res.set("Cache-Control", "private, no-store");
    res.json({
      ledger: await loadMonth(user.id, monthKey),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/splits/:id/reject", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: "That split was not found." });
    }

    const peek = await pool.query(
      `select id, group_id, from_user_id, to_user_id, amount_total, amount_friend,
              description, category_slug,
              to_char(spent_on, 'YYYY-MM-DD') as spent_on, status
       from bill_splits where id = $1`,
      [id],
    );
    const preview = peek.rows[0];
    if (!preview) {
      return res.status(404).json({ error: "That split was not found." });
    }
    if (preview.to_user_id !== user.id) {
      return res
        .status(403)
        .json({ error: "Only the friend can reject this split." });
    }
    if (preview.status !== "pending") {
      return res.status(400).json({ error: "That split is already settled." });
    }

    const spentOn = preview.spent_on;
    const monthKey = spentOn.slice(0, 7);
    await ensureIncome(preview.from_user_id, monthKey);

    const client = await pool.connect();
    try {
      await client.query("begin");
      const groupKey = preview.group_id;
      const groupRows = await client.query(
        `select id, group_id, from_user_id, to_user_id, amount_total, amount_friend,
                description, category_slug,
                to_char(spent_on, 'YYYY-MM-DD') as spent_on, status, from_tx_id
         from bill_splits
         where ${groupKey ? "group_id = $1" : "id = $1"}
         for update`,
        [groupKey || id],
      );
      const split = groupRows.rows.find((row) => row.id === id);
      if (!split || split.status !== "pending") {
        await client.query("rollback");
        return res
          .status(400)
          .json({ error: "That split is already settled." });
      }

      await client.query(
        `update bill_splits
         set status = 'declined',
             responded_at = now(),
             from_ack_at = null
         where id = $1`,
        [split.id],
      );

      await maybePostCreatorShare(client, {
        groupRows: groupRows.rows,
        currentId: split.id,
        currentStatus: "declined",
        groupKey,
        fallbackId: id,
      });

      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }

    res.set("Cache-Control", "private, no-store");
    res.json({
      ledger: await loadMonth(user.id, monthKey),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/income/early-wage", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const summaries = await monthSummaries(user.id);
    const openMonth = summaries[0]?.month || todayKey();
    const openBounds = monthBounds(openMonth);
    if (!openBounds) {
      return res.status(400).json({ error: "Open month is not valid." });
    }

    const current = await pool.query(
      "select amount, prepaid, early_wage from income where user_id = $1 and month = $2",
      [user.id, openBounds.start],
    );
    if (!current.rows[0] || current.rows[0].prepaid) {
      return res.status(400).json({
        error:
          "Set this month’s income first before adding next month’s wage early.",
      });
    }
    if ((current.rows[0].early_wage || 0) > 0) {
      return res.status(400).json({
        error: "Next month’s wage is already added to this month.",
      });
    }

    let amount = current.rows[0].amount;
    if (req.body?.amount != null) {
      const parsed = await parseUserMoney(req.body.amount, user);
      amount = parsed.amount;
      if (!amount) {
        return res.status(400).json({
          error:
            user.currency === "ALL"
              ? "Enter the wage as a whole number."
              : "Enter the wage in your currency.",
        });
      }
    }
    if (!amount || amount <= 0) {
      return res.status(400).json({ error: "Set this month’s income first." });
    }

    await pool.query(
      `update income set early_wage = $3
       where user_id = $1 and month = $2`,
      [user.id, openBounds.start, amount],
    );

    res.set("Cache-Control", "private, no-store");
    res.status(201).json(await loadMonth(user.id, openMonth));
  } catch (error) {
    next(error);
  }
});

app.get("/api/transactions/search", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const q = String(req.query?.q || "").trim();
    const category = String(req.query?.category || "").trim();
    const month = String(req.query?.month || "").trim();
    const day = String(req.query?.day || "")
      .trim()
      .toLowerCase();
    const bounds = month ? monthBounds(month) : null;
    if (month && !bounds) {
      return res.status(400).json({ error: "That month is not valid." });
    }
    if (day && day !== "weekday" && day !== "weekend") {
      return res
        .status(400)
        .json({ error: "Day filter must be weekday or weekend." });
    }
    if (!q && !category && !month && !day) {
      return res.json({ transactions: [] });
    }
    if (q.length > 80) {
      return res.status(400).json({ error: "Search is too long." });
    }
    if (category && !(await categoryExists(user.id, category))) {
      return res.status(400).json({ error: "That category was not found." });
    }
    const pattern = q ? `%${q.replace(/[%_\\]/g, "\\$&")}%` : "";
    const digits = q.replace(/\D/g, "");
    let amountMatch = null;
    if (q) {
      try {
        const rates = await getRates();
        amountMatch = parseUserAmount(q, user.currency, rates);
        if (amountMatch == null && user.currency !== "ALL") {
          amountMatch = parseUserAmount(q, "ALL", rates);
        }
      } catch {
        amountMatch = parseAmountInput(q);
      }
    }
    const weekendFilter =
      day === "weekend" ? true : day === "weekday" ? false : null;
    const { rows } = await pool.query(
      `select id, amount, description, category_slug, people,
              to_char(spent_on, 'YYYY-MM-DD') as spent_on,
              weekend, fixed, fixed_template_id
       from transactions
       where user_id = $1
         and ($4 = '' or category_slug = $4)
         and ($5::date is null or (spent_on >= $5::date and spent_on < $6::date))
         and ($7::boolean is null or weekend = $7::boolean)
         and (
           $2 = ''
           or description ilike $2 escape '\\'
           or ($3 <> '' and amount::text like $3)
           or ($3 <> '' and to_char(amount, 'FM999999999') like $3)
           or ($8::int is not null and amount = $8::int)
         )
       order by spent_on desc, sort_order desc, id desc
       limit 120`,
      [
        user.id,
        pattern,
        digits ? `%${digits}%` : "",
        category,
        bounds?.start || null,
        bounds?.next || null,
        weekendFilter,
        amountMatch,
      ],
    );
    res.json({
      transactions: rows.map(mapTx),
      currency: user.currency,
      rates: await ratesPayload(),
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/transactions", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const { amount } = await parseUserMoney(req.body?.amount, user);
    const description = String(req.body?.description || "")
      .trim()
      .replace(/\s+/g, " ");
    const category = String(req.body?.category || "");
    const spentOn = String(req.body?.spentOn || "");
    if (
      !amount ||
      !description ||
      description.length > 180 ||
      !(await categoryExists(user.id, category)) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(spentOn)
    ) {
      return res
        .status(400)
        .json({ error: "Amount, note, category, and date are required." });
    }
    const summaries = await monthSummaries(user.id);
    const openMonth = summaries[0]?.month || null;
    const pastMonth =
      summaries.find((item) => item.month !== openMonth)?.month || null;
    const targetMonth = spentOn.slice(0, 7);
    if (openMonth && targetMonth < openMonth && targetMonth !== pastMonth) {
      return res
        .status(400)
        .json({ error: "You can add a line to this month or the past month." });
    }
    const { rows } = await pool.query(
      "select coalesce(max(sort_order), 0) + 1 as next from transactions where user_id = $1",
      [user.id],
    );
    await ensureIncome(user.id, spentOn.slice(0, 7));
    const isFixed = Boolean(req.body?.fixed);
    let fixedTemplateId = null;
    if (isFixed) {
      const dayOfMonth = Math.min(
        31,
        Math.max(1, Number(spentOn.slice(-2)) || 1),
      );
      fixedTemplateId = await createFixedTemplateRow(user.id, {
        amount,
        description,
        category,
        dayOfMonth,
      });
    }
    await pool.query(
      `insert into transactions
        (user_id, amount, description, category_slug, people, spent_on, weekend, sort_order, fixed, fixed_template_id)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        user.id,
        amount,
        description,
        category,
        [],
        spentOn,
        isWeekendIso(spentOn),
        rows[0].next,
        isFixed,
        fixedTemplateId,
      ],
    );
    res.status(201).json(await loadMonth(user.id, spentOn.slice(0, 7)));
  } catch (error) {
    next(error);
  }
});

app.patch("/api/transactions/:id", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const id = Number(req.params.id);
    const current = await pool.query(
      `select amount, description, category_slug,
              to_char(spent_on, 'YYYY-MM-DD') as spent_on,
              fixed, fixed_template_id
       from transactions where id = $1 and user_id = $2`,
      [id, user.id],
    );
    if (!current.rows[0])
      return res.status(404).json({ error: "That line is gone." });
    const row = current.rows[0];

    const fields = [];
    const values = [];
    const set = (column, value) => {
      values.push(value);
      fields.push(`${column} = $${values.length}`);
    };

    if (req.body?.amount != null) {
      const { amount } = await parseUserMoney(req.body.amount, user);
      if (!amount)
        return res
          .status(400)
          .json({ error: "Enter a valid amount." });
      set("amount", amount);
    }
    if (req.body?.description != null) {
      const description = String(req.body.description)
        .trim()
        .replace(/\s+/g, " ");
      if (!description || description.length > 180) {
        return res.status(400).json({ error: "Write what the money was for." });
      }
      set("description", description);
    }
    if (req.body?.category != null) {
      const category = String(req.body.category);
      if (!(await categoryExists(user.id, category)))
        return res.status(400).json({ error: "That category does not exist." });
      set("category_slug", category);
    }
    if (req.body?.spentOn != null) {
      const spentOn = String(req.body.spentOn);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(spentOn))
        return res.status(400).json({ error: "That date is not valid." });
      set("spent_on", spentOn);
      set("weekend", isWeekendIso(spentOn));
    }
    if (req.body?.fixed != null) {
      const nextFixed = Boolean(req.body.fixed);
      set("fixed", nextFixed);
      if (nextFixed && !row.fixed_template_id) {
        const spentOn = String(req.body?.spentOn || row.spent_on);
        const amount =
          req.body?.amount != null
            ? (await parseUserMoney(req.body.amount, user)).amount
            : row.amount;
        const description =
          req.body?.description != null
            ? String(req.body.description).trim().replace(/\s+/g, " ")
            : row.description;
        const category =
          req.body?.category != null
            ? String(req.body.category)
            : row.category_slug;
        const dayOfMonth = Math.min(
          31,
          Math.max(1, Number(spentOn.slice(-2)) || 1),
        );
        const templateId = await createFixedTemplateRow(user.id, {
          amount,
          description,
          category,
          dayOfMonth,
        });
        set("fixed_template_id", templateId);
      }
    }

    if (fields.length) {
      values.push(id);
      values.push(user.id);
      await pool.query(
        `update transactions set ${fields.join(", ")} where id = $${values.length - 1} and user_id = $${values.length}`,
        values,
      );
    }

    const monthSource = req.body?.spentOn || row.spent_on;
    res.json(await loadMonth(user.id, String(monthSource).slice(0, 7)));
  } catch (error) {
    next(error);
  }
});

app.delete("/api/transactions/:id", async (req, res, next) => {
  try {
    const user = await resolveUserId(req);
    const id = Number(req.params.id);
    const current = await pool.query(
      "select to_char(spent_on, 'YYYY-MM') as month from transactions where id = $1 and user_id = $2",
      [id, user.id],
    );
    if (!current.rows[0])
      return res.status(404).json({ error: "That line is gone." });
    await pool.query(
      "delete from transactions where id = $1 and user_id = $2",
      [id, user.id],
    );
    res.json(await loadMonth(user.id, current.rows[0].month));
  } catch (error) {
    next(error);
  }
});

if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, "index.html"));
  });
}

app.use((error, _req, res, _next) => {
  const status = error.status || 500;
  if (status >= 500) console.error(error);
  res.status(status).json({
    error: status >= 500 ? "The ledger could not be updated." : error.message,
  });
});

async function waitForDb() {
  for (let attempt = 1; attempt <= 30; attempt += 1) {
    try {
      await pool.query("select 1");
      return;
    } catch (error) {
      if (attempt === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
}

async function main() {
  await waitForDb();
  await ensureSchema(pool);
  app.listen(port, host, () => {
    console.log(`API on http://${host}:${port}`);
  });
}

main().catch(async (error) => {
  console.error(error);
  await pool.end();
  process.exit(1);
});
