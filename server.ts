import dotenv from 'dotenv';
dotenv.config();
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import type { AppDb } from './server/db.ts';
import * as webpush from 'web-push';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { OAuth2Client } from 'google-auth-library';
import {
  buildCategorySummaries,
  claimLegacyRowsForFirstUser,
  clearUserSeedingCache,
  closeDb,
  DATA_DIR,
  DB_PATH,
  ensureUserDefaultsSeeded,
  generateTxCode,
  getCategoryBalance,
  getCategorySummaries,
  getDb,
  hashPassword,
  hashToken,
  initializeSchema,
  roundMoney,
  seedDefaultCategoriesForUser,
  seedDefaultIncomeCategoriesForUser,
  verifyPassword,
} from './server/db.ts';
import {
  buildCreditCardBatchStatements,
  getCreditCardBootstrapData,
  getIstTodayIso,
  hydrateCreditCardData,
  type CreditCardPaymentRow,
  type CreditCardRow,
} from './server/creditCards.ts';
import {
  fetchSplitsByExpenseIds,
  getSplitBootstrapSummary,
  getTrackersWithStats,
  normalizeExpenseSplitSpec,
  registerTrackerAndSplitRoutes,
} from './server/trackersAndSplits.ts';
import type { ExpenseSplitItem, SplitDirection, SplitMode } from './src/types.ts';

const PORT = 3000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_CACHE_TTL_MS = 30 * 1000; // 30 seconds in-memory cache to avoid redundant DB auth roundtrips

const sessionCache = new Map<
  string,
  { user: AuthUserRecord; expiresAt: string; cachedAt: number }
>();

const oauthClients = new Map<string, OAuth2Client>();
function getGoogleOAuthClient(clientId: string): OAuth2Client {
  let client = oauthClients.get(clientId);
  if (!client) {
    client = new OAuth2Client(clientId);
    oauthClients.set(clientId, client);
  }
  return client;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

interface AuthUserRecord {
  id: number;
  username: string;
  display_name: string;
  email?: string;
  avatar_url?: string;
  created_at: string;
}

interface AuthenticatedRequest extends Request {
  user?: AuthUserRecord;
  sessionTokenHash?: string;
}

function isValidDateStr(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function isValidMonthStr(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}$/.test(v);
}

function parsePositiveAmount(v: unknown, label = 'Amount'): number {
  const num = Number(v);
  if (!Number.isFinite(num) || num <= 0) {
    throw new HttpError(400, `${label} must be a positive number.`);
  }
  return roundMoney(num);
}

function parseNonNegativeAmount(v: unknown, label = 'Amount'): number {
  const num = Number(v);
  if (!Number.isFinite(num) || num < 0) {
    throw new HttpError(400, `${label} must be zero or a positive number.`);
  }
  return roundMoney(num);
}

function csvEscape(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

async function createSessionForUser(db: AppDb, userId: number): Promise<string> {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  await db.prepare(
    `INSERT INTO user_sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`
  ).run(userId, tokenHash, expiresAt, now.toISOString());
  return rawToken;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const rawToken = authHeader.slice(7).trim();
  if (!rawToken) {
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  const db = getDb();
  const tokenHash = hashToken(rawToken);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const cached = sessionCache.get(tokenHash);
  if (cached && nowMs - cached.cachedAt < SESSION_CACHE_TTL_MS && cached.expiresAt > nowIso) {
    req.user = cached.user;
    req.sessionTokenHash = tokenHash;
    next();
    return;
  }

  const row = (await db
    .prepare(
      `
      SELECT u.id, u.username, COALESCE(u.display_name, '') AS display_name, COALESCE(u.email, '') AS email, COALESCE(u.avatar_url, '') AS avatar_url, u.created_at, s.expires_at
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?
    `
    )
    .get(tokenHash)) as (AuthUserRecord & { expires_at: string }) | undefined;

  if (!row || row.expires_at <= nowIso) {
    sessionCache.delete(tokenHash);
    if (row) {
      await db.prepare(`DELETE FROM user_sessions WHERE token_hash = ?`).run(tokenHash);
    }
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  const userRecord: AuthUserRecord = {
    id: row.id,
    username: row.username,
    display_name: row.display_name,
    email: row.email,
    avatar_url: row.avatar_url,
    created_at: row.created_at,
  };
  if (sessionCache.size >= 500) {
    const firstKey = sessionCache.keys().next().value;
    if (firstKey) sessionCache.delete(firstKey);
  }
  sessionCache.set(tokenHash, {
    user: userRecord,
    expiresAt: row.expires_at,
    cachedAt: nowMs,
  });

  req.user = userRecord;
  req.sessionTokenHash = tokenHash;
  next();
}

interface BankAccountRow {
  id: number;
  user_id: number;
  bank_name: string;
  nickname: string;
  opening_balance: number;
  current_balance: number;
  created_at: string;
  updated_at: string;
}

interface IncomeRow {
  id: number;
  user_id: number;
  tx_code: string;
  income_date: string;
  month: string;
  source: string;
  total_amount: number;
  unallocated_amount: number;
  bank_account_id: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

interface ExpenseRow {
  id: number;
  user_id: number;
  tx_code: string;
  expense_date: string;
  month: string;
  category_id: number;
  subcategory: string;
  amount: number;
  personal_amount?: number | null;
  split_mode?: string;
  tracker_id?: number | null;
  bank_account_id: number | null;
  credit_card_id: number | null;
  payment_method?: string;
  description: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

interface UnifiedTxItem {
  uid: string;
  id: number;
  tx_type: 'income' | 'expense' | 'cc_payment' | 'split_settlement';
  tx_code: string;
  date: string;
  month: string;
  amount: number;
  personal_amount?: number;
  split_mode?: SplitMode;
  split_direction?: SplitDirection;
  splits?: ExpenseSplitItem[];
  tracker_id?: number | null;
  tracker_name?: string;
  bank_account_id: number | null;
  bank_name: string;
  bank_nickname: string;
  credit_card_id?: number | null;
  card_name?: string;
  card_last4?: string;
  payment_method?: 'BANK' | 'CREDIT_CARD' | 'FRIEND_PAID' | 'NET_OFFSET';
  source?: string;
  unallocated_amount?: number;
  allocations?: Array<{ category_id: number; category_name: string; amount: number }>;
  category_id?: number;
  category_name?: string;
  subcategory?: string;
  description?: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

function mapAndMergeUnifiedTransactions(
  incomes: Array<IncomeRow & { bank_name: string; bank_nickname: string }>,
  allocRows: Array<{
    income_id: number;
    category_id: number;
    amount: number;
    category_name: string;
  }>,
  expenses: Array<
    ExpenseRow & {
      bank_name: string;
      bank_nickname: string;
      card_name?: string;
      card_last4?: string;
      category_name: string;
      tracker_name?: string;
    }
  >,
  ccPayments: CreditCardPaymentRow[] = [],
  splitMap: Map<number, ExpenseSplitItem[]> = new Map(),
  splitSettlements: Array<{
    id: number;
    tx_code: string;
    direction: string;
    payment_method: string;
    amount: number;
    settlement_date: string;
    month: string;
    notes: string;
    created_at: string;
    person_name: string;
    expense_description: string;
    bank_account_id: number | null;
    bank_name: string;
    credit_card_id: number | null;
    card_name: string;
    card_last4: string;
  }> = []
): UnifiedTxItem[] {
  const allocMap = new Map<
    number,
    Array<{ category_id: number; category_name: string; amount: number }>
  >();
  for (const row of allocRows) {
    const list = allocMap.get(row.income_id) ?? [];
    list.push({
      category_id: row.category_id,
      category_name: row.category_name,
      amount: roundMoney(row.amount),
    });
    allocMap.set(row.income_id, list);
  }

  const unified: UnifiedTxItem[] = [];

  for (const inc of incomes) {
    unified.push({
      uid: `income-${inc.id}`,
      id: inc.id,
      tx_type: 'income',
      tx_code: inc.tx_code,
      date: inc.income_date,
      month: inc.month,
      amount: roundMoney(inc.total_amount),
      bank_account_id: inc.bank_account_id,
      bank_name: inc.bank_name,
      bank_nickname: inc.bank_nickname,
      payment_method: 'BANK',
      source: inc.source,
      unallocated_amount: roundMoney(inc.unallocated_amount),
      allocations: allocMap.get(inc.id) ?? [],
      notes: inc.notes || '',
      created_at: inc.created_at,
      updated_at: inc.updated_at,
    });
  }

  for (const exp of expenses) {
    const isFriendPaid = exp.payment_method === 'FRIEND_PAID' || exp.split_mode === 'FRIEND_PAID';
    const isCard = !isFriendPaid && (Boolean(exp.credit_card_id) || exp.payment_method === 'CREDIT_CARD');
    const amt = roundMoney(exp.amount);
    const personalAmt =
      exp.personal_amount !== null && exp.personal_amount !== undefined
        ? roundMoney(Number(exp.personal_amount))
        : amt;
    const splits = splitMap.get(exp.id) ?? [];
    unified.push({
      uid: `expense-${exp.id}`,
      id: exp.id,
      tx_type: 'expense',
      tx_code: exp.tx_code,
      date: exp.expense_date,
      month: exp.month,
      amount: amt,
      personal_amount: personalAmt,
      split_mode: ((exp.split_mode as SplitMode) || 'NONE'),
      splits,
      tracker_id: exp.tracker_id ?? null,
      tracker_name: exp.tracker_name || '',
      bank_account_id: exp.bank_account_id ?? null,
      bank_name: exp.bank_name || '',
      bank_nickname: exp.bank_nickname || '',
      credit_card_id: exp.credit_card_id ?? null,
      card_name: exp.card_name || '',
      card_last4: exp.card_last4 || '',
      payment_method: isFriendPaid ? 'FRIEND_PAID' : isCard ? 'CREDIT_CARD' : 'BANK',
      category_id: exp.category_id,
      category_name: exp.category_name,
      subcategory: exp.subcategory || '',
      description: exp.description,
      notes: exp.notes || '',
      created_at: exp.created_at,
      updated_at: exp.updated_at,
    });
  }

  for (const st of splitSettlements) {
    const dir = (st.direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE') as SplitDirection;
    const isCard = st.payment_method === 'CREDIT_CARD';
    unified.push({
      uid: `split-settlement-${st.id}`,
      id: st.id,
      tx_type: 'split_settlement',
      tx_code: st.tx_code,
      date: st.settlement_date,
      month: st.month,
      amount: roundMoney(st.amount),
      split_direction: dir,
      bank_account_id: st.bank_account_id ?? null,
      bank_name: st.bank_name || '',
      bank_nickname: '',
      credit_card_id: st.credit_card_id ?? null,
      card_name: st.card_name || '',
      card_last4: st.card_last4 || '',
      payment_method: isCard ? 'CREDIT_CARD' : 'BANK',
      category_name: dir === 'RECEIVABLE' ? 'Split Reimbursement' : 'Friend Repayment',
      description:
        dir === 'RECEIVABLE'
          ? `Received from ${st.person_name}${st.expense_description ? ` (${st.expense_description})` : ''}`
          : `Paid ${st.person_name}${st.expense_description ? ` (${st.expense_description})` : ''}`,
      notes: st.notes || '',
      created_at: st.created_at,
      updated_at: st.created_at,
    });
  }

  for (const pay of ccPayments) {
    unified.push({
      uid: `cc-payment-${pay.id}`,
      id: pay.id,
      tx_type: 'cc_payment',
      tx_code: pay.tx_code,
      date: pay.payment_date,
      month: pay.month,
      amount: roundMoney(pay.amount),
      bank_account_id: pay.from_bank_id,
      bank_name: pay.from_bank_name,
      bank_nickname: '',
      credit_card_id: pay.card_id,
      card_name: pay.card_name,
      card_last4: pay.last4 || '',
      payment_method: 'BANK',
      category_name: 'Card Bill Payment',
      description: `Paid ${pay.card_name}${pay.last4 ? ` ••${pay.last4}` : ''} bill`,
      notes: pay.notes || '',
      created_at: pay.created_at,
      updated_at: pay.created_at,
    });
  }

  unified.sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return b.created_at.localeCompare(a.created_at);
  });

  return unified;
}

async function getTransactionsWithMonths(
  db: AppDb,
  userId: number,
  filters: {
    type?: string;
    month?: string;
    startDate?: string;
    endDate?: string;
    bankId?: string;
    cardId?: string;
    paymentMode?: string;
    categoryId?: string;
    trackerId?: string;
    search?: string;
  },
  includeMonths: boolean
): Promise<{ transactions: UnifiedTxItem[]; months: string[] }> {
  const typeFilter = (filters.type || 'all').toLowerCase();
  const paymentMode = (filters.paymentMode || 'all').toLowerCase();
  const cardIdNum = filters.cardId ? Number(filters.cardId) : 0;
  const trackerIdNum = filters.trackerId ? Number(filters.trackerId) : 0;

  const needIncomes =
    (typeFilter === 'all' || typeFilter === 'income') &&
    paymentMode !== 'credit_card' &&
    !(cardIdNum > 0) &&
    !(trackerIdNum > 0);
  const needExpenses = typeFilter === 'all' || typeFilter === 'expense';
  const needCcPayments =
    (typeFilter === 'all' || typeFilter === 'cc_payment') &&
    !(filters.categoryId && Number(filters.categoryId) > 0) &&
    !(trackerIdNum > 0);
  const needSettlements =
    (typeFilter === 'all' || typeFilter === 'split_settlement') &&
    !(filters.categoryId && Number(filters.categoryId) > 0) &&
    !(trackerIdNum > 0);

  const monthFilter = filters.month?.trim() || '';
  const hasMonth = Boolean(monthFilter && monthFilter !== 'all');
  const startDate = filters.startDate?.trim() || '';
  const endDate = filters.endDate?.trim() || '';
  const bankIdNum = filters.bankId ? Number(filters.bankId) : 0;
  const catIdNum = filters.categoryId ? Number(filters.categoryId) : 0;
  const searchLower = (filters.search || '').trim().toLowerCase();

  const isUnfilteredAll =
    needIncomes &&
    needExpenses &&
    needCcPayments &&
    needSettlements &&
    !hasMonth &&
    !startDate &&
    !endDate &&
    !(bankIdNum > 0) &&
    !(cardIdNum > 0) &&
    !(trackerIdNum > 0) &&
    paymentMode === 'all' &&
    !(catIdNum > 0);

  const stmts: Array<{ sql: string; args?: any[] }> = [];
  let incIdx = -1;
  let allocIdx = -1;
  let expIdx = -1;
  let payIdx = -1;
  let stlIdx = -1;
  let monthsIdx = -1;

  if (needIncomes) {
    const incConds = ['i.user_id = ?'];
    const incArgs: any[] = [userId];
    if (hasMonth) {
      incConds.push('i.month = ?');
      incArgs.push(monthFilter);
    }
    if (startDate) {
      incConds.push('i.income_date >= ?');
      incArgs.push(startDate);
    }
    if (endDate) {
      incConds.push('i.income_date <= ?');
      incArgs.push(endDate);
    }
    if (bankIdNum > 0) {
      incConds.push('i.bank_account_id = ?');
      incArgs.push(bankIdNum);
    }
    if (catIdNum > 0) {
      incConds.push(
        'EXISTS (SELECT 1 FROM income_allocations iaf WHERE iaf.income_id = i.id AND iaf.category_id = ?)'
      );
      incArgs.push(catIdNum);
    }
    const whereSql = incConds.join(' AND ');

    incIdx = stmts.length;
    stmts.push({
      sql: `
        SELECT
          i.*,
          b.bank_name,
          COALESCE(b.nickname, '') AS bank_nickname
        FROM income_transactions i
        JOIN bank_accounts b ON b.id = i.bank_account_id
        WHERE ${whereSql}
        ORDER BY i.income_date DESC, i.id DESC
      `,
      args: incArgs,
    });

    allocIdx = stmts.length;
    stmts.push({
      sql: `
        SELECT
          ia.income_id,
          ia.category_id,
          ia.amount,
          c.name AS category_name
        FROM income_allocations ia
        JOIN income_transactions i ON i.id = ia.income_id
        JOIN categories c ON c.id = ia.category_id
        WHERE ${whereSql}
        ORDER BY ia.id ASC
      `,
      args: incArgs,
    });
  }

  if (needExpenses) {
    const expConds = ['e.user_id = ?'];
    const expArgs: any[] = [userId];
    if (hasMonth) {
      expConds.push('e.month = ?');
      expArgs.push(monthFilter);
    }
    if (startDate) {
      expConds.push('e.expense_date >= ?');
      expArgs.push(startDate);
    }
    if (endDate) {
      expConds.push('e.expense_date <= ?');
      expArgs.push(endDate);
    }
    if (bankIdNum > 0) {
      expConds.push('e.bank_account_id = ?');
      expArgs.push(bankIdNum);
    }
    if (cardIdNum > 0) {
      expConds.push('e.credit_card_id = ?');
      expArgs.push(cardIdNum);
    } else if (paymentMode === 'credit_card') {
      expConds.push('e.credit_card_id IS NOT NULL');
    } else if (paymentMode === 'bank') {
      expConds.push('e.credit_card_id IS NULL');
    }
    if (catIdNum > 0) {
      expConds.push('e.category_id = ?');
      expArgs.push(catIdNum);
    }
    if (trackerIdNum > 0) {
      expConds.push('e.tracker_id = ?');
      expArgs.push(trackerIdNum);
    }
    const expWhereSql = expConds.join(' AND ');

    expIdx = stmts.length;
    stmts.push({
      sql: `
        SELECT
          e.*,
          COALESCE(b.bank_name, '') AS bank_name,
          COALESCE(b.nickname, '') AS bank_nickname,
          COALESCE(cc.card_name, '') AS card_name,
          COALESCE(cc.last4, '') AS card_last4,
          COALESCE(et.name, '') AS tracker_name,
          c.name AS category_name
        FROM expense_transactions e
        LEFT JOIN bank_accounts b ON b.id = e.bank_account_id
        LEFT JOIN credit_cards cc ON cc.id = e.credit_card_id
        LEFT JOIN expense_trackers et ON et.id = e.tracker_id
        JOIN categories c ON c.id = e.category_id
        WHERE ${expWhereSql}
        ORDER BY e.expense_date DESC, e.id DESC
      `,
      args: expArgs,
    });
  }

  if (needCcPayments) {
    const payConds = ['p.user_id = ?'];
    const payArgs: any[] = [userId];
    if (hasMonth) {
      payConds.push('p.month = ?');
      payArgs.push(monthFilter);
    }
    if (startDate) {
      payConds.push('p.payment_date >= ?');
      payArgs.push(startDate);
    }
    if (endDate) {
      payConds.push('p.payment_date <= ?');
      payArgs.push(endDate);
    }
    if (bankIdNum > 0) {
      payConds.push('p.from_bank_id = ?');
      payArgs.push(bankIdNum);
    }
    if (cardIdNum > 0) {
      payConds.push('p.card_id = ?');
      payArgs.push(cardIdNum);
    }
    payIdx = stmts.length;
    stmts.push({
      sql: `
        SELECT
          p.id, p.user_id, p.card_id, c.card_name, COALESCE(c.last4, '') AS last4,
          p.from_bank_id, b.bank_name AS from_bank_name,
          p.amount, p.payment_date, p.month, p.tx_code, COALESCE(p.notes, '') AS notes, p.created_at
        FROM credit_card_payments p
        JOIN credit_cards c ON c.id = p.card_id
        JOIN bank_accounts b ON b.id = p.from_bank_id
        WHERE ${payConds.join(' AND ')}
        ORDER BY p.payment_date DESC, p.id DESC
      `,
      args: payArgs,
    });
  }

  if (needSettlements) {
    const stlConds = ['st.user_id = ?', "st.payment_method IN ('BANK', 'CREDIT_CARD')"];
    const stlArgs: any[] = [userId];
    if (hasMonth) {
      stlConds.push('st.month = ?');
      stlArgs.push(monthFilter);
    }
    if (startDate) {
      stlConds.push('st.settlement_date >= ?');
      stlArgs.push(startDate);
    }
    if (endDate) {
      stlConds.push('st.settlement_date <= ?');
      stlArgs.push(endDate);
    }
    if (bankIdNum > 0) {
      stlConds.push('st.bank_account_id = ?');
      stlArgs.push(bankIdNum);
    }
    if (cardIdNum > 0) {
      stlConds.push('st.credit_card_id = ?');
      stlArgs.push(cardIdNum);
    }
    stlIdx = stmts.length;
    stmts.push({
      sql: `
        SELECT
          st.id, st.tx_code, st.direction, st.payment_method, st.amount, st.settlement_date, st.month,
          COALESCE(st.notes, '') AS notes, st.created_at,
          s.person_name, COALESCE(e.description, '') AS expense_description,
          st.bank_account_id, COALESCE(b.bank_name, '') AS bank_name,
          st.credit_card_id, COALESCE(cc.card_name, '') AS card_name, COALESCE(cc.last4, '') AS card_last4
        FROM split_settlements st
        JOIN expense_splits s ON s.id = st.split_id
        JOIN expense_transactions e ON e.id = s.expense_id
        LEFT JOIN bank_accounts b ON b.id = st.bank_account_id
        LEFT JOIN credit_cards cc ON cc.id = st.credit_card_id
        WHERE ${stlConds.join(' AND ')}
        ORDER BY st.settlement_date DESC, st.id DESC
      `,
      args: stlArgs,
    });
  }

  if (includeMonths && !isUnfilteredAll) {
    monthsIdx = stmts.length;
    stmts.push({
      sql: `
        SELECT DISTINCT month FROM income_transactions WHERE user_id = ?
        UNION
        SELECT DISTINCT month FROM expense_transactions WHERE user_id = ?
        UNION
        SELECT DISTINCT month FROM credit_card_payments WHERE user_id = ?
        UNION
        SELECT DISTINCT month FROM split_settlements WHERE user_id = ? AND payment_method IN ('BANK', 'CREDIT_CARD')
        ORDER BY month DESC
      `,
      args: [userId, userId, userId, userId],
    });
  }

  const results = await db.readBatch(stmts);

  const incomes = (incIdx >= 0 ? results[incIdx] : []) as Array<
    IncomeRow & { bank_name: string; bank_nickname: string }
  >;
  const allocRows = (allocIdx >= 0 ? results[allocIdx] : []) as Array<{
    income_id: number;
    category_id: number;
    amount: number;
    category_name: string;
  }>;
  const expenses = (expIdx >= 0 ? results[expIdx] : []) as Array<
    ExpenseRow & {
      bank_name: string;
      bank_nickname: string;
      card_name: string;
      card_last4: string;
      tracker_name: string;
      category_name: string;
    }
  >;
  const ccPayments = (payIdx >= 0 ? results[payIdx] : []) as CreditCardPaymentRow[];
  const splitSettlements = (stlIdx >= 0 ? results[stlIdx] : []) as any[];
  const splitMap = await fetchSplitsByExpenseIds(
    db,
    userId,
    expenses.map((e) => Number(e.id))
  );

  let unified = mapAndMergeUnifiedTransactions(
    incomes,
    allocRows,
    expenses,
    ccPayments,
    splitMap,
    splitSettlements
  );

  if (searchLower) {
    unified = unified.filter((item) => {
      const haystacks = [
        item.tx_code,
        item.bank_name,
        item.bank_nickname,
        item.card_name || '',
        item.card_last4 || '',
        item.notes,
        item.source || '',
        item.description || '',
        item.category_name || '',
        item.subcategory || '',
        item.tracker_name || '',
        ...(item.splits ?? []).map((s) => s.person_name),
        ...(item.allocations ?? []).map((a) => a.category_name),
      ]
        .join(' ')
        .toLowerCase();
      return haystacks.includes(searchLower);
    });
  }

  let months: string[] = [];
  if (includeMonths) {
    if (isUnfilteredAll) {
      const mSet = new Set<string>();
      for (const i of incomes) if (i.month) mSet.add(i.month);
      for (const e of expenses) if (e.month) mSet.add(e.month);
      for (const p of ccPayments) if (p.month) mSet.add(p.month);
      for (const s of splitSettlements) if (s.month) mSet.add(s.month);
      months = Array.from(mSet).sort().reverse();
    } else if (monthsIdx >= 0) {
      months = (results[monthsIdx] || []).map((m: { month: string }) => m.month);
    }
  }

  return { transactions: unified, months };
}

async function getUnifiedTransactions(
  db: AppDb,
  userId: number,
  filters: {
    type?: string;
    month?: string;
    startDate?: string;
    endDate?: string;
    bankId?: string;
    cardId?: string;
    paymentMode?: string;
    categoryId?: string;
    trackerId?: string;
    search?: string;
  }
) {
  const { transactions } = await getTransactionsWithMonths(db, userId, filters, false);
  return transactions;
}

async function buildBootstrapPayload(db: AppDb, user: AuthUserRecord, monthQueryRaw: string) {
  const userId = user.id;
  await ensureUserDefaultsSeeded(db, userId);

  const currentMonth = new Date().toISOString().slice(0, 7);
  const monthQuery = monthQueryRaw.trim();
  const selectedMonth =
    monthQuery === 'all'
      ? 'all'
      : isValidMonthStr(monthQuery)
      ? monthQuery
      : currentMonth;
  const hasPeriod = selectedMonth !== 'all';

  const stmts: Array<{ sql: string; args?: any[] }> = [
    // 0: incomeCategories
    { sql: `SELECT * FROM income_categories WHERE user_id = ? ORDER BY id ASC`, args: [userId] },
    // 1: bankAccounts
    { sql: `SELECT * FROM bank_accounts WHERE user_id = ? ORDER BY id ASC`, args: [userId] },
    // 2: monthRows
    {
      sql: `
        SELECT DISTINCT month FROM (
          SELECT month FROM income_transactions WHERE user_id = ?
          UNION
          SELECT month FROM expense_transactions WHERE user_id = ?
        ) ORDER BY month DESC
      `,
      args: [userId, userId],
    },
    // 3: incomeAgg
    {
      sql: `
        SELECT
          COALESCE(SUM(total_amount), 0) AS totalIncome,
          COALESCE(SUM(unallocated_amount), 0) AS totalUnallocated
        FROM income_transactions
        WHERE user_id = ?
      `,
      args: [userId],
    },
    // 4: allocAgg
    {
      sql: `
        SELECT COALESCE(SUM(ia.amount), 0) AS totalAllocated
        FROM income_allocations ia
        JOIN income_transactions i ON i.id = ia.income_id
        WHERE i.user_id = ?
      `,
      args: [userId],
    },
    // 5: expAgg (personal share)
    {
      sql: `SELECT COALESCE(SUM(COALESCE(personal_amount, amount)), 0) AS totalExpenses FROM expense_transactions WHERE user_id = ?`,
      args: [userId],
    },
    // 6: categories
    {
      sql: `SELECT id, name, is_default, COALESCE(notes, '') AS notes, COALESCE(monthly_budget, 0) AS monthly_budget, created_at
            FROM categories WHERE user_id = ? ORDER BY is_default DESC, id ASC`,
      args: [userId],
    },
    // 7: allocRows by category
    {
      sql: `SELECT ia.category_id, SUM(ia.amount) AS total
            FROM income_allocations ia
            JOIN categories c ON c.id = ia.category_id
            WHERE c.user_id = ?
            GROUP BY ia.category_id`,
      args: [userId],
    },
    // 8: spentRows by category (personal share)
    {
      sql: `SELECT category_id, SUM(COALESCE(personal_amount, amount)) AS total
            FROM expense_transactions
            WHERE user_id = ?
            GROUP BY category_id`,
      args: [userId],
    },
    // 9: recentIncomes (LIMIT 15)
    {
      sql: `
        SELECT i.*, b.bank_name, COALESCE(b.nickname, '') AS bank_nickname
        FROM income_transactions i
        JOIN bank_accounts b ON b.id = i.bank_account_id
        WHERE i.user_id = ? ${hasPeriod ? 'AND i.month = ?' : ''}
        ORDER BY i.income_date DESC, i.id DESC
        LIMIT 15
      `,
      args: hasPeriod ? [userId, selectedMonth] : [userId],
    },
    // 10: recentExpenses (LIMIT 15)
    {
      sql: `
        SELECT e.*,
               COALESCE(b.bank_name, '') AS bank_name,
               COALESCE(b.nickname, '') AS bank_nickname,
               COALESCE(cc.card_name, '') AS card_name,
               COALESCE(cc.last4, '') AS card_last4,
               COALESCE(et.name, '') AS tracker_name,
               c.name AS category_name
        FROM expense_transactions e
        LEFT JOIN bank_accounts b ON b.id = e.bank_account_id
        LEFT JOIN credit_cards cc ON cc.id = e.credit_card_id
        LEFT JOIN expense_trackers et ON et.id = e.tracker_id
        JOIN categories c ON c.id = e.category_id
        WHERE e.user_id = ? ${hasPeriod ? 'AND e.month = ?' : ''}
        ORDER BY e.expense_date DESC, e.id DESC
        LIMIT 15
      `,
      args: hasPeriod ? [userId, selectedMonth] : [userId],
    },
    // 11: transfers
    {
      sql: `
        SELECT
          t.*,
          b1.bank_name AS from_bank_name,
          b2.bank_name AS to_bank_name
        FROM account_transfers t
        JOIN bank_accounts b1 ON b1.id = t.from_bank_id
        JOIN bank_accounts b2 ON b2.id = t.to_bank_id
        WHERE t.user_id = ?
        ORDER BY t.transfer_date DESC, t.id DESC
      `,
      args: [userId],
    },
  ];

  const ccPrep = buildCreditCardBatchStatements(
    userId,
    selectedMonth === 'all' ? currentMonth : selectedMonth
  );
  const ccStartIdx = stmts.length;
  stmts.push(...ccPrep.stmts);

  let recentAllocIdx = -1;
  if (hasPeriod) {
    recentAllocIdx = stmts.length;
    // pInc, pExp, periodSpentRows
    stmts.push({
      sql: `SELECT COALESCE(SUM(total_amount), 0) as s FROM income_transactions WHERE user_id = ? AND month = ?`,
      args: [userId, selectedMonth],
    });
    stmts.push({
      sql: `SELECT COALESCE(SUM(COALESCE(personal_amount, amount)), 0) as s FROM expense_transactions WHERE user_id = ? AND month = ?`,
      args: [userId, selectedMonth],
    });
    stmts.push({
      sql: `SELECT category_id, SUM(COALESCE(personal_amount, amount)) AS total
            FROM expense_transactions
            WHERE user_id = ? AND month = ?
            GROUP BY category_id`,
      args: [userId, selectedMonth],
    });
  }

  const results = await db.readBatch(stmts);
  const incomeCategories = results[0] as Array<{ id: number; name: string; is_default: number; notes: string }>;
  const bankAccounts = results[1] as BankAccountRow[];
  const monthRows = results[2] as Array<{ month: string }>;
  const incomeAgg = (results[3]?.[0] || { totalIncome: 0, totalUnallocated: 0 }) as {
    totalIncome: number;
    totalUnallocated: number;
  };
  const allocAgg = (results[4]?.[0] || { totalAllocated: 0 }) as { totalAllocated: number };
  const expAgg = (results[5]?.[0] || { totalExpenses: 0 }) as { totalExpenses: number };
  const rawCats = results[6] || [];
  const allocRowsByCat = (results[7] || []) as Array<{ category_id: number; total: number }>;
  const spentRowsByCat = (results[8] || []) as Array<{ category_id: number; total: number }>;
  const recentIncomes = (results[9] || []) as Array<IncomeRow & { bank_name: string; bank_nickname: string }>;
  const recentExpenses = (results[10] || []) as Array<
    ExpenseRow & {
      bank_name: string;
      bank_nickname: string;
      card_name: string;
      card_last4: string;
      tracker_name: string;
      category_name: string;
    }
  >;
  const transfers = (results[11] || []) as any[];

  const ccBootstrap = hydrateCreditCardData(
    results.slice(ccStartIdx, ccStartIdx + ccPrep.stmts.length),
    ccPrep.refDateIso
  );

  const pInc = hasPeriod && recentAllocIdx >= 0 ? ((results[recentAllocIdx]?.[0] || { s: 0 }) as { s: number }) : { s: 0 };
  const pExp = hasPeriod && recentAllocIdx >= 0 ? ((results[recentAllocIdx + 1]?.[0] || { s: 0 }) as { s: number }) : { s: 0 };
  const periodSpentRows = hasPeriod && recentAllocIdx >= 0
    ? ((results[recentAllocIdx + 2] || []) as Array<{ category_id: number; total: number }>)
    : [];

  let recentAllocRows: Array<{
    income_id: number;
    category_id: number;
    amount: number;
    category_name: string;
  }> = [];
  if (recentIncomes.length > 0) {
    const placeholders = recentIncomes.map(() => '?').join(', ');
    recentAllocRows = await db.all(
      `SELECT ia.income_id, ia.category_id, ia.amount, c.name AS category_name
       FROM income_allocations ia
       JOIN categories c ON c.id = ia.category_id
       WHERE ia.income_id IN (${placeholders})
       ORDER BY ia.id ASC`,
      ...recentIncomes.map((i) => i.id)
    );
  }

  const categories = buildCategorySummaries(
    rawCats,
    allocRowsByCat,
    spentRowsByCat,
    periodSpentRows,
    hasPeriod
  );

  const recentPeriodPayments = ccBootstrap.creditCardPayments.filter(
    (p) => !hasPeriod || p.month === selectedMonth
  ) as unknown as CreditCardPaymentRow[];

  const [recentSplitMap, trackers, splitOverview] = await Promise.all([
    fetchSplitsByExpenseIds(
      db,
      userId,
      recentExpenses.map((e) => Number(e.id))
    ),
    getTrackersWithStats(db, userId),
    getSplitBootstrapSummary(db, userId),
  ]);

  const recentSettlements = await db.all<any>(
    `SELECT st.id, st.tx_code, st.direction, st.payment_method, st.amount, st.settlement_date, st.month,
            COALESCE(st.notes, '') AS notes, st.created_at,
            s.person_name, COALESCE(e.description, '') AS expense_description,
            st.bank_account_id, COALESCE(b.bank_name, '') AS bank_name,
            st.credit_card_id, COALESCE(cc.card_name, '') AS card_name, COALESCE(cc.last4, '') AS card_last4
     FROM split_settlements st
     JOIN expense_splits s ON s.id = st.split_id
     JOIN expense_transactions e ON e.id = s.expense_id
     LEFT JOIN bank_accounts b ON b.id = st.bank_account_id
     LEFT JOIN credit_cards cc ON cc.id = st.credit_card_id
     WHERE st.user_id = ? AND st.payment_method IN ('BANK', 'CREDIT_CARD') ${hasPeriod ? 'AND st.month = ?' : ''}
     ORDER BY st.settlement_date DESC, st.id DESC
     LIMIT 10`,
    ...(hasPeriod ? [userId, selectedMonth] : [userId])
  );

  const recentTransactions = mapAndMergeUnifiedTransactions(
    recentIncomes,
    recentAllocRows,
    recentExpenses,
    recentPeriodPayments.slice(0, 10),
    recentSplitMap,
    recentSettlements
  ).slice(0, 15);

  const availableMonths = Array.from(
    new Set([currentMonth, ...monthRows.map((r) => r.month)])
  )
    .sort()
    .reverse();

  const periodIncome = selectedMonth === 'all' ? incomeAgg.totalIncome : pInc.s;
  const periodExpenses = selectedMonth === 'all' ? expAgg.totalExpenses : pExp.s;
  const periodNet = roundMoney(periodIncome - periodExpenses);
  const savingsRate =
    periodIncome > 0
      ? Math.round(((periodIncome - periodExpenses) / periodIncome) * 100)
      : 0;

  const totalBankBalance = roundMoney(
    bankAccounts.reduce((acc, b) => acc + Number(b.current_balance || 0), 0)
  );

  return {
    user,
    needsSetup: bankAccounts.length === 0,
    bankAccounts: bankAccounts.map((b) => ({
      ...b,
      opening_balance: roundMoney(b.opening_balance),
      current_balance: roundMoney(b.current_balance),
    })),
    creditCards: ccBootstrap.creditCards,
    creditCardSummary: ccBootstrap.creditCardSummary,
    creditCardPayments: ccBootstrap.creditCardPayments,
    categories,
    incomeCategories,
    periodSummary: {
      selectedMonth,
      availableMonths,
      periodIncome: roundMoney(periodIncome),
      periodExpenses: roundMoney(periodExpenses),
      periodNet,
      savingsRate,
    },
    totals: {
      totalBankBalance,
      totalIncome: roundMoney(incomeAgg.totalIncome),
      totalAllocated: roundMoney(allocAgg.totalAllocated),
      totalUnallocated: roundMoney(incomeAgg.totalUnallocated),
      totalExpenses: roundMoney(expAgg.totalExpenses),
    },
    recentTransactions,
    transfers: transfers.map((t) => ({
      ...t,
      amount: roundMoney(t.amount),
    })),
    trackers,
    splitSummary: splitOverview.splitSummary,
    splitContacts: splitOverview.splitContacts,
  };
}

export const app = express();
app.use(express.json({ limit: '15mb' }));

// Ensure DB initializes at startup
const startupDb = getDb();
initializeSchema(startupDb).catch((err) => console.error('Database schema initialization error:', err));

  // -------------------- Public Auth Endpoints --------------------
  app.get('/api/auth/status', async (_req: Request, res: Response) => {
    const db = getDb();
    const [usersRes, legacyRes] = await db.readBatch([
      { sql: `SELECT COUNT(*) as cnt FROM users` },
      { sql: `SELECT COUNT(*) as cnt FROM bank_accounts WHERE user_id IS NULL` },
    ]);
    const userCnt = Number((usersRes?.[0] as { cnt: number } | undefined)?.cnt || 0);
    const legacyRows = Number((legacyRes?.[0] as { cnt: number } | undefined)?.cnt || 0);
    res.json({
      hasUsers: userCnt > 0,
      hasLegacyData: userCnt === 0 && legacyRows > 0,
    });
  });

  app.post('/api/auth/register', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const rawUsername = typeof req.body.username === 'string' ? req.body.username.trim() : '';
      const displayName =
        typeof req.body.display_name === 'string' ? req.body.display_name.trim() : '';
      const password = typeof req.body.password === 'string' ? req.body.password : '';

      if (rawUsername.length < 3 || rawUsername.length > 32) {
        throw new HttpError(400, 'Username must be between 3 and 32 characters.');
      }
      if (!/^[a-zA-Z0-9_.-]+$/.test(rawUsername)) {
        throw new HttpError(
          400,
          'Username may only contain letters, numbers, dots, underscores, and hyphens.'
        );
      }
      if (password.length < 6 || password.length > 128) {
        throw new HttpError(400, 'Password must be at least 6 characters long.');
      }

      const existing = await db
        .prepare(`SELECT id FROM users WHERE username = ? COLLATE NOCASE`)
        .get(rawUsername);
      if (existing) {
        throw new HttpError(409, `Username "${rawUsername}" is already taken.`);
      }

      const result = await db.transaction(async () => {
        const userCountBefore = (
          (await db.prepare(`SELECT COUNT(*) as cnt FROM users`).get()) as { cnt: number }
        ).cnt;

        const now = new Date().toISOString();
        const passwordHash = hashPassword(password);
        const ins = await db
          .prepare(
            `INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)`
          )
          .run(rawUsername, displayName, passwordHash, now);
        const userId = Number(ins.lastInsertRowid);

        if (userCountBefore === 0) {
          await claimLegacyRowsForFirstUser(db, userId);
        }

        const token = await createSessionForUser(db, userId);
        const user = (await db
          .prepare(
            `SELECT id, username, COALESCE(display_name, '') AS display_name, created_at FROM users WHERE id = ?`
          )
          .get(userId)) as AuthUserRecord;

        return { token, user };
      });

      await ensureUserDefaultsSeeded(db, result.user.id);
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to register user account.' });
      }
    }
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const rawUsername = typeof req.body.username === 'string' ? req.body.username.trim() : '';
      const password = typeof req.body.password === 'string' ? req.body.password : '';

      if (!rawUsername || !password) {
        throw new HttpError(400, 'Username and password are required.');
      }

      const userRow = (await db
        .prepare(
          `SELECT id, username, COALESCE(display_name, '') AS display_name, password_hash, created_at FROM users WHERE username = ? COLLATE NOCASE`
        )
        .get(rawUsername)) as (AuthUserRecord & { password_hash: string }) | undefined;

      if (!userRow || !verifyPassword(password, userRow.password_hash)) {
        throw new HttpError(401, 'Invalid username or password.');
      }

      await seedDefaultCategoriesForUser(db, userRow.id);
      const token = await createSessionForUser(db, userRow.id);

      res.json({
        token,
        user: {
          id: userRow.id,
          username: userRow.username,
          display_name: userRow.display_name,
          created_at: userRow.created_at,
        },
      });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to sign in.' });
      }
    }
  });

  app.post('/api/auth/google', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const credential = typeof req.body.credential === 'string' ? req.body.credential : '';
      if (!credential) {
        throw new HttpError(400, 'Google credential token is required.');
      }

      const clientId =
        process.env.GOOGLE_CLIENT_ID ||
        '607681341515-m4pd8qmlosga6ino5g9c2cqho6ptm0j6.apps.googleusercontent.com';
      const client = getGoogleOAuthClient(clientId);

      const ticket = await client.verifyIdToken({
        idToken: credential,
        audience: clientId,
      });

      const payload = ticket.getPayload();
      if (!payload || !payload.sub) {
        throw new HttpError(400, 'Invalid Google ID token payload.');
      }

      const googleId = payload.sub;
      const email = payload.email || '';
      const name =
        payload.name || payload.given_name || (email ? email.split('@')[0] : 'Google User');
      const picture = payload.picture || '';
      const now = new Date().toISOString();

      const result = await db.transaction(async () => {
        // 1. Check if user already exists by google_id
        let user = (await db
          .prepare(
            `SELECT id, username, COALESCE(display_name, '') AS display_name, COALESCE(email, '') AS email, COALESCE(avatar_url, '') AS avatar_url, created_at FROM users WHERE google_id = ?`
          )
          .get(googleId)) as AuthUserRecord | undefined;

        // 2. If not found by google_id, check if user exists by email to link account
        if (!user && email) {
          user = (await db
            .prepare(
              `SELECT id, username, COALESCE(display_name, '') AS display_name, COALESCE(email, '') AS email, COALESCE(avatar_url, '') AS avatar_url, created_at FROM users WHERE email = ? COLLATE NOCASE`
            )
            .get(email)) as AuthUserRecord | undefined;

          if (user) {
            await db.prepare(
              `UPDATE users SET google_id = ?, avatar_url = COALESCE(NULLIF(avatar_url, ''), ?) WHERE id = ?`
            ).run(googleId, picture, user.id);
            user.avatar_url = user.avatar_url || picture;
          }
        }

        // 3. If still no user, create a new user
        if (!user) {
          const userCountBefore = (
            (await db.prepare(`SELECT COUNT(*) as cnt FROM users`).get()) as { cnt: number }
          ).cnt;

          let baseUsername =
            (email ? email.split('@')[0] : name).replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase() ||
            'user';
          if (baseUsername.length < 3) baseUsername = baseUsername + '_user';
          let candidateUsername = baseUsername;
          let counter = 1;
          while (
            await db.prepare(`SELECT id FROM users WHERE username = ? COLLATE NOCASE`).get(candidateUsername)
          ) {
            candidateUsername = `${baseUsername}${counter}`;
            counter++;
          }

          const dummyPasswordHash = hashPassword(crypto.randomBytes(32).toString('hex'));
          const ins = await db
            .prepare(
              `INSERT INTO users (username, display_name, password_hash, google_id, email, avatar_url, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
            )
            .run(candidateUsername, name, dummyPasswordHash, googleId, email, picture, now);

          const newUserId = Number(ins.lastInsertRowid);

          if (userCountBefore === 0) {
            await claimLegacyRowsForFirstUser(db, newUserId);
          }

          user = {
            id: newUserId,
            username: candidateUsername,
            display_name: name,
            email,
            avatar_url: picture,
            created_at: now,
          };
        } else {
          if (picture && !user.avatar_url) {
            await db.prepare(`UPDATE users SET avatar_url = ? WHERE id = ?`).run(picture, user.id);
            user.avatar_url = picture;
          }
        }

        const token = await createSessionForUser(db, user.id);
        return { token, user };
      });

      const bootstrap = await buildBootstrapPayload(db, result.user, '');
      res.json({ ...result, bootstrap });
    } catch (err: any) {
      console.error('Google auth error:', err);
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(401).json({ error: err?.message || 'Google authentication failed.' });
      }
    }
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/logout', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    if (req.sessionTokenHash) {
      sessionCache.delete(req.sessionTokenHash);
      await db.prepare(`DELETE FROM user_sessions WHERE token_hash = ?`).run(req.sessionTokenHash);
    }
    res.json({ success: true });
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const currentPassword =
        typeof req.body.current_password === 'string' ? req.body.current_password : '';
      const newPassword = typeof req.body.new_password === 'string' ? req.body.new_password : '';

      if (!currentPassword || !newPassword) {
        throw new HttpError(400, 'Current password and new password are required.');
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        throw new HttpError(400, 'New password must be at least 6 characters long.');
      }

      const userRow = (await db
        .prepare(`SELECT password_hash FROM users WHERE id = ?`)
        .get(userId)) as { password_hash: string } | undefined;

      if (!userRow || !verifyPassword(currentPassword, userRow.password_hash)) {
        throw new HttpError(401, 'Current password is incorrect.');
      }

      const nextHash = hashPassword(newPassword);
      await db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(nextHash, userId);
      for (const [k, v] of sessionCache.entries()) {
        if (v.user.id === userId) sessionCache.delete(k);
      }

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update password.' });
      }
    }
  });

  // -------------------- Authenticated Finance Endpoints --------------------
  // Bootstrap endpoint
  app.get('/api/bootstrap', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const monthQuery = typeof req.query.month === 'string' ? req.query.month : '';
      const payload = await buildBootstrapPayload(db, req.user!, monthQuery);
      res.json(payload);
    } catch (err: any) {
      console.error('Bootstrap error:', err);
      res.status(500).json({ error: err?.message || 'Failed to load dashboard data.' });
    }
  });

  // Fast lightweight period summary for Home Cash Flow month switching
  app.get('/api/period-summary', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const currentMonth = new Date().toISOString().slice(0, 7);
      const monthQuery = typeof req.query.month === 'string' ? req.query.month.trim() : '';
      const selectedMonth =
        monthQuery === 'all'
          ? 'all'
          : isValidMonthStr(monthQuery)
          ? monthQuery
          : currentMonth;
      const hasPeriod = selectedMonth !== 'all';

      const [incRows, expRows, catRows] = await db.readBatch([
        {
          sql: `SELECT COALESCE(SUM(total_amount), 0) AS s FROM income_transactions WHERE user_id = ? ${hasPeriod ? 'AND month = ?' : ''}`,
          args: hasPeriod ? [userId, selectedMonth] : [userId],
        },
        {
          sql: `SELECT COALESCE(SUM(COALESCE(personal_amount, amount)), 0) AS s FROM expense_transactions WHERE user_id = ? ${hasPeriod ? 'AND month = ?' : ''}`,
          args: hasPeriod ? [userId, selectedMonth] : [userId],
        },
        {
          sql: `SELECT category_id, COALESCE(SUM(COALESCE(personal_amount, amount)), 0) AS total
                FROM expense_transactions
                WHERE user_id = ? ${hasPeriod ? 'AND month = ?' : ''}
                GROUP BY category_id`,
          args: hasPeriod ? [userId, selectedMonth] : [userId],
        },
      ]);

      const periodIncome = roundMoney(Number((incRows?.[0] as any)?.s || 0));
      const periodExpenses = roundMoney(Number((expRows?.[0] as any)?.s || 0));
      const periodNet = roundMoney(periodIncome - periodExpenses);
      const savingsRate =
        periodIncome > 0 ? Math.round(((periodIncome - periodExpenses) / periodIncome) * 100) : 0;

      const categoryTotals: Record<number, number> = {};
      for (const r of (catRows || []) as Array<{ category_id: number; total: number }>) {
        categoryTotals[Number(r.category_id)] = roundMoney(Number(r.total || 0));
      }

      res.json({
        selectedMonth,
        periodIncome,
        periodExpenses,
        periodNet,
        savingsRate,
        categoryTotals,
      });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to compute period summary.' });
    }
  });

  registerTrackerAndSplitRoutes(app, getDb, requireAuth);

  // Bank Accounts
  app.post('/api/banks', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const bankName = typeof req.body.bank_name === 'string' ? req.body.bank_name.trim() : '';
      const nickname = typeof req.body.nickname === 'string' ? req.body.nickname.trim() : '';
      if (!bankName) {
        throw new HttpError(400, 'Bank name is required.');
      }
      const openingBalance = parseNonNegativeAmount(req.body.opening_balance, 'Opening balance');
      const now = new Date().toISOString();
      const today = now.slice(0, 10);
      const month = now.slice(0, 7);

      const created = await db.transaction(async () => {
        const result = await db
          .prepare(
            `INSERT INTO bank_accounts (user_id, bank_name, nickname, opening_balance, current_balance, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(userId, bankName, nickname, openingBalance, openingBalance, now, now);

        const bankId = Number(result.lastInsertRowid);

        await db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'BANK_OPENING', 'bank_accounts', ?, ?, ?, ?, ?, NULL, ?, 'CREDIT', ?, ?)`
        ).run(
          userId,
          bankId,
          `BNK-${String(bankId).padStart(4, '0')}`,
          today,
          month,
          bankId,
          openingBalance,
          `Opening balance for ${bankName}${nickname ? ` (${nickname})` : ''}`,
          now
        );

        await db.prepare(
          `INSERT OR REPLACE INTO app_settings (user_id, key, value, updated_at) VALUES (?, 'initial_setup_done', 'true', ?)`
        ).run(userId, now);

        return await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(bankId, userId);
      });

      res.status(201).json({ bank: created });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to create bank account.' });
      }
    }
  });

  app.put('/api/banks/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const bankId = Number(req.params.id);
      if (!Number.isInteger(bankId) || bankId <= 0) {
        throw new HttpError(400, 'Invalid bank account ID.');
      }
      const bankName = typeof req.body.bank_name === 'string' ? req.body.bank_name.trim() : '';
      const nickname = typeof req.body.nickname === 'string' ? req.body.nickname.trim() : '';
      if (!bankName) {
        throw new HttpError(400, 'Bank name is required.');
      }

      const hasOpeningEdit = req.body.opening_balance !== undefined && req.body.opening_balance !== null;
      const requestedOpening = hasOpeningEdit
        ? parseNonNegativeAmount(req.body.opening_balance, 'Opening balance')
        : null;

      const updated = await db.transaction(async () => {
        const existing = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(bankId, userId)) as BankAccountRow | undefined;
        if (!existing) {
          throw new HttpError(404, 'Bank account not found.');
        }

        const newOpening = requestedOpening !== null ? requestedOpening : roundMoney(existing.opening_balance);
        const delta = roundMoney(newOpening - existing.opening_balance);
        const newCurrent = roundMoney(existing.current_balance + delta);
        if (newCurrent < 0) {
          throw new HttpError(
            400,
            `Cannot reduce opening balance because current balance (${formatINR(existing.current_balance)}) would become negative.`
          );
        }

        const now = new Date().toISOString();
        await db.prepare(
          `UPDATE bank_accounts SET bank_name = ?, nickname = ?, opening_balance = ?, current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(bankName, nickname, newOpening, newCurrent, now, bankId, userId);

        const nextRow = await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(bankId, userId);

        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'BANK_ACCOUNT', ?, ?, 'EDIT', ?, ?, ?)`
        ).run(
          userId,
          bankId,
          `BNK-${String(bankId).padStart(4, '0')}`,
          JSON.stringify(existing),
          JSON.stringify(nextRow),
          now
        );

        return nextRow;
      });

      res.json({ bank: updated });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update bank account.' });
      }
    }
  });

  app.delete('/api/banks/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const bankId = Number(req.params.id);
      if (!Number.isInteger(bankId) || bankId <= 0) {
        throw new HttpError(400, 'Invalid bank account ID.');
      }

      await db.transaction(async () => {
        const existing = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(bankId, userId)) as BankAccountRow | undefined;
        if (!existing) {
          throw new HttpError(404, 'Bank account not found.');
        }

        const totalBanks = (
          (await db
            .prepare(`SELECT COUNT(*) as cnt FROM bank_accounts WHERE user_id = ?`)
            .get(userId)) as { cnt: number }
        ).cnt;
        if (totalBanks <= 1) {
          throw new HttpError(400, 'At least one bank account must remain configured.');
        }

        const incCount = (
          (await db
            .prepare(
              `SELECT COUNT(*) as cnt FROM income_transactions WHERE bank_account_id = ? AND user_id = ?`
            )
            .get(bankId, userId)) as { cnt: number }
        ).cnt;
        const expCount = (
          (await db
            .prepare(
              `SELECT COUNT(*) as cnt FROM expense_transactions WHERE bank_account_id = ? AND user_id = ?`
            )
            .get(bankId, userId)) as { cnt: number }
        ).cnt;

        if (incCount > 0 || expCount > 0) {
          throw new HttpError(
            400,
            'Cannot delete a bank account with existing income or expense transactions. Edit or remove its transactions first.'
          );
        }

        const now = new Date().toISOString();
        await db.prepare(
          `DELETE FROM transaction_ledger WHERE ref_table = 'bank_accounts' AND ref_id = ? AND user_id = ?`
        ).run(bankId, userId);
        await db.prepare(`DELETE FROM bank_accounts WHERE id = ? AND user_id = ?`).run(bankId, userId);
        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'BANK_ACCOUNT', ?, ?, 'DELETE', ?, NULL, ?)`
        ).run(
          userId,
          bankId,
          `BNK-${String(bankId).padStart(4, '0')}`,
          JSON.stringify(existing),
          now
        );
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to delete bank account.' });
      }
    }
  });

  app.get('/api/banks/:id/transactions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const bankId = Number(req.params.id);
      if (!Number.isInteger(bankId) || bankId <= 0) {
        throw new HttpError(400, 'Invalid bank account ID.');
      }

      const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : 'all';
      const hasMonth = Boolean(monthParam && monthParam !== 'all' && isValidMonthStr(monthParam));

      const incWhere = hasMonth
        ? `user_id = ? AND bank_account_id = ? AND month = ?`
        : `user_id = ? AND bank_account_id = ?`;
      const incArgs = hasMonth ? [userId, bankId, monthParam] : [userId, bankId];

      const expWhere = hasMonth
        ? `e.user_id = ? AND e.bank_account_id = ? AND e.credit_card_id IS NULL AND e.month = ?`
        : `e.user_id = ? AND e.bank_account_id = ? AND e.credit_card_id IS NULL`;
      const expArgs = hasMonth ? [userId, bankId, monthParam] : [userId, bankId];

      const payWhere = hasMonth
        ? `p.user_id = ? AND p.from_bank_id = ? AND p.month = ?`
        : `p.user_id = ? AND p.from_bank_id = ?`;
      const payArgs = hasMonth ? [userId, bankId, monthParam] : [userId, bankId];

      const trfWhere = hasMonth
        ? `t.user_id = ? AND (t.from_bank_id = ? OR t.to_bank_id = ?) AND t.month = ?`
        : `t.user_id = ? AND (t.from_bank_id = ? OR t.to_bank_id = ?)`;
      const trfArgs = hasMonth ? [userId, bankId, bankId, monthParam] : [userId, bankId, bankId];

      const stlWhere = hasMonth
        ? `st.user_id = ? AND st.bank_account_id = ? AND st.payment_method = 'BANK' AND st.month = ?`
        : `st.user_id = ? AND st.bank_account_id = ? AND st.payment_method = 'BANK'`;
      const stlArgs = hasMonth ? [userId, bankId, monthParam] : [userId, bankId];

      const stmts: Array<{ sql: string; args?: any[] }> = [
        {
          sql: `SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`,
          args: [bankId, userId],
        },
        {
          sql: `SELECT id, tx_code, source, total_amount, income_date, month, COALESCE(notes, '') AS notes, created_at
                FROM income_transactions
                WHERE ${incWhere}
                ORDER BY income_date DESC, id DESC`,
          args: incArgs,
        },
        {
          sql: `SELECT e.id, e.tx_code, e.description, e.subcategory, e.amount, e.expense_date, e.month,
                       COALESCE(e.notes, '') AS notes, e.created_at, c.name AS category_name
                FROM expense_transactions e
                JOIN categories c ON c.id = e.category_id
                WHERE ${expWhere}
                ORDER BY e.expense_date DESC, e.id DESC`,
          args: expArgs,
        },
        {
          sql: `SELECT p.id, p.tx_code, p.amount, p.payment_date, p.month, COALESCE(p.notes, '') AS notes, p.created_at,
                       cc.card_name, COALESCE(cc.last4, '') AS card_last4
                FROM credit_card_payments p
                JOIN credit_cards cc ON cc.id = p.card_id
                WHERE ${payWhere}
                ORDER BY p.payment_date DESC, p.id DESC`,
          args: payArgs,
        },
        {
          sql: `SELECT t.id, t.tx_code, t.from_bank_id, t.to_bank_id, t.amount, t.transfer_date, t.month,
                       COALESCE(t.notes, '') AS notes, t.created_at,
                       b1.bank_name AS from_bank_name, COALESCE(b1.nickname, '') AS from_bank_nickname,
                       b2.bank_name AS to_bank_name, COALESCE(b2.nickname, '') AS to_bank_nickname
                FROM account_transfers t
                JOIN bank_accounts b1 ON b1.id = t.from_bank_id
                JOIN bank_accounts b2 ON b2.id = t.to_bank_id
                WHERE ${trfWhere}
                ORDER BY t.transfer_date DESC, t.id DESC`,
          args: trfArgs,
        },
        {
          sql: `SELECT st.id, st.tx_code, st.direction, st.amount, st.settlement_date, st.month,
                       COALESCE(st.notes, '') AS notes, st.created_at,
                       s.person_name, COALESCE(e.description, '') AS expense_description
                FROM split_settlements st
                JOIN expense_splits s ON s.id = st.split_id
                JOIN expense_transactions e ON e.id = s.expense_id
                WHERE ${stlWhere}
                ORDER BY st.settlement_date DESC, st.id DESC`,
          args: stlArgs,
        },
      ];

      if (hasMonth) {
        stmts.push({
          sql: `SELECT DISTINCT month FROM income_transactions WHERE user_id = ? AND bank_account_id = ?
                UNION
                SELECT DISTINCT month FROM expense_transactions WHERE user_id = ? AND bank_account_id = ? AND credit_card_id IS NULL
                UNION
                SELECT DISTINCT month FROM credit_card_payments WHERE user_id = ? AND from_bank_id = ?
                UNION
                SELECT DISTINCT month FROM account_transfers WHERE user_id = ? AND (from_bank_id = ? OR to_bank_id = ?)
                UNION
                SELECT DISTINCT month FROM split_settlements WHERE user_id = ? AND bank_account_id = ? AND payment_method = 'BANK'
                ORDER BY month DESC`,
          args: [userId, bankId, userId, bankId, userId, bankId, userId, bankId, bankId, userId, bankId],
        });
      }

      const results = await db.readBatch(stmts);
      const bank = (results[0]?.[0] || undefined) as BankAccountRow | undefined;
      if (!bank) {
        throw new HttpError(404, 'Bank account not found.');
      }
      const incomes = (results[1] || []) as Array<{
        id: number;
        tx_code: string;
        source: string;
        total_amount: number;
        income_date: string;
        month: string;
        notes: string;
        created_at: string;
      }>;
      const expenses = (results[2] || []) as Array<{
        id: number;
        tx_code: string;
        description: string;
        subcategory: string;
        amount: number;
        expense_date: string;
        month: string;
        notes: string;
        created_at: string;
        category_name: string;
      }>;
      const ccPayments = (results[3] || []) as Array<{
        id: number;
        tx_code: string;
        amount: number;
        payment_date: string;
        month: string;
        notes: string;
        created_at: string;
        card_name: string;
        card_last4: string;
      }>;
      const transfers = (results[4] || []) as Array<{
        id: number;
        tx_code: string;
        from_bank_id: number;
        to_bank_id: number;
        amount: number;
        transfer_date: string;
        month: string;
        notes: string;
        created_at: string;
        from_bank_name: string;
        from_bank_nickname: string;
        to_bank_name: string;
        to_bank_nickname: string;
      }>;

      const settlements = (results[5] || []) as Array<{
        id: number;
        tx_code: string;
        direction: string;
        amount: number;
        settlement_date: string;
        month: string;
        notes: string;
        created_at: string;
        person_name: string;
        expense_description: string;
      }>;

      type BankLedgerEntry = {
        uid: string;
        id: number;
        kind: 'income' | 'expense' | 'cc_payment' | 'transfer_in' | 'transfer_out' | 'split_settlement';
        direction: 'CREDIT' | 'DEBIT';
        tx_code: string;
        date: string;
        month: string;
        amount: number;
        title: string;
        subtitle: string;
        notes: string;
        created_at: string;
      };

      const transactions: BankLedgerEntry[] = [];
      let totalCredits = 0;
      let totalDebits = 0;

      for (const inc of incomes) {
        const amt = roundMoney(inc.total_amount);
        totalCredits += amt;
        transactions.push({
          uid: `income-${inc.id}`,
          id: inc.id,
          kind: 'income',
          direction: 'CREDIT',
          tx_code: inc.tx_code,
          date: inc.income_date,
          month: inc.month,
          amount: amt,
          title: inc.source ? `${inc.source} Income` : 'Income',
          subtitle: 'Income Deposit',
          notes: inc.notes || '',
          created_at: inc.created_at,
        });
      }

      for (const exp of expenses) {
        const amt = roundMoney(exp.amount);
        totalDebits += amt;
        transactions.push({
          uid: `expense-${exp.id}`,
          id: exp.id,
          kind: 'expense',
          direction: 'DEBIT',
          tx_code: exp.tx_code,
          date: exp.expense_date,
          month: exp.month,
          amount: amt,
          title: exp.description || exp.category_name,
          subtitle: exp.subcategory ? `${exp.category_name} • ${exp.subcategory}` : exp.category_name,
          notes: exp.notes || '',
          created_at: exp.created_at,
        });
      }

      for (const pay of ccPayments) {
        const amt = roundMoney(pay.amount);
        totalDebits += amt;
        const cardLabel = `${pay.card_name}${pay.card_last4 ? ` ••${pay.card_last4}` : ''}`;
        transactions.push({
          uid: `cc-payment-${pay.id}`,
          id: pay.id,
          kind: 'cc_payment',
          direction: 'DEBIT',
          tx_code: pay.tx_code,
          date: pay.payment_date,
          month: pay.month,
          amount: amt,
          title: `Paid ${cardLabel} bill`,
          subtitle: 'Credit Card Bill Payment',
          notes: pay.notes || '',
          created_at: pay.created_at,
        });
      }

      for (const trf of transfers) {
        const amt = roundMoney(trf.amount);
        const isIncoming = Number(trf.to_bank_id) === bankId;
        if (isIncoming) {
          totalCredits += amt;
        } else {
          totalDebits += amt;
        }
        const counterparty = isIncoming
          ? `${trf.from_bank_name}${trf.from_bank_nickname ? ` (${trf.from_bank_nickname})` : ''}`
          : `${trf.to_bank_name}${trf.to_bank_nickname ? ` (${trf.to_bank_nickname})` : ''}`;

        transactions.push({
          uid: `transfer-${isIncoming ? 'in' : 'out'}-${trf.id}`,
          id: trf.id,
          kind: isIncoming ? 'transfer_in' : 'transfer_out',
          direction: isIncoming ? 'CREDIT' : 'DEBIT',
          tx_code: trf.tx_code,
          date: trf.transfer_date,
          month: trf.month,
          amount: amt,
          title: isIncoming ? `Transfer from ${counterparty}` : `Transfer to ${counterparty}`,
          subtitle: isIncoming ? 'Account Transfer In' : 'Account Transfer Out',
          notes: trf.notes || '',
          created_at: trf.created_at,
        });
      }

      for (const st of settlements) {
        const amt = roundMoney(st.amount);
        const isIncoming = st.direction !== 'PAYABLE';
        if (isIncoming) totalCredits += amt;
        else totalDebits += amt;
        transactions.push({
          uid: `split-settlement-${st.id}`,
          id: st.id,
          kind: 'split_settlement',
          direction: isIncoming ? 'CREDIT' : 'DEBIT',
          tx_code: st.tx_code,
          date: st.settlement_date,
          month: st.month,
          amount: amt,
          title: isIncoming
            ? `Split received from ${st.person_name}`
            : `Split paid to ${st.person_name}`,
          subtitle: st.expense_description
            ? `${isIncoming ? 'Reimbursement' : 'Repayment'} • ${st.expense_description}`
            : isIncoming
            ? 'Split Reimbursement'
            : 'Friend Repayment',
          notes: st.notes || '',
          created_at: st.created_at,
        });
      }

      transactions.sort((a, b) => {
        if (a.date !== b.date) return b.date.localeCompare(a.date);
        return b.created_at.localeCompare(a.created_at);
      });

      let months: string[] = [];
      if (hasMonth && results[6]) {
        months = (results[6] as Array<{ month: string }>).map((r) => r.month).filter(Boolean);
      } else {
        const mSet = new Set<string>();
        for (const t of transactions) {
          if (t.month) mSet.add(t.month);
        }
        months = Array.from(mSet).sort().reverse();
      }

      totalCredits = roundMoney(totalCredits);
      totalDebits = roundMoney(totalDebits);

      res.json({
        bank,
        summary: {
          totalCredits,
          totalDebits,
          netChange: roundMoney(totalCredits - totalDebits),
          count: transactions.length,
        },
        months,
        transactions,
      });
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        console.error('Bank transactions fetch error:', err);
        res.status(500).json({ error: err?.message || 'Failed to fetch bank account transactions.' });
      }
    }
  });

  // Seed Cash in Hand account
  app.post('/api/banks/seed-cash', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;

      const existing = (await db
        .prepare(
          `SELECT * FROM bank_accounts WHERE user_id = ? AND (bank_name LIKE '%Cash%' OR nickname LIKE '%Cash%')`
        )
        .get(userId)) as BankAccountRow | undefined;

      if (existing) {
        res.json({ bank: existing, existed: true });
        return;
      }

      const now = new Date().toISOString();
      const today = now.slice(0, 10);
      const month = now.slice(0, 7);

      const created = await db.transaction(async () => {
        const result = await db
          .prepare(
            `INSERT INTO bank_accounts (user_id, bank_name, nickname, opening_balance, current_balance, created_at, updated_at)
             VALUES (?, 'Cash in Hand', 'Cash Wallet', 0, 0, ?, ?)`
          )
          .run(userId, now, now);

        const bankId = Number(result.lastInsertRowid);

        await db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'BANK_OPENING', 'bank_accounts', ?, ?, ?, ?, ?, NULL, 0, 'CREDIT', 'Opening balance for Cash in Hand (Cash Wallet)', ?)`
        ).run(userId, bankId, `BNK-${String(bankId).padStart(4, '0')}`, today, month, bankId, now);

        return await db.prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`).get(bankId, userId);
      });

      res.status(201).json({ bank: created, existed: false });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to create Cash Wallet.' });
    }
  });

  // Account Transfers
  app.get('/api/transfers', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const rows = await db
        .prepare(
          `
          SELECT
            t.*,
            b1.bank_name AS from_bank_name,
            b2.bank_name AS to_bank_name
          FROM account_transfers t
          JOIN bank_accounts b1 ON b1.id = t.from_bank_id
          JOIN bank_accounts b2 ON b2.id = t.to_bank_id
          WHERE t.user_id = ?
          ORDER BY t.transfer_date DESC, t.id DESC
        `
        )
        .all(userId);

      res.json({ transfers: rows });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to fetch transfers.' });
    }
  });

  app.post('/api/transfers', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;

      const fromBankId = Number(req.body.from_bank_id);
      const toBankId = Number(req.body.to_bank_id);
      const amount = parsePositiveAmount(req.body.amount, 'Transfer amount');
      const transferDate = isValidDateStr(req.body.transfer_date)
        ? req.body.transfer_date
        : new Date().toISOString().slice(0, 10);
      const month = transferDate.slice(0, 7);
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!fromBankId || !toBankId) {
        throw new HttpError(400, 'Source and destination bank accounts are required.');
      }
      if (fromBankId === toBankId) {
        throw new HttpError(400, 'Cannot transfer money to the same account.');
      }

      const fromBank = (await db
        .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
        .get(fromBankId, userId)) as BankAccountRow | undefined;
      const toBank = (await db
        .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
        .get(toBankId, userId)) as BankAccountRow | undefined;

      if (!fromBank || !toBank) {
        throw new HttpError(404, 'One or both selected bank accounts do not exist.');
      }

      if (fromBank.current_balance < amount) {
        throw new HttpError(
          400,
          `Insufficient balance in ${fromBank.bank_name}. Available: ${formatINR(fromBank.current_balance)}, Required: ${formatINR(amount)}.`
        );
      }

      const now = new Date().toISOString();

      const created = await db.transaction(async () => {
        const countRow = (await db
          .prepare(`SELECT COUNT(*) as cnt FROM account_transfers WHERE user_id = ?`)
          .get(userId)) as { cnt: number };
        const txCode = `TRF-${String(countRow.cnt + 1).padStart(4, '0')}`;

        await db.prepare(
          `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(roundMoney(fromBank.current_balance - amount), now, fromBankId, userId);

        await db.prepare(
          `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(roundMoney(toBank.current_balance + amount), now, toBankId, userId);

        const insResult = await db
          .prepare(
            `INSERT INTO account_transfers (user_id, from_bank_id, to_bank_id, amount, transfer_date, month, tx_code, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(userId, fromBankId, toBankId, amount, transferDate, month, txCode, notes, now);

        const transferId = Number(insResult.lastInsertRowid);

        await db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'TRANSFER', 'account_transfers', ?, ?, ?, ?, ?, NULL, ?, 'DEBIT', ?, ?)`
        ).run(
          userId,
          transferId,
          txCode,
          transferDate,
          month,
          fromBankId,
          amount,
          `Transfer out to ${toBank.bank_name}${toBank.nickname ? ` (${toBank.nickname})` : ''}`,
          now
        );

        await db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'TRANSFER', 'account_transfers', ?, ?, ?, ?, ?, NULL, ?, 'CREDIT', ?, ?)`
        ).run(
          userId,
          transferId,
          txCode,
          transferDate,
          month,
          toBankId,
          amount,
          `Transfer in from ${fromBank.bank_name}${fromBank.nickname ? ` (${fromBank.nickname})` : ''}`,
          now
        );

        return {
          id: transferId,
          from_bank_id: fromBankId,
          from_bank_name: fromBank.bank_name,
          to_bank_id: toBankId,
          to_bank_name: toBank.bank_name,
          amount,
          transfer_date: transferDate,
          month,
          tx_code: txCode,
          notes,
          created_at: now,
        };
      });

      res.status(201).json({ transfer: created });
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to execute transfer.' });
      }
    }
  });

  const handleReverseTransfer = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const transferId = Number(req.params.id);

      const transfer = (await db
        .prepare(`SELECT * FROM account_transfers WHERE id = ? AND user_id = ?`)
        .get(transferId, userId)) as any;

      if (!transfer) {
        throw new HttpError(404, 'Transfer record not found.');
      }

      const fromBank = (await db
        .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
        .get(transfer.from_bank_id, userId)) as BankAccountRow | undefined;
      const toBank = (await db
        .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
        .get(transfer.to_bank_id, userId)) as BankAccountRow | undefined;

      if (!fromBank || !toBank) {
        throw new HttpError(404, 'One or both bank accounts involved no longer exist.');
      }

      if (toBank.current_balance < transfer.amount) {
        throw new HttpError(
          400,
          `Cannot reverse transfer. ${toBank.bank_name} current balance (${formatINR(toBank.current_balance)}) is less than transfer amount (${formatINR(transfer.amount)}).`
        );
      }

      const now = new Date().toISOString();

      await db.transaction(async () => {
        await db.prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ?`).run(
          roundMoney(fromBank.current_balance + transfer.amount),
          now,
          fromBank.id
        );
        await db.prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ?`).run(
          roundMoney(toBank.current_balance - transfer.amount),
          now,
          toBank.id
        );

        await db.prepare(
          `DELETE FROM transaction_ledger WHERE ref_table = 'account_transfers' AND ref_id = ? AND user_id = ?`
        ).run(transferId, userId);
        await db.prepare(`DELETE FROM account_transfers WHERE id = ? AND user_id = ?`).run(transferId, userId);
      });

      res.json({ success: true });
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to reverse transfer.' });
      }
    }
  };

  app.delete('/api/transfers/:id', requireAuth, handleReverseTransfer);
  app.post('/api/transfers/:id/reverse', requireAuth, handleReverseTransfer);

  // Recurring Bills & Subscriptions
  app.get('/api/recurring-bills', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const currentMonth = new Date().toISOString().slice(0, 7);

      const rows = (await db
        .prepare(
          `
          SELECT
            r.*,
            c.name AS category_name,
            b.bank_name
          FROM recurring_bills r
          JOIN categories c ON c.id = r.category_id
          JOIN bank_accounts b ON b.id = r.bank_account_id
          WHERE r.user_id = ?
          ORDER BY r.due_day ASC, r.id ASC
        `
        )
        .all(userId)) as any[];

      const formatted = rows.map((r) => ({
        ...r,
        amount: roundMoney(r.amount),
        is_paid_this_month: r.last_paid_month === currentMonth,
      }));

      res.json({ bills: formatted });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to fetch recurring bills.' });
    }
  });

  app.post('/api/recurring-bills', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
      const amount = parsePositiveAmount(req.body.amount, 'Bill amount');
      const categoryId = Number(req.body.category_id);
      const bankAccountId = Number(req.body.bank_account_id);
      const dueDay = Math.min(31, Math.max(1, Number(req.body.due_day) || 1));
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!title) {
        throw new HttpError(400, 'Title is required for recurring bill.');
      }
      if (!categoryId || !bankAccountId) {
        throw new HttpError(400, 'Category and Bank Account are required.');
      }

      const now = new Date().toISOString();
      const result = await db
        .prepare(
          `INSERT INTO recurring_bills (user_id, title, amount, category_id, bank_account_id, due_day, notes, is_active, last_paid_month, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, '', ?)`
        )
        .run(userId, title, amount, categoryId, bankAccountId, dueDay, notes, now);

      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to create recurring bill.' });
      }
    }
  });

  app.delete('/api/recurring-bills/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const id = Number(req.params.id);
      await db.prepare(`DELETE FROM recurring_bills WHERE id = ? AND user_id = ?`).run(id, userId);
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to delete recurring bill.' });
    }
  });

  app.post('/api/recurring-bills/:id/pay', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const id = Number(req.params.id);

      const bill = (await db
        .prepare(`SELECT * FROM recurring_bills WHERE id = ? AND user_id = ?`)
        .get(id, userId)) as any;

      if (!bill) {
        throw new HttpError(404, 'Recurring bill not found.');
      }

      const now = new Date().toISOString();
      const today = now.slice(0, 10);
      const currentMonth = today.slice(0, 7);

      const bank = (await db
        .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
        .get(bill.bank_account_id, userId)) as BankAccountRow | undefined;

      if (!bank) {
        throw new HttpError(404, 'Bank account associated with this bill no longer exists.');
      }

      await db.transaction(async () => {
        const txCode = await generateTxCode(db, userId, 'EXP');

        const expResult = await db
          .prepare(
            `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, bank_account_id, description, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 'Recurring Bill', ?, ?, ?, ?, ?, ?)`
          )
          .run(
            userId,
            txCode,
            today,
            currentMonth,
            bill.category_id,
            bill.amount,
            bill.bank_account_id,
            bill.title,
            bill.notes ? `${bill.notes} (Auto-paid recurring)` : 'Auto-paid recurring bill',
            now,
            now
          );

        const expId = Number(expResult.lastInsertRowid);

        await db.prepare(
          `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(roundMoney(bank.current_balance - bill.amount), now, bank.id, userId);

        await db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'EXPENSE', 'expense_transactions', ?, ?, ?, ?, ?, ?, ?, 'DEBIT', ?, ?)`
        ).run(
          userId,
          expId,
          txCode,
          today,
          currentMonth,
          bank.id,
          bill.category_id,
          bill.amount,
          `Recurring bill: ${bill.title}`,
          now
        );

        await db.prepare(`UPDATE recurring_bills SET last_paid_month = ? WHERE id = ?`).run(currentMonth, id);
      });

      res.json({
        success: true,
        message: `Recorded expense of ${formatINR(bill.amount)} for "${bill.title}".`,
      });
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to pay recurring bill.' });
      }
    }
  });

  // Credit Cards & Bill Payments
  app.get('/api/credit-cards', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const monthParam =
        typeof req.query.month === 'string' && isValidMonthStr(req.query.month.trim())
          ? req.query.month.trim()
          : getIstTodayIso().slice(0, 7);
      const data = await getCreditCardBootstrapData(db, userId, monthParam);
      res.json(data);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to load credit cards.' });
    }
  });

  async function buildCreditCardLedgerPayload(
    db: AppDb,
    userId: number,
    cardId: number | null,
    monthParam: string
  ) {
    const hasMonth = Boolean(monthParam && monthParam !== 'all' && isValidMonthStr(monthParam));

    const expConds = ['e.user_id = ?'];
    const expArgs: any[] = [userId];
    if (cardId !== null) {
      expConds.push('e.credit_card_id = ?');
      expArgs.push(cardId);
    } else {
      expConds.push('e.credit_card_id IS NOT NULL');
    }
    if (hasMonth) {
      expConds.push('e.month = ?');
      expArgs.push(monthParam);
    }

    const payConds = ['p.user_id = ?'];
    const payArgs: any[] = [userId];
    if (cardId !== null) {
      payConds.push('p.card_id = ?');
      payArgs.push(cardId);
    }
    if (hasMonth) {
      payConds.push('p.month = ?');
      payArgs.push(monthParam);
    }

    const stmts: Array<{ sql: string; args?: any[] }> = [
      cardId !== null
        ? {
            sql: `SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`,
            args: [cardId, userId],
          }
        : {
            sql: `SELECT * FROM credit_cards WHERE user_id = ? ORDER BY id ASC`,
            args: [userId],
          },
      {
        sql: `SELECT e.id, e.tx_code, e.credit_card_id, cc.card_name, COALESCE(cc.last4, '') AS card_last4,
                     e.description, e.subcategory, e.amount, e.expense_date, e.month,
                     COALESCE(e.notes, '') AS notes, e.created_at, c.name AS category_name
              FROM expense_transactions e
              JOIN categories c ON c.id = e.category_id
              JOIN credit_cards cc ON cc.id = e.credit_card_id
              WHERE ${expConds.join(' AND ')}
              ORDER BY e.expense_date DESC, e.id DESC`,
        args: expArgs,
      },
      {
        sql: `SELECT p.id, p.tx_code, p.card_id, cc.card_name, COALESCE(cc.last4, '') AS card_last4,
                     p.from_bank_id, COALESCE(b.bank_name, 'Bank') AS from_bank_name,
                     p.amount, p.payment_date, p.month, COALESCE(p.notes, '') AS notes, p.created_at
              FROM credit_card_payments p
              JOIN credit_cards cc ON cc.id = p.card_id
              LEFT JOIN bank_accounts b ON b.id = p.from_bank_id
              WHERE ${payConds.join(' AND ')}
              ORDER BY p.payment_date DESC, p.id DESC`,
        args: payArgs,
      },
      {
        sql: `SELECT st.id, st.tx_code, st.credit_card_id, cc.card_name, COALESCE(cc.last4, '') AS card_last4,
                     st.amount, st.settlement_date, st.month, COALESCE(st.notes, '') AS notes, st.created_at,
                     s.person_name, COALESCE(e.description, '') AS expense_description
              FROM split_settlements st
              JOIN expense_splits s ON s.id = st.split_id
              JOIN expense_transactions e ON e.id = s.expense_id
              JOIN credit_cards cc ON cc.id = st.credit_card_id
              WHERE st.user_id = ? AND st.payment_method = 'CREDIT_CARD'
                ${cardId !== null ? 'AND st.credit_card_id = ?' : 'AND st.credit_card_id IS NOT NULL'}
                ${hasMonth ? 'AND st.month = ?' : ''}
              ORDER BY st.settlement_date DESC, st.id DESC`,
        args: [
          userId,
          ...(cardId !== null ? [cardId] : []),
          ...(hasMonth ? [monthParam] : []),
        ],
      },
    ];

    if (hasMonth) {
      const mExpFilter = cardId !== null ? 'credit_card_id = ?' : 'credit_card_id IS NOT NULL';
      const mPayFilter = cardId !== null ? 'AND card_id = ?' : '';
      const mStlFilter = cardId !== null ? 'AND credit_card_id = ?' : 'AND credit_card_id IS NOT NULL';
      const mArgs =
        cardId !== null
          ? [userId, cardId, userId, cardId, userId, cardId]
          : [userId, userId, userId];
      stmts.push({
        sql: `SELECT DISTINCT month FROM expense_transactions WHERE user_id = ? AND ${mExpFilter}
              UNION
              SELECT DISTINCT month FROM credit_card_payments WHERE user_id = ? ${mPayFilter}
              UNION
              SELECT DISTINCT month FROM split_settlements WHERE user_id = ? AND payment_method = 'CREDIT_CARD' ${mStlFilter}
              ORDER BY month DESC`,
        args: mArgs,
      });
    }

    const results = await db.readBatch(stmts);
    const cardRows = (results[0] || []) as CreditCardRow[];
    if (cardId !== null && cardRows.length === 0) {
      throw new HttpError(404, 'Credit card not found.');
    }
    const singleCard: CreditCardRow | null = cardId !== null ? cardRows[0] : null;
    const allCards: CreditCardRow[] = cardRows;

    const expenses = (results[1] || []) as Array<{
      id: number;
      tx_code: string;
      credit_card_id: number;
      card_name: string;
      card_last4: string;
      description: string;
      subcategory: string;
      amount: number;
      expense_date: string;
      month: string;
      notes: string;
      created_at: string;
      category_name: string;
    }>;
    const payments = (results[2] || []) as Array<{
      id: number;
      tx_code: string;
      card_id: number;
      card_name: string;
      card_last4: string;
      from_bank_id: number;
      from_bank_name: string;
      amount: number;
      payment_date: string;
      month: string;
      notes: string;
      created_at: string;
    }>;

    const cardSettlements = (results[3] || []) as Array<{
      id: number;
      tx_code: string;
      credit_card_id: number;
      card_name: string;
      card_last4: string;
      amount: number;
      settlement_date: string;
      month: string;
      notes: string;
      created_at: string;
      person_name: string;
      expense_description: string;
    }>;

    type CardLedgerEntry = {
      uid: string;
      id: number;
      kind: 'expense' | 'cc_payment' | 'split_settlement';
      direction: 'CREDIT' | 'DEBIT';
      credit_card_id: number;
      card_name: string;
      card_last4: string;
      bank_name?: string;
      tx_code: string;
      date: string;
      month: string;
      amount: number;
      title: string;
      subtitle: string;
      notes: string;
      created_at: string;
    };

    const transactions: CardLedgerEntry[] = [];
    let totalSpent = 0;
    let totalPayments = 0;

    for (const exp of expenses) {
      const amt = roundMoney(exp.amount);
      totalSpent += amt;
      transactions.push({
        uid: `expense-${exp.id}`,
        id: exp.id,
        kind: 'expense',
        direction: 'DEBIT',
        credit_card_id: Number(exp.credit_card_id),
        card_name: exp.card_name,
        card_last4: exp.card_last4 || '',
        tx_code: exp.tx_code,
        date: exp.expense_date,
        month: exp.month,
        amount: amt,
        title: exp.description || exp.category_name,
        subtitle: exp.subcategory ? `${exp.category_name} • ${exp.subcategory}` : exp.category_name,
        notes: exp.notes || '',
        created_at: exp.created_at,
      });
    }

    for (const pay of payments) {
      const amt = roundMoney(pay.amount);
      totalPayments += amt;
      transactions.push({
        uid: `cc-payment-${pay.id}`,
        id: pay.id,
        kind: 'cc_payment',
        direction: 'CREDIT',
        credit_card_id: Number(pay.card_id),
        card_name: pay.card_name,
        card_last4: pay.card_last4 || '',
        bank_name: pay.from_bank_name || 'Bank',
        tx_code: pay.tx_code,
        date: pay.payment_date,
        month: pay.month,
        amount: amt,
        title: `Bill paid via ${pay.from_bank_name || 'Bank'}`,
        subtitle: 'Credit Card Bill Payment',
        notes: pay.notes || '',
        created_at: pay.created_at,
      });
    }

    for (const st of cardSettlements) {
      const amt = roundMoney(st.amount);
      totalSpent += amt;
      transactions.push({
        uid: `split-settlement-${st.id}`,
        id: st.id,
        kind: 'split_settlement',
        direction: 'DEBIT',
        credit_card_id: Number(st.credit_card_id),
        card_name: st.card_name,
        card_last4: st.card_last4 || '',
        tx_code: st.tx_code,
        date: st.settlement_date,
        month: st.month,
        amount: amt,
        title: `Paid ${st.person_name}`,
        subtitle: st.expense_description
          ? `Friend Repayment • ${st.expense_description}`
          : 'Friend Repayment',
        notes: st.notes || '',
        created_at: st.created_at,
      });
    }

    transactions.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.created_at.localeCompare(a.created_at);
    });

    let months: string[] = [];
    if (hasMonth && results[4]) {
      months = (results[4] as Array<{ month: string }>).map((r) => r.month).filter(Boolean);
    } else {
      const mSet = new Set<string>();
      for (const t of transactions) {
        if (t.month) mSet.add(t.month);
      }
      months = Array.from(mSet).sort().reverse();
    }

    totalSpent = roundMoney(totalSpent);
    totalPayments = roundMoney(totalPayments);
    const totalLimit = roundMoney(allCards.reduce((sum, c) => sum + Number(c.credit_limit || 0), 0));
    const totalOutstanding = roundMoney(
      allCards.reduce((sum, c) => sum + Number(c.current_outstanding || 0), 0)
    );

    return {
      card: singleCard,
      cardsCount: allCards.length,
      summary: {
        totalLimit,
        totalOutstanding,
        totalSpent,
        totalPayments,
        netChange: roundMoney(totalPayments - totalSpent),
        count: transactions.length,
      },
      months,
      transactions,
    };
  }

  app.get('/api/credit-cards/transactions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : 'all';
      const payload = await buildCreditCardLedgerPayload(db, userId, null, monthParam);
      res.json(payload);
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        console.error('All credit cards transactions fetch error:', err);
        res.status(500).json({ error: err?.message || 'Failed to fetch credit card transactions.' });
      }
    }
  });

  app.get('/api/credit-cards/:id/transactions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const cardId = Number(req.params.id);
      if (!Number.isInteger(cardId) || cardId <= 0) {
        throw new HttpError(400, 'Invalid credit card ID.');
      }
      const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : 'all';
      const payload = await buildCreditCardLedgerPayload(db, userId, cardId, monthParam);
      res.json(payload);
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        console.error('Credit card transactions fetch error:', err);
        res.status(500).json({ error: err?.message || 'Failed to fetch credit card transactions.' });
      }
    }
  });

  app.put('/api/credit-cards/overall-budget', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const budget = parseNonNegativeAmount(req.body.monthly_budget, 'Overall credit card monthly budget');
      const now = new Date().toISOString();
      await db
        .prepare(
          `INSERT OR REPLACE INTO app_settings (user_id, key, value, updated_at) VALUES (?, 'cc_overall_monthly_budget', ?, ?)`
        )
        .run(userId, String(budget), now);
      res.json({ success: true, overallMonthlyBudget: budget });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update overall credit card budget.' });
      }
    }
  });

  app.post('/api/credit-cards', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const cardName = typeof req.body.card_name === 'string' ? req.body.card_name.trim() : '';
      const last4 =
        typeof req.body.last4 === 'string' ? req.body.last4.replace(/\D/g, '').slice(-4) : '';
      const network = typeof req.body.network === 'string' && req.body.network.trim() ? req.body.network.trim() : 'Visa';
      const creditLimit = parsePositiveAmount(req.body.credit_limit, 'Credit limit');
      const openingOutstanding = parseNonNegativeAmount(
        req.body.opening_outstanding ?? 0,
        'Opening outstanding'
      );
      const billingDay = Math.floor(Number(req.body.billing_day ?? 15));
      const dueDay = Math.floor(Number(req.body.due_day ?? 5));
      const monthlySoftCap = parseNonNegativeAmount(req.body.monthly_soft_cap ?? 0, 'Card monthly cap');
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!cardName) {
        throw new HttpError(400, 'Card name is required.');
      }
      if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31) {
        throw new HttpError(400, 'Billing cycle day must be between 1 and 31.');
      }
      if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
        throw new HttpError(400, 'Due day must be between 1 and 31.');
      }
      if (openingOutstanding > creditLimit) {
        throw new HttpError(400, 'Opening outstanding cannot exceed credit limit.');
      }

      const now = new Date().toISOString();
      const result = await db
        .prepare(
          `INSERT INTO credit_cards (user_id, card_name, last4, network, credit_limit, opening_outstanding, current_outstanding, billing_day, due_day, monthly_soft_cap, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          cardName,
          last4,
          network,
          creditLimit,
          openingOutstanding,
          openingOutstanding,
          billingDay,
          dueDay,
          monthlySoftCap,
          notes,
          now,
          now
        );

      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to create credit card.' });
      }
    }
  });

  app.put('/api/credit-cards/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const cardId = Number(req.params.id);
      if (!Number.isInteger(cardId) || cardId <= 0) {
        throw new HttpError(400, 'Invalid credit card ID.');
      }

      const cardName = typeof req.body.card_name === 'string' ? req.body.card_name.trim() : '';
      const last4 =
        typeof req.body.last4 === 'string' ? req.body.last4.replace(/\D/g, '').slice(-4) : '';
      const network = typeof req.body.network === 'string' && req.body.network.trim() ? req.body.network.trim() : 'Visa';
      const creditLimit = parsePositiveAmount(req.body.credit_limit, 'Credit limit');
      const newOpening = parseNonNegativeAmount(
        req.body.opening_outstanding ?? 0,
        'Opening outstanding'
      );
      const billingDay = Math.floor(Number(req.body.billing_day ?? 15));
      const dueDay = Math.floor(Number(req.body.due_day ?? 5));
      const monthlySoftCap = parseNonNegativeAmount(req.body.monthly_soft_cap ?? 0, 'Card monthly cap');
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!cardName) {
        throw new HttpError(400, 'Card name is required.');
      }
      if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 31) {
        throw new HttpError(400, 'Billing cycle day must be between 1 and 31.');
      }
      if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) {
        throw new HttpError(400, 'Due day must be between 1 and 31.');
      }

      await db.transaction(async () => {
        const existing = (await db
          .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
          .get(cardId, userId)) as CreditCardRow | undefined;
        if (!existing) {
          throw new HttpError(404, 'Credit card not found.');
        }

        const delta = roundMoney(newOpening - Number(existing.opening_outstanding || 0));
        const nextOutstanding = roundMoney(Number(existing.current_outstanding || 0) + delta);
        if (nextOutstanding < 0) {
          throw new HttpError(400, 'Opening outstanding adjustment would cause negative outstanding balance.');
        }
        if (nextOutstanding > creditLimit) {
          throw new HttpError(400, 'Credit limit cannot be lower than current outstanding balance.');
        }

        const now = new Date().toISOString();
        await db
          .prepare(
            `UPDATE credit_cards
             SET card_name = ?, last4 = ?, network = ?, credit_limit = ?, opening_outstanding = ?, current_outstanding = ?,
                 billing_day = ?, due_day = ?, monthly_soft_cap = ?, notes = ?, updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
          .run(
            cardName,
            last4,
            network,
            creditLimit,
            newOpening,
            nextOutstanding,
            billingDay,
            dueDay,
            monthlySoftCap,
            notes,
            now,
            cardId,
            userId
          );
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update credit card.' });
      }
    }
  });

  app.delete('/api/credit-cards/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const cardId = Number(req.params.id);
      if (!Number.isInteger(cardId) || cardId <= 0) {
        throw new HttpError(400, 'Invalid credit card ID.');
      }

      await db.transaction(async () => {
        const existing = (await db
          .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
          .get(cardId, userId)) as CreditCardRow | undefined;
        if (!existing) {
          throw new HttpError(404, 'Credit card not found.');
        }

        const expCount = (
          (await db
            .prepare(`SELECT COUNT(*) as cnt FROM expense_transactions WHERE credit_card_id = ? AND user_id = ?`)
            .get(cardId, userId)) as { cnt: number }
        ).cnt;
        const payCount = (
          (await db
            .prepare(`SELECT COUNT(*) as cnt FROM credit_card_payments WHERE card_id = ? AND user_id = ?`)
            .get(cardId, userId)) as { cnt: number }
        ).cnt;

        if (expCount > 0 || payCount > 0) {
          throw new HttpError(
            400,
            'Cannot delete a credit card with existing expenses or bill payments. Edit or remove them first.'
          );
        }

        await db.prepare(`DELETE FROM credit_cards WHERE id = ? AND user_id = ?`).run(cardId, userId);
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to delete credit card.' });
      }
    }
  });

  app.post('/api/credit-cards/:id/pay', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const cardId = Number(req.params.id);
      const fromBankId = Number(req.body.from_bank_id);
      const amount = parsePositiveAmount(req.body.amount, 'Bill payment amount');
      const paymentDate = isValidDateStr(req.body.payment_date)
        ? req.body.payment_date
        : getIstTodayIso();
      const month = paymentDate.slice(0, 7);
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!Number.isInteger(cardId) || cardId <= 0) {
        throw new HttpError(400, 'Invalid credit card ID.');
      }
      if (!Number.isInteger(fromBankId) || fromBankId <= 0) {
        throw new HttpError(400, 'Please select a bank account to pay from.');
      }

      const created = await db.transaction(async () => {
        const card = (await db
          .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
          .get(cardId, userId)) as CreditCardRow | undefined;
        if (!card) {
          throw new HttpError(404, 'Credit card not found.');
        }

        const bank = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(fromBankId, userId)) as BankAccountRow | undefined;
        if (!bank) {
          throw new HttpError(404, 'Selected bank account not found.');
        }

        if (bank.current_balance < amount) {
          throw new HttpError(
            400,
            `Insufficient bank balance in ${bank.bank_name}. Available: ${formatINR(bank.current_balance)}, Required: ${formatINR(amount)}.`
          );
        }

        if (amount > roundMoney(card.current_outstanding)) {
          throw new HttpError(
            400,
            `Payment (${formatINR(amount)}) exceeds card outstanding balance (${formatINR(card.current_outstanding)}).`
          );
        }

        const now = new Date().toISOString();
        const txCode = await generateTxCode(db, userId, 'CCP');
        const nextBankBal = roundMoney(bank.current_balance - amount);
        const nextCardOut = Math.max(0, roundMoney(card.current_outstanding - amount));

        await db
          .prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(nextBankBal, now, fromBankId, userId);

        await db
          .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(nextCardOut, now, cardId, userId);

        const ins = await db
          .prepare(
            `INSERT INTO credit_card_payments (user_id, card_id, from_bank_id, amount, payment_date, month, tx_code, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(userId, cardId, fromBankId, amount, paymentDate, month, txCode, notes, now);

        const paymentId = Number(ins.lastInsertRowid);

        await db
          .prepare(
            `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
             VALUES (?, 'CC_PAYMENT', 'credit_card_payments', ?, ?, ?, ?, ?, NULL, ?, 'DEBIT', ?, ?)`
          )
          .run(
            userId,
            paymentId,
            txCode,
            paymentDate,
            month,
            fromBankId,
            amount,
            `Card Bill Paid: ${card.card_name} from ${bank.bank_name}`,
            now
          );

        return { id: paymentId, tx_code: txCode };
      });

      res.status(201).json({ payment: created });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to record credit card payment.' });
      }
    }
  });

  const handleReverseCcPayment = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const paymentId = Number(req.params.id);
      if (!Number.isInteger(paymentId) || paymentId <= 0) {
        throw new HttpError(400, 'Invalid payment ID.');
      }

      await db.transaction(async () => {
        const pay = (await db
          .prepare(`SELECT * FROM credit_card_payments WHERE id = ? AND user_id = ?`)
          .get(paymentId, userId)) as
          | { id: number; card_id: number; from_bank_id: number; amount: number; tx_code: string }
          | undefined;
        if (!pay) {
          throw new HttpError(404, 'Credit card payment record not found.');
        }

        const bank = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(pay.from_bank_id, userId)) as BankAccountRow | undefined;
        const card = (await db
          .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
          .get(pay.card_id, userId)) as CreditCardRow | undefined;

        const now = new Date().toISOString();
        if (bank) {
          await db
            .prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
            .run(roundMoney(bank.current_balance + pay.amount), now, pay.from_bank_id, userId);
        }
        if (card) {
          await db
            .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
            .run(roundMoney(card.current_outstanding + pay.amount), now, pay.card_id, userId);
        }

        await db
          .prepare(`DELETE FROM transaction_ledger WHERE ref_table = 'credit_card_payments' AND ref_id = ? AND user_id = ?`)
          .run(paymentId, userId);
        await db
          .prepare(`DELETE FROM credit_card_payments WHERE id = ? AND user_id = ?`)
          .run(paymentId, userId);
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to reverse credit card payment.' });
      }
    }
  };
  app.delete('/api/credit-cards/payments/:id', requireAuth, handleReverseCcPayment);
  app.post('/api/credit-cards/payments/:id/reverse', requireAuth, handleReverseCcPayment);

  // Categories
  app.get('/api/categories', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    res.json({ categories: await getCategorySummaries(db, req.user!.id) });
  });

  app.get('/api/categories/:id/history', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const userId = req.user!.id;
    const categoryId = Number(req.params.id);
    if (!Number.isInteger(categoryId) || categoryId <= 0) {
      res.status(400).json({ error: 'Invalid category ID.' });
      return;
    }

    const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const hasMonth = isValidMonthStr(monthParam);

    const summary = await getCategoryBalance(db, userId, categoryId);
    if (!summary) {
      res.status(404).json({ error: 'Category not found.' });
      return;
    }

    const allocations = await db
      .prepare(
        `
        SELECT ia.id, ia.amount, i.id AS income_id, i.tx_code, i.income_date, i.month, i.source, b.bank_name
        FROM income_allocations ia
        JOIN income_transactions i ON i.id = ia.income_id
        JOIN bank_accounts b ON b.id = i.bank_account_id
        WHERE ia.category_id = ? AND i.user_id = ?
        ORDER BY i.income_date DESC, i.id DESC
      `
      )
      .all(categoryId, userId);

    const expenses = await db
      .prepare(
        `
        SELECT e.*,
               COALESCE(e.personal_amount, e.amount) AS amount,
               e.amount AS total_paid,
               COALESCE(b.bank_name, '') AS bank_name,
               COALESCE(cc.card_name, '') AS card_name,
               COALESCE(cc.last4, '') AS card_last4
        FROM expense_transactions e
        LEFT JOIN bank_accounts b ON b.id = e.bank_account_id
        LEFT JOIN credit_cards cc ON cc.id = e.credit_card_id
        WHERE e.category_id = ? AND e.user_id = ? ${hasMonth ? 'AND e.month = ?' : ''}
        ORDER BY e.expense_date DESC, e.id DESC
      `
      )
      .all(...(hasMonth ? [categoryId, userId, monthParam] : [categoryId, userId]));

    res.json({ category: summary, allocations, expenses });
  });

  app.post('/api/categories', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';
      if (!name) {
        throw new HttpError(400, 'Category name is required.');
      }

      const duplicate = await db
        .prepare(`SELECT id FROM categories WHERE user_id = ? AND LOWER(name) = LOWER(?)`)
        .get(userId, name);
      if (duplicate) {
        throw new HttpError(409, `Category "${name}" already exists.`);
      }

      const now = new Date().toISOString();
      const result = await db
        .prepare(
          `INSERT INTO categories (user_id, name, is_default, notes, created_at) VALUES (?, ?, 0, ?, ?)`
        )
        .run(userId, name, notes, now);

      const created = await getCategoryBalance(db, userId, Number(result.lastInsertRowid));
      res.status(201).json({ category: created });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to create category.' });
      }
    }
  });

  app.put('/api/categories/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const categoryId = Number(req.params.id);
      if (!Number.isInteger(categoryId) || categoryId <= 0) {
        throw new HttpError(400, 'Invalid category ID.');
      }
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';
      if (!name) {
        throw new HttpError(400, 'Category name is required.');
      }

      const existing = (await db
        .prepare(`SELECT * FROM categories WHERE id = ? AND user_id = ?`)
        .get(categoryId, userId)) as
        | { id: number; user_id: number; name: string; is_default: number; notes: string; created_at: string }
        | undefined;
      if (!existing) {
        throw new HttpError(404, 'Category not found.');
      }

      const duplicate = await db
        .prepare(`SELECT id FROM categories WHERE user_id = ? AND LOWER(name) = LOWER(?) AND id != ?`)
        .get(userId, name, categoryId);
      if (duplicate) {
        throw new HttpError(409, `Another category named "${name}" already exists.`);
      }

      const now = new Date().toISOString();
      await db.transaction(async () => {
        await db.prepare(`UPDATE categories SET name = ?, notes = ? WHERE id = ? AND user_id = ?`).run(
          name,
          notes,
          categoryId,
          userId
        );
        const updated = await db
          .prepare(`SELECT * FROM categories WHERE id = ? AND user_id = ?`)
          .get(categoryId, userId);
        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'CATEGORY', ?, ?, 'EDIT', ?, ?, ?)`
        ).run(
          userId,
          categoryId,
          `CAT-${String(categoryId).padStart(3, '0')}`,
          JSON.stringify(existing),
          JSON.stringify(updated),
          now
        );
      });

      res.json({ category: await getCategoryBalance(db, userId, categoryId) });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update category.' });
      }
    }
  });

  // Set Monthly Target Budget for a category
  app.put('/api/categories/:id/budget', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const categoryId = Number(req.params.id);
      if (!Number.isInteger(categoryId) || categoryId <= 0) {
        throw new HttpError(400, 'Invalid category ID.');
      }
      const budget = parseNonNegativeAmount(req.body.monthly_budget, 'Monthly budget');
      const cat = await db
        .prepare(`SELECT * FROM categories WHERE id = ? AND user_id = ?`)
        .get(categoryId, userId);
      if (!cat) {
        throw new HttpError(404, 'Category not found.');
      }
      await db.prepare(`UPDATE categories SET monthly_budget = ? WHERE id = ? AND user_id = ?`).run(
        budget,
        categoryId,
        userId
      );
      res.json({ success: true, categoryId, monthly_budget: budget });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update monthly budget.' });
      }
    }
  });

  app.delete('/api/categories/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const categoryId = Number(req.params.id);
      if (!Number.isInteger(categoryId) || categoryId <= 0) {
        throw new HttpError(400, 'Invalid category ID.');
      }

      await db.transaction(async () => {
        const existing = await db
          .prepare(`SELECT * FROM categories WHERE id = ? AND user_id = ?`)
          .get(categoryId, userId);
        if (!existing) {
          throw new HttpError(404, 'Category not found.');
        }

        const allocCount = (
          (await db
            .prepare(
              `SELECT COUNT(*) as cnt FROM income_allocations ia JOIN income_transactions i ON i.id = ia.income_id WHERE ia.category_id = ? AND i.user_id = ?`
            )
            .get(categoryId, userId)) as { cnt: number }
        ).cnt;
        const expCount = (
          (await db
            .prepare(
              `SELECT COUNT(*) as cnt FROM expense_transactions WHERE category_id = ? AND user_id = ?`
            )
            .get(categoryId, userId)) as { cnt: number }
        ).cnt;

        if (allocCount > 0 || expCount > 0) {
          throw new HttpError(
            400,
            'Cannot delete a category that has historical income allocations or expenses.'
          );
        }

        const now = new Date().toISOString();
        await db.prepare(`DELETE FROM categories WHERE id = ? AND user_id = ?`).run(categoryId, userId);
        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'CATEGORY', ?, ?, 'DELETE', ?, NULL, ?)`
        ).run(
          userId,
          categoryId,
          `CAT-${String(categoryId).padStart(3, '0')}`,
          JSON.stringify(existing),
          now
        );
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to delete category.' });
      }
    }
  });

  // Income Categories Endpoints
  app.get('/api/income-categories', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      await seedDefaultIncomeCategoriesForUser(db, userId);
      const rows = await db
        .prepare(`SELECT * FROM income_categories WHERE user_id = ? ORDER BY id ASC`)
        .all(userId);
      res.json({ incomeCategories: rows });
    } catch (err) {
      res.status(500).json({ error: 'Failed to fetch income categories.' });
    }
  });

  app.post('/api/income-categories', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';
      if (!name) {
        throw new HttpError(400, 'Income category name is required.');
      }

      const duplicate = await db
        .prepare(`SELECT id FROM income_categories WHERE user_id = ? AND LOWER(name) = LOWER(?)`)
        .get(userId, name);
      if (duplicate) {
        throw new HttpError(409, `Income category "${name}" already exists.`);
      }

      const now = new Date().toISOString();
      const result = await db
        .prepare(
          `INSERT INTO income_categories (user_id, name, is_default, notes, created_at) VALUES (?, ?, 0, ?, ?)`
        )
        .run(userId, name, notes, now);

      const created = await db
        .prepare(`SELECT * FROM income_categories WHERE id = ? AND user_id = ?`)
        .get(Number(result.lastInsertRowid), userId);
      res.status(201).json({ incomeCategory: created });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to create income category.' });
      }
    }
  });

  app.delete('/api/income-categories/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new HttpError(400, 'Invalid income category ID.');
      }

      const existing = (await db
        .prepare(`SELECT * FROM income_categories WHERE id = ? AND user_id = ?`)
        .get(id, userId)) as { id: number; name: string; is_default: number } | undefined;
      if (!existing) {
        throw new HttpError(404, 'Income category not found.');
      }

      await db.prepare(`DELETE FROM income_categories WHERE id = ? AND user_id = ?`).run(id, userId);
      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to delete income category.' });
      }
    }
  });

  app.put('/api/income-categories/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new HttpError(400, 'Invalid income category ID.');
      }
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';
      if (!name) {
        throw new HttpError(400, 'Income category name is required.');
      }
      const existing = (await db
        .prepare(`SELECT * FROM income_categories WHERE id = ? AND user_id = ?`)
        .get(id, userId)) as { id: number; name: string } | undefined;
      if (!existing) {
        throw new HttpError(404, 'Income category not found.');
      }
      const duplicate = (await db
        .prepare(`SELECT id FROM income_categories WHERE user_id = ? AND LOWER(name) = LOWER(?) AND id != ?`)
        .get(userId, name, id)) as { id: number } | undefined;
      if (duplicate) {
        throw new HttpError(409, `Income category "${name}" already exists.`);
      }
      await db
        .prepare(`UPDATE income_categories SET name = ?, notes = ? WHERE id = ? AND user_id = ?`)
        .run(name, notes, id, userId);
      const updated = await db
        .prepare(`SELECT * FROM income_categories WHERE id = ? AND user_id = ?`)
        .get(id, userId);
      res.json({ incomeCategory: updated });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update income category.' });
      }
    }
  });

  // Add Money (Income + Allocations)
  const handleCreateIncome = async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const incomeDate = req.body.income_date;
      const month = req.body.month;
      const source = typeof req.body.source === 'string' ? req.body.source.trim() : '';
      const bankAccountId = Number(req.body.bank_account_id);
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!isValidDateStr(incomeDate)) {
        throw new HttpError(400, 'Income date must be in YYYY-MM-DD format.');
      }
      if (!isValidMonthStr(month)) {
        throw new HttpError(400, 'Month must be in YYYY-MM format.');
      }
      if (!source) {
        throw new HttpError(400, 'Income source is required.');
      }
      if (!Number.isInteger(bankAccountId) || bankAccountId <= 0) {
        throw new HttpError(400, 'Please select a valid receiving bank account.');
      }
      const totalAmount = parsePositiveAmount(req.body.total_amount, 'Total income amount');

      const rawAllocs = Array.isArray(req.body.allocations) ? req.body.allocations : [];
      const allocByCategory = new Map<number, number>();
      for (const item of rawAllocs) {
        const catId = Number(item?.category_id);
        const amt = parseNonNegativeAmount(item?.amount ?? 0, 'Category allocation');
        if (amt === 0) continue;
        if (!Number.isInteger(catId) || catId <= 0) {
          throw new HttpError(400, 'Invalid category selected in allocations.');
        }
        allocByCategory.set(catId, roundMoney((allocByCategory.get(catId) ?? 0) + amt));
      }

      let allocatedTotal = 0;
      for (const amt of allocByCategory.values()) {
        allocatedTotal = roundMoney(allocatedTotal + amt);
      }

      if (allocatedTotal > totalAmount) {
        throw new HttpError(
          400,
          `Total allocations (${formatINR(allocatedTotal)}) cannot exceed income amount (${formatINR(totalAmount)}).`
        );
      }

      const unallocatedAmount = roundMoney(totalAmount - allocatedTotal);

      const created = await db.transaction(async () => {
        const bank = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(bankAccountId, userId)) as BankAccountRow | undefined;
        if (!bank) {
          throw new HttpError(404, 'Selected bank account does not exist.');
        }

        for (const catId of allocByCategory.keys()) {
          const cat = await db
            .prepare(`SELECT id FROM categories WHERE id = ? AND user_id = ?`)
            .get(catId, userId);
          if (!cat) {
            throw new HttpError(404, 'One or more allocated categories do not exist.');
          }
        }

        const now = new Date().toISOString();
        const txCode = await generateTxCode(db, userId, 'INC');

        const incRes = await db
          .prepare(
            `INSERT INTO income_transactions (user_id, tx_code, income_date, month, source, total_amount, unallocated_amount, bank_account_id, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            userId,
            txCode,
            incomeDate,
            month,
            source,
            totalAmount,
            unallocatedAmount,
            bankAccountId,
            notes,
            now,
            now
          );

        const incomeId = Number(incRes.lastInsertRowid);

        const insertAlloc = db.prepare(
          `INSERT INTO income_allocations (income_id, category_id, amount, created_at) VALUES (?, ?, ?, ?)`
        );
        const insertLedger = db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );

        await insertLedger.run(
          userId,
          'INCOME',
          'income_transactions',
          incomeId,
          txCode,
          incomeDate,
          month,
          bankAccountId,
          null,
          totalAmount,
          'CREDIT',
          `${source} received in ${bank.bank_name}`,
          now
        );

        for (const [catId, amt] of allocByCategory.entries()) {
          await insertAlloc.run(incomeId, catId, amt, now);
          const catRow = (await db
            .prepare(`SELECT name FROM categories WHERE id = ? AND user_id = ?`)
            .get(catId, userId)) as {
            name: string;
          };
          await insertLedger.run(
            userId,
            'ALLOCATION',
            'income_transactions',
            incomeId,
            txCode,
            incomeDate,
            month,
            bankAccountId,
            catId,
            amt,
            'INFO',
            `Allocated ${formatINR(amt)} to ${catRow.name} from ${txCode}`,
            now
          );
        }

        const nextBankBalance = roundMoney(bank.current_balance + totalAmount);
        await db.prepare(
          `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(nextBankBalance, now, bankAccountId, userId);

        return { id: incomeId, tx_code: txCode };
      });

      res.status(201).json({ income: created });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to save income transaction.' });
      }
    }
  };

  app.post('/api/income', requireAuth, handleCreateIncome);
  app.post('/api/incomes', requireAuth, handleCreateIncome);

  app.put('/api/income/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const incomeId = Number(req.params.id);
      if (!Number.isInteger(incomeId) || incomeId <= 0) {
        throw new HttpError(400, 'Invalid income ID.');
      }

      const incomeDate = req.body.income_date;
      const month = req.body.month;
      const source = typeof req.body.source === 'string' ? req.body.source.trim() : '';
      const bankAccountId = Number(req.body.bank_account_id);
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!isValidDateStr(incomeDate)) {
        throw new HttpError(400, 'Income date must be in YYYY-MM-DD format.');
      }
      if (!isValidMonthStr(month)) {
        throw new HttpError(400, 'Month must be in YYYY-MM format.');
      }
      if (!source) {
        throw new HttpError(400, 'Income source is required.');
      }
      if (!Number.isInteger(bankAccountId) || bankAccountId <= 0) {
        throw new HttpError(400, 'Please select a valid receiving bank account.');
      }
      const newTotalAmount = parsePositiveAmount(req.body.total_amount, 'Total income amount');

      const oldIncome = (await db
        .prepare(`SELECT * FROM income_transactions WHERE id = ? AND user_id = ?`)
        .get(incomeId, userId)) as IncomeRow | undefined;
      if (!oldIncome) {
        throw new HttpError(404, 'Income transaction not found.');
      }

      const oldAllocs = (await db
        .prepare(`SELECT category_id, amount FROM income_allocations WHERE income_id = ?`)
        .all(incomeId)) as Array<{ category_id: number; amount: number }>;

      // If allocations is not provided in req.body, keep existing allocations
      const rawAllocs = req.body.allocations !== undefined
        ? (Array.isArray(req.body.allocations) ? req.body.allocations : [])
        : oldAllocs;

      const newAllocMap = new Map<number, number>();
      for (const item of rawAllocs) {
        const catId = Number(item?.category_id);
        const amt = parseNonNegativeAmount(item?.amount ?? 0, 'Category allocation');
        if (amt === 0) continue;
        if (!Number.isInteger(catId) || catId <= 0) {
          throw new HttpError(400, 'Invalid category selected in allocations.');
        }
        newAllocMap.set(catId, roundMoney((newAllocMap.get(catId) ?? 0) + amt));
      }

      let newAllocatedTotal = 0;
      for (const amt of newAllocMap.values()) {
        newAllocatedTotal = roundMoney(newAllocatedTotal + amt);
      }

      if (newAllocatedTotal > newTotalAmount) {
        throw new HttpError(
          400,
          `Total allocations (${formatINR(newAllocatedTotal)}) cannot exceed income amount (${formatINR(newTotalAmount)}).`
        );
      }

      const newUnallocated = roundMoney(newTotalAmount - newAllocatedTotal);

      await db.transaction(async () => {

        const oldBank = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(oldIncome.bank_account_id, userId)) as BankAccountRow;
        const newBank = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(bankAccountId, userId)) as BankAccountRow | undefined;
        if (!newBank) {
          throw new HttpError(404, 'Selected receiving bank account not found.');
        }

        if (oldIncome.bank_account_id === bankAccountId) {
          const resultingBal = roundMoney(
            oldBank.current_balance - oldIncome.total_amount + newTotalAmount
          );
          if (resultingBal < 0) {
            throw new HttpError(
              400,
              `Cannot reduce income below funds already spent from ${oldBank.bank_name}.`
            );
          }
        } else {
          const oldBankAfterReversal = roundMoney(oldBank.current_balance - oldIncome.total_amount);
          if (oldBankAfterReversal < 0) {
            throw new HttpError(
              400,
              `Cannot move income away from ${oldBank.bank_name} because ${formatINR(oldIncome.total_amount)} reversal would leave negative balance.`
            );
          }
        }

        const oldAllocMap = new Map<number, number>();
        for (const a of oldAllocs) {
          oldAllocMap.set(a.category_id, roundMoney((oldAllocMap.get(a.category_id) ?? 0) + a.amount));
        }

        const affectedCategoryIds = new Set<number>([
          ...oldAllocMap.keys(),
          ...newAllocMap.keys(),
        ]);

        for (const catId of affectedCategoryIds) {
          const catBal = await getCategoryBalance(db, userId, catId);
          if (!catBal) {
            throw new HttpError(404, 'One or more categories no longer exist.');
          }
          const oldAmt = oldAllocMap.get(catId) ?? 0;
          const newAmt = newAllocMap.get(catId) ?? 0;
          const newAllocatedForCat = roundMoney(catBal.allocated - oldAmt + newAmt);
          if (newAllocatedForCat < catBal.spent) {
            throw new HttpError(
              400,
              `Cannot reduce "${catBal.name}" allocation to ${formatINR(newAllocatedForCat)} because ${formatINR(catBal.spent)} has already been spent.`
            );
          }
        }

        const now = new Date().toISOString();

        if (oldIncome.bank_account_id === bankAccountId) {
          const nextBal = roundMoney(
            oldBank.current_balance - oldIncome.total_amount + newTotalAmount
          );
          await db.prepare(
            `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
          ).run(nextBal, now, bankAccountId, userId);
        } else {
          await db.prepare(
            `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
          ).run(
            roundMoney(oldBank.current_balance - oldIncome.total_amount),
            now,
            oldIncome.bank_account_id,
            userId
          );
          await db.prepare(
            `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
          ).run(roundMoney(newBank.current_balance + newTotalAmount), now, bankAccountId, userId);
        }

        await db.prepare(`DELETE FROM income_allocations WHERE income_id = ?`).run(incomeId);
        await db.prepare(
          `UPDATE income_transactions
           SET income_date = ?, month = ?, source = ?, total_amount = ?, unallocated_amount = ?, bank_account_id = ?, notes = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(
          incomeDate,
          month,
          source,
          newTotalAmount,
          newUnallocated,
          bankAccountId,
          notes,
          now,
          incomeId,
          userId
        );

        const insertAlloc = db.prepare(
          `INSERT INTO income_allocations (income_id, category_id, amount, created_at) VALUES (?, ?, ?, ?)`
        );
        for (const [catId, amt] of newAllocMap.entries()) {
          await insertAlloc.run(incomeId, catId, amt, now);
        }

        await db.prepare(
          `DELETE FROM transaction_ledger WHERE ref_table = 'income_transactions' AND ref_id = ? AND user_id = ?`
        ).run(incomeId, userId);
        const insertLedger = db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        await insertLedger.run(
          userId,
          'INCOME',
          'income_transactions',
          incomeId,
          oldIncome.tx_code,
          incomeDate,
          month,
          bankAccountId,
          null,
          newTotalAmount,
          'CREDIT',
          `${source} received in ${newBank.bank_name}`,
          now
        );
        for (const [catId, amt] of newAllocMap.entries()) {
          const catRow = (await db
            .prepare(`SELECT name FROM categories WHERE id = ? AND user_id = ?`)
            .get(catId, userId)) as {
            name: string;
          };
          await insertLedger.run(
            userId,
            'ALLOCATION',
            'income_transactions',
            incomeId,
            oldIncome.tx_code,
            incomeDate,
            month,
            bankAccountId,
            catId,
            amt,
            'INFO',
            `Allocated ${formatINR(amt)} to ${catRow.name} from ${oldIncome.tx_code}`,
            now
          );
        }

        const updatedIncome = await db
          .prepare(`SELECT * FROM income_transactions WHERE id = ? AND user_id = ?`)
          .get(incomeId, userId);
        const updatedAllocs = await db
          .prepare(`SELECT category_id, amount FROM income_allocations WHERE income_id = ?`)
          .all(incomeId);

        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'INCOME', ?, ?, 'EDIT', ?, ?, ?)`
        ).run(
          userId,
          incomeId,
          oldIncome.tx_code,
          JSON.stringify({ ...oldIncome, allocations: oldAllocs }),
          JSON.stringify({ ...(updatedIncome as object), allocations: updatedAllocs }),
          now
        );
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update income transaction.' });
      }
    }
  });

  app.delete('/api/income/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const incomeId = Number(req.params.id);
      if (!Number.isInteger(incomeId) || incomeId <= 0) {
        throw new HttpError(400, 'Invalid income ID.');
      }

      await db.transaction(async () => {
        const oldIncome = (await db
          .prepare(`SELECT * FROM income_transactions WHERE id = ? AND user_id = ?`)
          .get(incomeId, userId)) as IncomeRow | undefined;
        if (!oldIncome) {
          throw new HttpError(404, 'Income transaction not found.');
        }

        const oldAllocs = (await db
          .prepare(`SELECT category_id, amount FROM income_allocations WHERE income_id = ?`)
          .all(incomeId)) as Array<{ category_id: number; amount: number }>;

        const bank = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(oldIncome.bank_account_id, userId)) as BankAccountRow;

        const nextBankBal = roundMoney(bank.current_balance - oldIncome.total_amount);
        if (nextBankBal < 0) {
          throw new HttpError(
            400,
            `Cannot delete ${oldIncome.tx_code} because ${bank.bank_name} balance would become negative (${formatINR(nextBankBal)}). Delete or edit dependent expenses first.`
          );
        }

        for (const alloc of oldAllocs) {
          const catBal = await getCategoryBalance(db, userId, alloc.category_id);
          if (catBal && roundMoney(catBal.allocated - alloc.amount) < catBal.spent) {
            throw new HttpError(
              400,
              `Cannot delete ${oldIncome.tx_code} because category "${catBal.name}" has ${formatINR(catBal.spent)} in expenses relying on this allocation.`
            );
          }
        }

        const now = new Date().toISOString();
        await db.prepare(
          `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(nextBankBal, now, oldIncome.bank_account_id, userId);

        await db.prepare(
          `DELETE FROM transaction_ledger WHERE ref_table = 'income_transactions' AND ref_id = ? AND user_id = ?`
        ).run(incomeId, userId);
        await db.prepare(`DELETE FROM income_allocations WHERE income_id = ?`).run(incomeId);
        await db.prepare(`DELETE FROM income_transactions WHERE id = ? AND user_id = ?`).run(
          incomeId,
          userId
        );

        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'INCOME', ?, ?, 'DELETE', ?, NULL, ?)`
        ).run(
          userId,
          incomeId,
          oldIncome.tx_code,
          JSON.stringify({ ...oldIncome, allocations: oldAllocs }),
          now
        );
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to delete income transaction.' });
      }
    }
  });

  // Add Expense
  app.post('/api/expenses', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const expenseDate = req.body.expense_date;
      const month =
        typeof req.body.month === 'string' && isValidMonthStr(req.body.month)
          ? req.body.month
          : isValidDateStr(expenseDate)
          ? expenseDate.slice(0, 7)
          : '';
      const categoryId = Number(req.body.category_id);
      const subcategory = typeof req.body.subcategory === 'string' ? req.body.subcategory.trim() : '';
      const rawCardId = req.body.credit_card_id ? Number(req.body.credit_card_id) : 0;
      const rawBankId = req.body.bank_account_id ? Number(req.body.bank_account_id) : 0;
      const rawTrackerId = req.body.tracker_id ? Number(req.body.tracker_id) : 0;
      const trackerId = Number.isInteger(rawTrackerId) && rawTrackerId > 0 ? rawTrackerId : null;
      const rawPm = typeof req.body.payment_method === 'string' ? req.body.payment_method.toUpperCase() : '';
      const splitSpec = normalizeExpenseSplitSpec({
        amount: parsePositiveAmount(req.body.amount, 'Expense amount'),
        personalAmountRaw: req.body.personal_amount,
        splitModeRaw: req.body.split_mode ?? (rawPm === 'FRIEND_PAID' ? 'FRIEND_PAID' : 'NONE'),
        splitsRaw: req.body.splits,
      });
      const isFriendPaid = splitSpec.splitMode === 'FRIEND_PAID' || rawPm === 'FRIEND_PAID';
      const useCard = !isFriendPaid && Number.isInteger(rawCardId) && rawCardId > 0;
      const bankAccountId = isFriendPaid || useCard ? null : rawBankId;
      const creditCardId = !isFriendPaid && useCard ? rawCardId : null;
      const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!isValidDateStr(expenseDate)) {
        throw new HttpError(400, 'Expense date must be in YYYY-MM-DD format.');
      }
      if (!isValidMonthStr(month)) {
        throw new HttpError(400, 'Month must be in YYYY-MM format.');
      }
      if (!Number.isInteger(categoryId) || categoryId <= 0) {
        throw new HttpError(400, 'Please select a valid category.');
      }
      if (!isFriendPaid && !useCard && (!Number.isInteger(rawBankId) || rawBankId <= 0)) {
        throw new HttpError(400, 'Please select a valid bank account or credit card.');
      }
      if (!description) {
        throw new HttpError(400, 'Expense description is required.');
      }
      const amount = parsePositiveAmount(req.body.amount, 'Expense amount');

      const created = await db.transaction(async () => {
        const catBalance = await getCategoryBalance(db, userId, categoryId);
        if (!catBalance) {
          throw new HttpError(404, 'Selected category not found.');
        }
        if (trackerId) {
          const trackerRow = await db
            .prepare(`SELECT id FROM expense_trackers WHERE id = ? AND user_id = ?`)
            .get(trackerId, userId);
          if (!trackerRow) {
            throw new HttpError(404, 'Selected tracker not found.');
          }
        }

        const now = new Date().toISOString();
        const txCode = await generateTxCode(db, userId, 'EXP');

        const insertSplitsForExpense = async (expenseId: number) => {
          if (splitSpec.splits.length === 0 || !splitSpec.direction) return;
          const insSplit = db.prepare(
            `INSERT INTO expense_splits (user_id, expense_id, direction, person_name, split_amount, settled_amount, status, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 0, 'PENDING', ?, ?, ?)`
          );
          for (const sp of splitSpec.splits) {
            await insSplit.run(
              userId,
              expenseId,
              splitSpec.direction,
              sp.person_name,
              sp.split_amount,
              sp.notes,
              now,
              now
            );
          }
        };

        if (isFriendPaid) {
          const expRes = await db
            .prepare(
              `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, personal_amount, split_mode, tracker_id, bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'FRIEND_PAID', ?, ?, ?, ?)`
            )
            .run(
              userId,
              txCode,
              expenseDate,
              month,
              categoryId,
              subcategory,
              amount,
              splitSpec.personalAmount,
              splitSpec.splitMode,
              trackerId,
              description,
              notes,
              now,
              now
            );
          const expenseId = Number(expRes.lastInsertRowid);
          await insertSplitsForExpense(expenseId);
          await db
            .prepare(
              `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
               VALUES (?, 'EXPENSE', 'expense_transactions', ?, ?, ?, ?, NULL, ?, ?, 'DEBIT', ?, ?)`
            )
            .run(
              userId,
              expenseId,
              txCode,
              expenseDate,
              month,
              categoryId,
              splitSpec.personalAmount,
              `${catBalance.name}: ${description} (Paid by ${splitSpec.splits[0]?.person_name || 'Friend'})`,
              now
            );
          return { id: expenseId, tx_code: txCode };
        }

        if (useCard && creditCardId) {
          const card = (await db
            .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
            .get(creditCardId, userId)) as CreditCardRow | undefined;
          if (!card) {
            throw new HttpError(404, 'Selected credit card not found.');
          }
          const availableCredit = roundMoney(card.credit_limit - card.current_outstanding);
          if (card.credit_limit > 0 && availableCredit < amount) {
            throw new HttpError(
              400,
              `Exceeds available credit limit on "${card.card_name}". Available: ${formatINR(Math.max(0, availableCredit))}, Expense: ${formatINR(amount)}.`
            );
          }

          const expRes = await db
            .prepare(
              `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, personal_amount, split_mode, tracker_id, bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'CREDIT_CARD', ?, ?, ?, ?)`
            )
            .run(
              userId,
              txCode,
              expenseDate,
              month,
              categoryId,
              subcategory,
              amount,
              splitSpec.personalAmount,
              splitSpec.splitMode,
              trackerId,
              creditCardId,
              description,
              notes,
              now,
              now
            );

          const expenseId = Number(expRes.lastInsertRowid);
          await insertSplitsForExpense(expenseId);
          const nextOutstanding = roundMoney(card.current_outstanding + amount);

          await db
            .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
            .run(nextOutstanding, now, creditCardId, userId);

          await db
            .prepare(
              `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
               VALUES (?, 'EXPENSE', 'expense_transactions', ?, ?, ?, ?, NULL, ?, ?, 'DEBIT', ?, ?)`
            )
            .run(
              userId,
              expenseId,
              txCode,
              expenseDate,
              month,
              categoryId,
              amount,
              `${catBalance.name}: ${description} (${card.card_name})`,
              now
            );

          return { id: expenseId, tx_code: txCode };
        }

        const bank = (await db
          .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
          .get(bankAccountId, userId)) as BankAccountRow | undefined;
        if (!bank) {
          throw new HttpError(404, 'Selected bank account not found.');
        }

        if (bank.current_balance < amount) {
          throw new HttpError(
            400,
            `Insufficient bank balance in "${bank.bank_name}". Available: ${formatINR(bank.current_balance)}, Expense: ${formatINR(amount)}.`
          );
        }

        const expRes = await db
          .prepare(
            `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, personal_amount, split_mode, tracker_id, bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'BANK', ?, ?, ?, ?)`
          )
          .run(
            userId,
            txCode,
            expenseDate,
            month,
            categoryId,
            subcategory,
            amount,
            splitSpec.personalAmount,
            splitSpec.splitMode,
            trackerId,
            bankAccountId,
            description,
            notes,
            now,
            now
          );

        const expenseId = Number(expRes.lastInsertRowid);
        await insertSplitsForExpense(expenseId);
        const nextBankBal = roundMoney(bank.current_balance - amount);

        await db.prepare(
          `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
        ).run(nextBankBal, now, bankAccountId, userId);

        await db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'EXPENSE', 'expense_transactions', ?, ?, ?, ?, ?, ?, ?, 'DEBIT', ?, ?)`
        ).run(
          userId,
          expenseId,
          txCode,
          expenseDate,
          month,
          bankAccountId,
          categoryId,
          amount,
          `${catBalance.name}: ${description} (${bank.bank_name})`,
          now
        );

        return { id: expenseId, tx_code: txCode };
      });

      res.status(201).json({ expense: created });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to record expense.' });
      }
    }
  });

  // Batch Add Expenses
  app.post('/api/expenses/batch', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const items = req.body.items;

      if (!Array.isArray(items) || items.length === 0) {
        throw new HttpError(400, 'Please provide an array of expenses to record.');
      }

      if (items.length > 50) {
        throw new HttpError(400, 'Batch limit exceeded. You can record up to 50 expenses at once.');
      }

      const createdTransactions = await db.transaction(async () => {
        const now = new Date().toISOString();

        // Single upfront readBatch loads all validation context and existing tx codes
        const hasIncomeItems = items.some((it: any) => it?.type === 'income');
        const hasExpenseItems = items.some((it: any) => it?.type !== 'income');

        const preloadStmts: Array<{ sql: string; args?: any[] }> = [
          {
            sql: `SELECT id, bank_name, current_balance FROM bank_accounts WHERE user_id = ?`,
            args: [userId],
          },
          {
            sql: `SELECT id, card_name, credit_limit, current_outstanding FROM credit_cards WHERE user_id = ?`,
            args: [userId],
          },
          {
            sql: `SELECT id, name FROM categories WHERE user_id = ?`,
            args: [userId],
          },
          {
            sql: `SELECT id FROM expense_trackers WHERE user_id = ?`,
            args: [userId],
          },
          ...(hasIncomeItems
            ? [{ sql: `SELECT tx_code FROM income_transactions WHERE user_id = ?`, args: [userId] }]
            : []),
          ...(hasExpenseItems
            ? [{ sql: `SELECT tx_code FROM expense_transactions WHERE user_id = ?`, args: [userId] }]
            : []),
        ];

        const preloaded = await db.readBatch(preloadStmts);
        let idxOffset = 4;
        const validTrackerIds = new Set<number>(
          ((preloaded[3] || []) as Array<{ id: number }>).map((t) => Number(t.id))
        );
        const incCodes = hasIncomeItems
          ? ((preloaded[idxOffset++] || []) as Array<{ tx_code: string }>).map((r) => r.tx_code)
          : [];
        const expCodes = hasExpenseItems
          ? ((preloaded[idxOffset++] || []) as Array<{ tx_code: string }>).map((r) => r.tx_code)
          : [];

        const makeCodeAllocator = (prefix: 'INC' | 'EXP', existingCodes: string[]) => {
          const used = new Set(existingCodes);
          let nextNum = existingCodes.length + 1;
          return () => {
            while (true) {
              const candidate = `${prefix}-${String(nextNum).padStart(4, '0')}`;
              nextNum += 1;
              if (!used.has(candidate)) {
                used.add(candidate);
                return candidate;
              }
            }
          };
        };

        const allocIncCode = makeCodeAllocator('INC', incCodes);
        const allocExpCode = makeCodeAllocator('EXP', expCodes);

        const bankBalances = new Map<number, { current_balance: number; bank_name: string }>(
          ((preloaded[0] || []) as Array<{ id: number; bank_name: string; current_balance: number }>).map(
            (b) => [Number(b.id), { current_balance: roundMoney(b.current_balance), bank_name: b.bank_name }]
          )
        );
        const cardBalances = new Map<
          number,
          { current_outstanding: number; credit_limit: number; card_name: string }
        >(
          (
            (preloaded[1] || []) as Array<{
              id: number;
              card_name: string;
              credit_limit: number;
              current_outstanding: number;
            }>
          ).map((c) => [
            Number(c.id),
            {
              current_outstanding: roundMoney(c.current_outstanding),
              credit_limit: roundMoney(c.credit_limit),
              card_name: c.card_name,
            },
          ])
        );
        const categoryNames = new Map<number, string>(
          ((preloaded[2] || []) as Array<{ id: number; name: string }>).map((c) => [Number(c.id), c.name])
        );

        const touchedBankIds = new Set<number>();
        const touchedCardIds = new Set<number>();

        const insertStmts: Array<{ sql: string; args?: any[] }> = [];
        const planned: Array<{
          type: 'income' | 'expense';
          txCode: string;
          txDate: string;
          month: string;
          bankAccountId: number | null;
          categoryId: number | null;
          amount: number;
          description: string;
          ledgerSummary: string;
          splitDirection?: SplitDirection | null;
          splits?: Array<{ person_name: string; split_amount: number; notes: string }>;
        }> = [];

        // Pure in-memory validation & statement planning (0 DB roundtrips)
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const isIncome = item.type === 'income';
          const txDate = item.expense_date || item.income_date || item.date;
          const month =
            typeof item.month === 'string' && isValidMonthStr(item.month)
              ? item.month
              : isValidDateStr(txDate)
              ? txDate.slice(0, 7)
              : '';
          const rawCardId = !isIncome && item.credit_card_id ? Number(item.credit_card_id) : 0;
          const rawPm = typeof item.payment_method === 'string' ? item.payment_method.toUpperCase() : '';
          const rawTrackerId = !isIncome && item.tracker_id ? Number(item.tracker_id) : 0;
          const trackerId =
            Number.isInteger(rawTrackerId) && rawTrackerId > 0 && validTrackerIds.has(rawTrackerId)
              ? rawTrackerId
              : null;
          const amount = parsePositiveAmount(item.amount, `Item #${i + 1} amount`);
          const splitSpec = !isIncome
            ? normalizeExpenseSplitSpec({
                amount,
                personalAmountRaw: item.personal_amount,
                splitModeRaw: item.split_mode ?? (rawPm === 'FRIEND_PAID' ? 'FRIEND_PAID' : 'NONE'),
                splitsRaw: item.splits,
              })
            : { splitMode: 'NONE' as SplitMode, personalAmount: amount, direction: null, splits: [] };
          const isFriendPaid = !isIncome && (splitSpec.splitMode === 'FRIEND_PAID' || rawPm === 'FRIEND_PAID');
          const useCard = !isIncome && !isFriendPaid && Number.isInteger(rawCardId) && rawCardId > 0;
          const bankAccountId = Number(item.bank_account_id);
          const description = typeof item.description === 'string' ? item.description.trim() : '';
          const notes = typeof item.notes === 'string' ? item.notes.trim() : '';

          if (!isValidDateStr(txDate)) {
            throw new HttpError(400, `Item #${i + 1} ("${description || 'Transaction'}"): Date must be in YYYY-MM-DD format.`);
          }
          if (!isValidMonthStr(month)) {
            throw new HttpError(400, `Item #${i + 1}: Month must be in YYYY-MM format.`);
          }
          if (!isFriendPaid && !useCard && (!Number.isInteger(bankAccountId) || bankAccountId <= 0)) {
            throw new HttpError(400, `Item #${i + 1}: Please select a valid bank account or credit card.`);
          }

          let bankState: { current_balance: number; bank_name: string } | null = null;
          if (!isFriendPaid && !useCard) {
            bankState = bankBalances.get(bankAccountId) || null;
            if (!bankState) {
              throw new HttpError(404, `Item #${i + 1}: Bank account not found.`);
            }
          }

          if (isIncome) {
            const source = (typeof item.source === 'string' && item.source.trim()) || description || 'Salary';
            const txCode = allocIncCode();
            bankState!.current_balance = roundMoney(bankState!.current_balance + amount);
            touchedBankIds.add(bankAccountId);

            insertStmts.push({
              sql: `INSERT INTO income_transactions (user_id, tx_code, income_date, month, source, total_amount, unallocated_amount, bank_account_id, notes, created_at, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              args: [userId, txCode, txDate, month, source, amount, amount, bankAccountId, notes, now, now],
            });
            planned.push({
              type: 'income',
              txCode,
              txDate,
              month,
              bankAccountId,
              categoryId: null,
              amount,
              description: source,
              ledgerSummary: `Income (${source}) credited to ${bankState!.bank_name}`,
            });
          } else {
            const categoryId = Number(item.category_id);
            const subcategory = typeof item.subcategory === 'string' ? item.subcategory.trim() : '';
            if (!Number.isInteger(categoryId) || categoryId <= 0) {
              throw new HttpError(400, `Item #${i + 1}: Please select a valid category.`);
            }
            if (!description) {
              throw new HttpError(400, `Item #${i + 1}: Expense description is required.`);
            }
            const catName = categoryNames.get(categoryId);
            if (!catName) {
              throw new HttpError(404, `Item #${i + 1}: Category not found.`);
            }

            if (isFriendPaid) {
              const txCode = allocExpCode();
              insertStmts.push({
                sql: `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, personal_amount, split_mode, tracker_id, bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'FRIEND_PAID', ?, ?, ?, ?)`,
                args: [
                  userId,
                  txCode,
                  txDate,
                  month,
                  categoryId,
                  subcategory,
                  amount,
                  splitSpec.personalAmount,
                  splitSpec.splitMode,
                  trackerId,
                  description,
                  notes,
                  now,
                  now,
                ],
              });
              planned.push({
                type: 'expense',
                txCode,
                txDate,
                month,
                bankAccountId: null,
                categoryId,
                amount: splitSpec.personalAmount,
                description,
                ledgerSummary: `${catName}: ${description} (Paid by ${splitSpec.splits[0]?.person_name || 'Friend'})`,
                splitDirection: splitSpec.direction,
                splits: splitSpec.splits,
              });
            } else if (useCard) {
              const cardState = cardBalances.get(rawCardId);
              if (!cardState) {
                throw new HttpError(404, `Item #${i + 1}: Credit card not found.`);
              }
              const avail = roundMoney(cardState.credit_limit - cardState.current_outstanding);
              if (cardState.credit_limit > 0 && avail < amount) {
                throw new HttpError(
                  400,
                  `Exceeds available credit limit on "${cardState.card_name}" for "${description}". Available: ${formatINR(Math.max(0, avail))}, Expense: ${formatINR(amount)}.`
                );
              }
              const txCode = allocExpCode();
              cardState.current_outstanding = roundMoney(cardState.current_outstanding + amount);
              touchedCardIds.add(rawCardId);

              insertStmts.push({
                sql: `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, personal_amount, split_mode, tracker_id, bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 'CREDIT_CARD', ?, ?, ?, ?)`,
                args: [
                  userId,
                  txCode,
                  txDate,
                  month,
                  categoryId,
                  subcategory,
                  amount,
                  splitSpec.personalAmount,
                  splitSpec.splitMode,
                  trackerId,
                  rawCardId,
                  description,
                  notes,
                  now,
                  now,
                ],
              });
              planned.push({
                type: 'expense',
                txCode,
                txDate,
                month,
                bankAccountId: null,
                categoryId,
                amount,
                description,
                ledgerSummary: `${catName}: ${description} (${cardState.card_name})`,
                splitDirection: splitSpec.direction,
                splits: splitSpec.splits,
              });
            } else {
              if (bankState!.current_balance < amount) {
                throw new HttpError(
                  400,
                  `Insufficient bank balance in "${bankState!.bank_name}" for "${description}". Available: ${formatINR(bankState!.current_balance)}, Expense: ${formatINR(amount)}.`
                );
              }
              const txCode = allocExpCode();
              bankState!.current_balance = roundMoney(bankState!.current_balance - amount);
              touchedBankIds.add(bankAccountId);

              insertStmts.push({
                sql: `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, personal_amount, split_mode, tracker_id, bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'BANK', ?, ?, ?, ?)`,
                args: [
                  userId,
                  txCode,
                  txDate,
                  month,
                  categoryId,
                  subcategory,
                  amount,
                  splitSpec.personalAmount,
                  splitSpec.splitMode,
                  trackerId,
                  bankAccountId,
                  description,
                  notes,
                  now,
                  now,
                ],
              });
              planned.push({
                type: 'expense',
                txCode,
                txDate,
                month,
                bankAccountId,
                categoryId,
                amount,
                description,
                ledgerSummary: `${catName}: ${description} (${bankState!.bank_name})`,
                splitDirection: splitSpec.direction,
                splits: splitSpec.splits,
              });
            }
          }
        }

        // Batch 1: Insert all income & expense rows in 1 roundtrip
        const insertResults = await db.writeBatch(insertStmts);

        // Batch 2: Insert all ledger rows + 1 final balance update per touched bank/card in 1 roundtrip
        const finalizeStmts: Array<{ sql: string; args?: any[] }> = [];
        const results: Array<{ id: number; tx_code: string; description: string; amount: number; type: string }> = [];

        for (let i = 0; i < planned.length; i++) {
          const p = planned[i];
          const rowId = Number(insertResults[i]?.lastInsertRowid || 0);
          const isInc = p.type === 'income';
          finalizeStmts.push({
            sql: `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            args: [
              userId,
              isInc ? 'INCOME' : 'EXPENSE',
              isInc ? 'income_transactions' : 'expense_transactions',
              rowId,
              p.txCode,
              p.txDate,
              p.month,
              p.bankAccountId,
              p.categoryId,
              p.amount,
              isInc ? 'CREDIT' : 'DEBIT',
              p.ledgerSummary,
              now,
            ],
          });
          if (!isInc && p.splits && p.splits.length > 0 && p.splitDirection) {
            for (const sp of p.splits) {
              finalizeStmts.push({
                sql: `INSERT INTO expense_splits (user_id, expense_id, direction, person_name, split_amount, settled_amount, status, notes, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, 0, 'PENDING', ?, ?, ?)`,
                args: [
                  userId,
                  rowId,
                  p.splitDirection,
                  sp.person_name,
                  sp.split_amount,
                  sp.notes,
                  now,
                  now,
                ],
              });
            }
          }
          results.push({
            id: rowId,
            tx_code: p.txCode,
            description: p.description,
            amount: p.amount,
            type: p.type,
          });
        }

        for (const bankId of touchedBankIds) {
          const bState = bankBalances.get(bankId)!;
          finalizeStmts.push({
            sql: `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
            args: [bState.current_balance, now, bankId, userId],
          });
        }

        for (const cardId of touchedCardIds) {
          const cState = cardBalances.get(cardId)!;
          finalizeStmts.push({
            sql: `UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
            args: [cState.current_outstanding, now, cardId, userId],
          });
        }

        await db.batch(finalizeStmts);
        return results;
      });

      res.status(201).json({ success: true, count: createdTransactions.length, createdCount: createdTransactions.length, totalAmount: createdTransactions.reduce((acc, t) => acc + t.amount, 0), transactions: createdTransactions });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        console.error('Batch transaction error:', err);
        res.status(500).json({ error: 'Failed to record batch transactions.' });
      }
    }
  });

  // Aliases for batch recording
  app.post('/api/transactions/batch', requireAuth, (req, res) => {
    return (app as any)._router.handle({ ...req, url: '/api/expenses/batch', method: 'POST' }, res);
  });
  app.post('/api/ai/batch-expenses', requireAuth, (req, res) => {
    return (app as any)._router.handle({ ...req, url: '/api/expenses/batch', method: 'POST' }, res);
  });

  // AI Parse Expenses Endpoint
  let preferredFastGeminiModel: string | null = null;
  const deadGeminiModelsUntil = new Map<string, number>(); // e.g. 404 retired models
  const cooledGeminiModelsUntil = new Map<string, number>(); // temporary 503/429/timeout cooldown
  const aiClientCache = new Map<string, GoogleGenAI>();
  function getGenAiClient(key: string): GoogleGenAI {
    let client = aiClientCache.get(key);
    if (!client) {
      if (aiClientCache.size >= 50) {
        const oldest = aiClientCache.keys().next().value;
        if (oldest) aiClientCache.delete(oldest);
      }
      client = new GoogleGenAI({ apiKey: key });
      aiClientCache.set(key, client);
    }
    return client;
  }

  function isFatalGeminiKeyError(err: any): boolean {
    const status = Number(err?.status || err?.code || 0);
    const msg = String(err?.message || '').toLowerCase();
    return (
      status === 401 ||
      status === 402 ||
      status === 403 ||
      msg.includes('api_key_invalid') ||
      msg.includes('api key not valid') ||
      msg.includes('permission_denied') ||
      msg.includes('prepayment credits') ||
      msg.includes('resource_exhausted') && msg.includes('credit')
    );
  }

  function isCongestionOrTimeoutError(err: any): boolean {
    const status = Number(err?.status || err?.code || 0);
    const msg = String(err?.message || '').toLowerCase();
    return (
      status === 429 ||
      status === 503 ||
      status === 504 ||
      msg.includes('high demand') ||
      msg.includes('unavailable') ||
      msg.includes('overloaded') ||
      msg.includes('rate limit') ||
      msg.includes('quota') ||
      msg.includes('timeout') ||
      msg.includes('aborted')
    );
  }

  function isModelNotFoundError(err: any): boolean {
    const status = Number(err?.status || err?.code || 0);
    const msg = String(err?.message || '').toLowerCase();
    return (
      status === 404 ||
      msg.includes('not_found') ||
      msg.includes('no longer available') ||
      msg.includes('is not found')
    );
  }

  function buildGeminiRequestConfig(
    modelName: string,
    baseSchemaConfig: Record<string, any>,
    mode: 'optimal' | 'plain'
  ): Record<string, any> {
    if (mode === 'plain') {
      return { ...baseSchemaConfig };
    }
    const lower = modelName.toLowerCase();
    // Gemini 3.5+ warns/rejects custom temperature and expects thinkingLevel instead of thinkingBudget
    if (lower.includes('gemini-3') || lower.includes('gemini-4')) {
      const cfg: Record<string, any> = {
        ...baseSchemaConfig,
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      };
      if (!lower.includes('3.5') && !lower.includes('3.6') && !lower.includes('3.7') && !lower.includes('3.8') && !lower.includes('gemini-4')) {
        cfg.temperature = 0;
      }
      return cfg;
    }
    // Legacy Gemini 2.5 family uses numeric thinkingBudget: 0 + temperature: 0
    return {
      ...baseSchemaConfig,
      temperature: 0,
      thinkingConfig: { thinkingBudget: 0 },
    };
  }

  app.post('/api/ai/parse-expenses', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const rawText = typeof req.body.text === 'string' ? req.body.text.trim() : '';
      const includeBalances = req.body.includeBalances === true;

      if (!rawText) {
        throw new HttpError(400, 'Please provide expense text to parse.');
      }

      // Check API Key: Priority 1: request body / header, Priority 2: process.env.GEMINI_API_KEY
      const apiKey = (
        (typeof req.body.apiKey === 'string' && req.body.apiKey.trim()) ||
        (typeof req.headers['x-gemini-key'] === 'string' && req.headers['x-gemini-key'].trim()) ||
        process.env.GEMINI_API_KEY ||
        ''
      ).trim();

      if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
        res.status(400).json({
          error: 'GEMINI_API_KEY_REQUIRED',
          message: 'Gemini API Key is missing. Please set GEMINI_API_KEY in your .env file or enter it in the AI input panel.',
        });
        return;
      }

      const clientDate = typeof req.body.clientDate === 'string' && isValidDateStr(req.body.clientDate)
        ? req.body.clientDate
        : new Date().toISOString().slice(0, 10);
      const clientDay = typeof req.body.clientDay === 'string' ? req.body.clientDay : 'Today';

      // Single-roundtrip DB batch (skip full-table balance SUM scans unless includeBalances is requested)
      const aiStmts: Array<{ sql: string; args?: any[] }> = [
        {
          sql: `SELECT id, name, is_default, COALESCE(notes, '') AS notes, COALESCE(monthly_budget, 0) AS monthly_budget, created_at
                FROM categories WHERE user_id = ? ORDER BY is_default DESC, id ASC`,
          args: [userId],
        },
        {
          sql: `SELECT id, name FROM income_categories WHERE user_id = ? ORDER BY id ASC`,
          args: [userId],
        },
        {
          sql: `SELECT id, bank_name, nickname, current_balance FROM bank_accounts WHERE user_id = ? ORDER BY id ASC`,
          args: [userId],
        },
        {
          sql: `SELECT id, card_name, COALESCE(last4, '') AS last4, credit_limit, current_outstanding FROM credit_cards WHERE user_id = ? ORDER BY id ASC`,
          args: [userId],
        },
        {
          sql: `SELECT id, name, kind FROM expense_trackers WHERE user_id = ? AND status = 'active' ORDER BY id ASC`,
          args: [userId],
        },
        {
          sql: `SELECT person_name, direction,
                       COALESCE(SUM(CASE WHEN status IN ('PENDING', 'PARTIAL') THEN MAX(0, split_amount - settled_amount) ELSE 0 END), 0) AS pending
                FROM expense_splits
                WHERE user_id = ?
                GROUP BY LOWER(TRIM(person_name)), direction
                ORDER BY pending DESC, person_name ASC
                LIMIT 40`,
          args: [userId],
        },
      ];
      if (includeBalances) {
        aiStmts.push(
          {
            sql: `SELECT ia.category_id, SUM(ia.amount) AS total
                  FROM income_allocations ia
                  JOIN categories c ON c.id = ia.category_id
                  WHERE c.user_id = ?
                  GROUP BY ia.category_id`,
            args: [userId],
          },
          {
            sql: `SELECT category_id, SUM(amount) AS total
                  FROM expense_transactions
                  WHERE user_id = ?
                  GROUP BY category_id`,
            args: [userId],
          }
        );
      }

      const aiBatch = await db.readBatch(aiStmts);
      const catSummaries = includeBalances
        ? buildCategorySummaries(
            aiBatch[0] || [],
            (aiBatch[6] || []) as Array<{ category_id: number; total: number }>,
            (aiBatch[7] || []) as Array<{ category_id: number; total: number }>,
            [],
            false
          )
        : ((aiBatch[0] || []) as Array<any>).map((c) => ({
            ...c,
            allocated_amount: 0,
            spent_amount: 0,
            spent_in_period: 0,
            remaining_balance: 0,
          }));
      const incCategories = (aiBatch[1] || []) as Array<{ id: number; name: string }>;
      const incomeSourcesList = incCategories.map((c) => c.name);
      const bankAccounts = (aiBatch[2] || []) as Array<{
        id: number;
        bank_name: string;
        nickname: string;
        current_balance: number;
      }>;

      if (bankAccounts.length === 0) {
        throw new HttpError(400, 'Please create at least one bank account before recording transactions.');
      }

      const creditCards = (aiBatch[3] || []) as Array<{
        id: number;
        card_name: string;
        last4: string;
        credit_limit: number;
        current_outstanding: number;
      }>;
      const activeTrackers = (aiBatch[4] || []) as Array<{
        id: number;
        name: string;
        kind: string;
      }>;
      const friendRows = (aiBatch[5] || []) as Array<{
        person_name: string;
        direction: string;
        pending: number;
      }>;
      const knownFriendsMap = new Map<
        string,
        { name: string; owesYou: number; youOwe: number }
      >();
      for (const fr of friendRows) {
        const key = String(fr.person_name || '').trim().toLowerCase();
        if (!key) continue;
        const entry = knownFriendsMap.get(key) || {
          name: String(fr.person_name).trim(),
          owesYou: 0,
          youOwe: 0,
        };
        if (fr.direction === 'PAYABLE') entry.youOwe = roundMoney(entry.youOwe + Number(fr.pending || 0));
        else entry.owesYou = roundMoney(entry.owesYou + Number(fr.pending || 0));
        knownFriendsMap.set(key, entry);
      }
      const knownFriends = Array.from(knownFriendsMap.values());

      const defaultBank = bankAccounts[0];

      const compactCats = catSummaries.map((c) => ({ id: c.id, name: c.name }));
      const compactBanks = bankAccounts.map((b) =>
        b.nickname ? { id: b.id, name: b.bank_name, nick: b.nickname } : { id: b.id, name: b.bank_name }
      );
      const compactCards = creditCards.map((c) =>
        c.last4 ? { id: c.id, name: c.card_name, last4: c.last4 } : { id: c.id, name: c.card_name }
      );
      const compactTags = activeTrackers.map((t) => ({ id: t.id, name: t.name }));

      const prompt = `Parse financial text for an Indian personal finance app into JSON items ("expense", "income", or "settlement").

Ref: Date=${clientDate} (${clientDay}), DefaultBankId=${defaultBank.id}
Categories: ${JSON.stringify(compactCats)}
IncomeSources: ${JSON.stringify(incomeSourcesList)}
Banks: ${JSON.stringify(compactBanks)}${
        compactCards.length > 0 ? `\nCards: ${JSON.stringify(compactCards)}` : ''
      }${compactTags.length > 0 ? `\nActiveTags: ${JSON.stringify(compactTags)}` : ''}${
        knownFriends.length > 0 ? `\nKnownFriends: ${JSON.stringify(knownFriends)}` : ''
      }

Rules:
- type: "income" (salary, received, bonus, dividend, refund, gift, rental), "settlement" (friend returned/paid back money, or you paid back/settled owed split e.g. "rahul paid me back 500", "settled 300 with amit", "paid back neha 250"), or "expense".
- income: set source (from IncomeSources or closest), description, paymentMethod="BANK", bankAccountId, notes="" unless explicit extra context exists.
- settlement: set amount, bankAccountId (or creditCardId only if PAYABLE paid by card), date, splitDirection ("RECEIVABLE" when friend paid you back; "PAYABLE" when you paid friend back), splits=[{personName: matched KnownFriends name or formatted name, amount}], description concise e.g. "Settlement with Rahul".
- expense: set categoryId (closest from Categories), categoryName, short description, ALWAYS infer a concise 1-2 word subcategory (e.g. "Tea & Snacks", "Cab / Auto", "Groceries", "Dining Out", "Fuel", "Medicine", "Utilities", "Shopping"), notes="" (only include notes if extra user remarks aren't already in description). If card/cc/card-name/last4 mentioned -> paymentMethod="CREDIT_CARD" & creditCardId; else paymentMethod="BANK" & bankAccountId (or default ${defaultBank.id}).
- ActiveTags: if text mentions an active tag (e.g. "goa flight 4500"), set trackerId.
- Splits: always reuse exact capitalization from KnownFriends when matching a name!
  - Normal personal expense: splitMode="NONE", personalAmount=amount, splits=[].
  - Shared/split you paid (e.g. "dinner 750 split with rahul and karthik" or "lunch 600 for 3 friends"): amount=total paid (750), splitMode="SPLIT", personalAmount=your share (250), splits=[{personName:"Rahul", amount:250}, {personName:"Karthik", amount:250}]. If names omitted, use "Friend 1", "Friend 2".
  - Paid 100% for others (e.g. "paid 500 cab for amit"): amount=500, splitMode="FOR_OTHERS", personalAmount=0, splits=[{personName:"Amit", amount:500}].
  - Paid by friend / you owe friend (e.g. "rahul paid 750 dinner my share 250" or "owe amit 300 for movie"): paymentMethod="FRIEND_PAID", splitMode="FRIEND_PAID", amount=your share (250 or 300), personalAmount=your share, splits=[{personName:"Rahul", amount:250}].
- Resolve relative dates (today/omitted -> ${clientDate}, yesterday -> -1d, etc) as YYYY-MM-DD. Positive amount only.

Input:
"""
${rawText}
"""`;

      const ai = getGenAiClient(apiKey);
      const baseSchemaConfig = {
        responseMimeType: 'application/json',
        maxOutputTokens: 1536,
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              type: { type: Type.STRING },
              description: { type: Type.STRING },
              amount: { type: Type.NUMBER },
              personalAmount: { type: Type.NUMBER },
              splitMode: { type: Type.STRING },
              splitDirection: { type: Type.STRING },
              splits: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    personName: { type: Type.STRING },
                    amount: { type: Type.NUMBER },
                  },
                  required: ['personName', 'amount'],
                },
              },
              trackerId: { type: Type.INTEGER },
              source: { type: Type.STRING },
              categoryId: { type: Type.INTEGER },
              categoryName: { type: Type.STRING },
              subcategory: { type: Type.STRING },
              notes: { type: Type.STRING },
              paymentMethod: { type: Type.STRING },
              bankAccountId: { type: Type.INTEGER },
              creditCardId: { type: Type.INTEGER },
              date: { type: Type.STRING },
            },
            required: ['type', 'description', 'amount', 'bankAccountId', 'date'],
          },
        },
      };

      const rawCandidates = [
        preferredFastGeminiModel,
        process.env.GEMINI_MODEL,
        'gemini-3.1-flash-lite',
        'gemini-3.5-flash-lite',
        'gemini-3.5-flash',
        'gemini-3.1-flash-lite-preview',
        'gemini-2.5-flash-lite',
      ].filter(Boolean) as string[];

      const nowMs = Date.now();
      const deduped = Array.from(new Set(rawCandidates)).filter(
        (m) => (deadGeminiModelsUntil.get(m) || 0) <= nowMs
      );
      const nonCooled = deduped.filter((m) => (cooledGeminiModelsUntil.get(m) || 0) <= nowMs);
      const cooled = deduped.filter((m) => (cooledGeminiModelsUntil.get(m) || 0) > nowMs);
      const orderedModels = [...nonCooled, ...cooled];
      if (orderedModels.length === 0) {
        orderedModels.push('gemini-3.1-flash-lite', 'gemini-3.5-flash-lite');
      }

      const deadlineMs = nowMs + 16000;
      const invokeModelOnce = async (
        modelName: string,
        timeoutMs: number,
        externalSignal?: AbortSignal
      ): Promise<{ model: string; response: any }> => {
        const controller = new AbortController();
        const onExternalAbort = () => controller.abort(externalSignal?.reason);
        if (externalSignal) {
          if (externalSignal.aborted) {
            throw new Error(`Aborted before start: ${modelName}`);
          }
          externalSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
        const timer = setTimeout(() => {
          controller.abort(new Error(`Timeout: ${modelName} took longer than ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs);

        const callWithMode = async (mode: 'optimal' | 'plain') => {
          return ai.models.generateContent({
            model: modelName,
            contents: prompt,
            config: {
              ...buildGeminiRequestConfig(modelName, baseSchemaConfig, mode),
              abortSignal: controller.signal,
              // Fail fast to sibling fallback instead of sleeping inside SDK 5-attempt p-retry.
              // Do not set httpOptions.timeout < 10000 because Google rejects X-Server-Timeout < 10s;
              // AbortController above enforces our tight millisecond deadline cleanly.
              httpOptions: { retryOptions: { attempts: 1 } },
            },
          });
        };

        try {
          let modelRes: any;
          try {
            modelRes = await callWithMode('optimal');
          } catch (firstErr: any) {
            if (controller.signal.aborted || isFatalGeminiKeyError(firstErr)) {
              throw firstErr;
            }
            const errStatus = Number(firstErr?.status || 0);
            const msg = String(firstErr?.message || '').toLowerCase();
            if (
              errStatus === 400 ||
              msg.includes('invalid_argument') ||
              msg.includes('thinking') ||
              msg.includes('temperature')
            ) {
              modelRes = await callWithMode('plain');
            } else {
              throw firstErr;
            }
          }
          if (!modelRes || !modelRes.text) {
            throw new Error(`Empty response from ${modelName}`);
          }
          return { model: modelName, response: modelRes };
        } catch (err: any) {
          if (isModelNotFoundError(err)) {
            deadGeminiModelsUntil.set(modelName, Date.now() + 60 * 60 * 1000);
          } else if (isCongestionOrTimeoutError(err)) {
            cooledGeminiModelsUntil.set(modelName, Date.now() + 45 * 1000);
          }
          if (preferredFastGeminiModel === modelName) {
            preferredFastGeminiModel = null;
          }
          throw err;
        } finally {
          clearTimeout(timer);
          if (externalSignal) {
            externalSignal.removeEventListener('abort', onExternalAbort);
          }
        }
      };

      let response: any = null;
      let lastError: any = null;
      let sawHighDemand = false;
      let sawTimeout = false;

      const recordError = (err: any) => {
        if (!lastError || !isModelNotFoundError(err)) {
          lastError = err;
        }
        const msg = String(err?.message || '').toLowerCase();
        const status = Number(err?.status || 0);
        if (status === 429 || status === 503 || msg.includes('high demand') || msg.includes('unavailable') || msg.includes('overloaded')) {
          sawHighDemand = true;
        }
        if (msg.includes('timeout') || msg.includes('timed out') || msg.includes('aborted')) {
          sawTimeout = true;
        }
      };

      // Stage 1: Hedged execution between primary (m1) and backup (m2).
      // Only fires backup m2 if m1 hasn't finished within 2.8s (or fails early).
      const primary = orderedModels[0];
      const secondary = orderedModels[1];
      const triedModels = new Set<string>();

      if (primary) {
        triedModels.add(primary);
        const primaryCtrl = new AbortController();
        const secondaryCtrl = new AbortController();
        let hedgeTimer: ReturnType<typeof setTimeout> | null = null;

        try {
          const primaryRemaining = Math.max(3000, Math.min(9000, deadlineMs - Date.now()));
          const primaryPromise = invokeModelOnce(primary, primaryRemaining, primaryCtrl.signal);

          if (!secondary) {
            const win = await primaryPromise;
            preferredFastGeminiModel = win.model;
            response = win.response;
          } else {
            const hedgeRace = await new Promise<{ model: string; response: any }>((resolve, reject) => {
              let settled = false;
              let pendingCount = 1;
              let hedgeLaunched = false;

              const failIfDone = (err: any) => {
                recordError(err);
                if (isFatalGeminiKeyError(err)) {
                  settled = true;
                  if (hedgeTimer) clearTimeout(hedgeTimer);
                  primaryCtrl.abort(err);
                  secondaryCtrl.abort(err);
                  reject(err);
                  return;
                }
                pendingCount -= 1;
                if (!hedgeLaunched && !settled) {
                  // Primary failed fast before 2.8s -> launch secondary immediately
                  launchHedge();
                  return;
                }
                if (pendingCount === 0 && !settled) {
                  settled = true;
                  reject(err);
                }
              };

              const winHandler = (resObj: { model: string; response: any }) => {
                if (settled) return;
                settled = true;
                if (hedgeTimer) clearTimeout(hedgeTimer);
                if (resObj.model !== primary) primaryCtrl.abort();
                if (resObj.model !== secondary) secondaryCtrl.abort();
                resolve(resObj);
              };

              const launchHedge = () => {
                if (hedgeLaunched || settled) return;
                hedgeLaunched = true;
                triedModels.add(secondary);
                const secRemaining = Math.max(3000, Math.min(8500, deadlineMs - Date.now()));
                pendingCount += 1;
                invokeModelOnce(secondary, secRemaining, secondaryCtrl.signal)
                  .then(winHandler)
                  .catch(failIfDone);
              };

              hedgeTimer = setTimeout(launchHedge, 2800);
              primaryPromise.then(winHandler).catch(failIfDone);
            });

            preferredFastGeminiModel = hedgeRace.model;
            response = hedgeRace.response;
          }
        } catch (err: any) {
          if (hedgeTimer) clearTimeout(hedgeTimer);
          recordError(err);
          if (isFatalGeminiKeyError(err)) {
            throw err;
          }
          console.warn(`AI primary/hedge stage failed:`, err?.message || err);
        }
      }

      // Stage 2: Fast sequential fallback through remaining healthy models within deadline
      if (!response) {
        for (const modelName of orderedModels) {
          if (triedModels.has(modelName)) continue;
          const remaining = deadlineMs - Date.now();
          if (remaining < 2000) break;
          triedModels.add(modelName);
          try {
            const win = await invokeModelOnce(modelName, Math.min(6500, remaining));
            preferredFastGeminiModel = win.model;
            response = win.response;
            break;
          } catch (modelErr: any) {
            recordError(modelErr);
            if (isFatalGeminiKeyError(modelErr)) {
              throw modelErr;
            }
            console.warn(`AI fallback ${modelName} failed:`, modelErr?.message || modelErr);
          }
        }
      }

      // Stage 3: Single brief jittered retry on top-2 models if transient 503 burst and time remains
      if (!response && (sawHighDemand || sawTimeout) && deadlineMs - Date.now() > 4500) {
        const jitterMs = 350 + Math.floor(Math.random() * 400);
        await new Promise((r) => setTimeout(r, jitterMs));
        const retryTargets = orderedModels.slice(0, 2);
        try {
          const ctrl = new AbortController();
          const remaining = Math.max(3000, deadlineMs - Date.now());
          const win = await Promise.any(
            retryTargets.map((m) =>
              invokeModelOnce(m, remaining, ctrl.signal).then((resObj) => {
                ctrl.abort();
                return resObj;
              })
            )
          );
          preferredFastGeminiModel = win.model;
          response = win.response;
        } catch (aggErr: any) {
          const errs = Array.isArray(aggErr?.errors) ? aggErr.errors : [aggErr];
          for (const e of errs) {
            recordError(e);
            if (isFatalGeminiKeyError(e)) throw e;
          }
        }
      }

      if (!response || !response.text) {
        if (sawHighDemand) {
          throw new HttpError(
            503,
            'Gemini AI is currently experiencing high traffic. Please tap Parse again in a few seconds.'
          );
        }
        if (sawTimeout) {
          throw new HttpError(
            504,
            'AI parsing took longer than expected across available models. Please tap Parse again.'
          );
        }
        throw new HttpError(
          502,
          lastError?.message || 'Failed to parse financial text using Gemini AI.'
        );
      }

      const parsedJson = JSON.parse(response.text || '[]');

      // Enrich with current balances and validate IDs
      const categoryMap = new Map(catSummaries.map((c) => [c.id, c]));
      const bankMap = new Map(bankAccounts.map((b) => [b.id, b]));
      const cardMap = new Map(creditCards.map((c) => [c.id, c]));

      const enrichedItems = (Array.isArray(parsedJson) ? parsedJson : []).map((item: any, idx: number) => {
        const rawType = String(item.type || '').toLowerCase();
        const isSettlement = rawType === 'settlement';
        const isIncome = rawType === 'income';
        let catId: number | undefined = undefined;
        let cat: any = null;

        if (!isIncome && !isSettlement) {
          catId = Number(item.categoryId);
          cat = categoryMap.get(catId);
          if (!cat) {
            cat = catSummaries.find(
              (c) => c.name.toLowerCase() === String(item.categoryName || '').toLowerCase()
            ) || catSummaries[0];
            catId = cat?.id ?? 1;
          }
        }

        const requestedCcId = Number(item.creditCardId);
        const matchedCard =
          !isIncome && (String(item.paymentMethod || '').toUpperCase() === 'CREDIT_CARD' || requestedCcId > 0)
            ? cardMap.get(requestedCcId) || (creditCards.length === 1 ? creditCards[0] : undefined)
            : undefined;

        let bankId = Number(item.bankAccountId);
        let bank = bankMap.get(bankId);
        if (!bank) {
          bank = defaultBank;
          bankId = defaultBank.id;
        }

        const amt = roundMoney(Number(item.amount) || 0);
        const txDate = isValidDateStr(item.date) ? item.date : clientDate;
        const cardAvailable = matchedCard
          ? Math.max(0, roundMoney(matchedCard.credit_limit - matchedCard.current_outstanding))
          : 0;

        const trackerMap = new Map(activeTrackers.map((t) => [t.id, t]));
        const reqTrackerId = Number(item.trackerId);
        const matchedTracker = !isIncome && !isSettlement && trackerMap.has(reqTrackerId) ? trackerMap.get(reqTrackerId)! : null;

        const canonicalizeFriend = (rawName: string) => {
          const trimmed = rawName.trim();
          const hit = knownFriendsMap.get(trimmed.toLowerCase());
          return hit ? hit.name : trimmed;
        };

        const rawSplitMode = String(item.splitMode || 'NONE').toUpperCase();
        const isFriendPaidAi = !isIncome && !isSettlement && (rawSplitMode === 'FRIEND_PAID' || String(item.paymentMethod || '').toUpperCase() === 'FRIEND_PAID');
        const rawSplits = Array.isArray(item.splits)
          ? item.splits
              .map((sp: any) => ({
                person_name: canonicalizeFriend(String(sp?.personName || sp?.person_name || 'Friend')),
                split_amount: roundMoney(Number(sp?.amount || sp?.split_amount || 0)),
              }))
              .filter((sp: any) => sp.person_name && sp.split_amount > 0)
          : [];

        if (isSettlement) {
          const splitDir = String(item.splitDirection || 'RECEIVABLE').toUpperCase() === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
          const friendName = rawSplits[0]?.person_name || canonicalizeFriend(String(item.description || 'Friend'));
          return {
            id: `ai-item-${Date.now()}-${idx}`,
            type: 'settlement' as const,
            description: String(item.description || `Settlement with ${friendName}`).trim(),
            amount: amt,
            split_direction: splitDir,
            splits: [{ person_name: friendName, split_amount: amt }],
            notes: String(item.notes || '').trim(),
            payment_method: splitDir === 'PAYABLE' && matchedCard ? ('CREDIT_CARD' as const) : ('BANK' as const),
            bank_account_id: bankId,
            bank_name: bank ? bank.bank_name : 'Default',
            bank_balance: bank ? bank.current_balance : 0,
            credit_card_id: splitDir === 'PAYABLE' && matchedCard ? matchedCard.id : null,
            card_name: splitDir === 'PAYABLE' && matchedCard ? matchedCard.card_name : undefined,
            expense_date: txDate,
            month: txDate.slice(0, 7),
          };
        }

        const splitsTotal = roundMoney(rawSplits.reduce((s: number, sp: any) => s + sp.split_amount, 0));
        let finalSplitMode: SplitMode = 'NONE';
        let finalPersonalAmt = amt;
        let finalSplits = rawSplits;
        if (!isIncome && rawSplits.length > 0) {
          if (isFriendPaidAi) {
            finalSplitMode = 'FRIEND_PAID';
            finalPersonalAmt = amt;
            finalSplits = [{ person_name: rawSplits[0].person_name, split_amount: amt }];
          } else if (rawSplitMode === 'FOR_OTHERS' && Math.abs(splitsTotal - amt) <= 0.05) {
            finalSplitMode = 'FOR_OTHERS';
            finalPersonalAmt = 0;
          } else if (splitsTotal > 0 && splitsTotal <= amt + 0.05) {
            finalSplitMode = 'SPLIT';
            finalPersonalAmt = roundMoney(Math.max(0, amt - splitsTotal));
          } else {
            finalSplits = [];
          }
        }

        return {
          id: `ai-item-${Date.now()}-${idx}`,
          type: isIncome ? 'income' : 'expense',
          description: String(item.description || (isIncome ? item.source || 'Income' : 'Expense')).trim(),
          amount: amt,
          personal_amount: isIncome ? undefined : finalPersonalAmt,
          split_mode: isIncome ? undefined : finalSplitMode,
          splits: isIncome ? undefined : finalSplits,
          tracker_id: matchedTracker ? matchedTracker.id : null,
          tracker_name: matchedTracker ? matchedTracker.name : undefined,
          source: isIncome ? String(item.source || 'Salary').trim() : undefined,
          category_id: isIncome ? undefined : catId,
          category_name: isIncome ? undefined : (cat ? cat.name : 'Unknown'),
          category_remaining: isIncome ? undefined : (cat ? cat.remaining_balance : 0),
          subcategory: isIncome ? undefined : String(item.subcategory || '').trim(),
          notes: String(item.notes || '').trim(),
          payment_method: isFriendPaidAi ? 'FRIEND_PAID' : matchedCard ? 'CREDIT_CARD' : 'BANK',
          bank_account_id: bankId,
          bank_name: bank ? bank.bank_name : 'Default',
          bank_balance: bank ? bank.current_balance : 0,
          credit_card_id: !isFriendPaidAi && matchedCard ? matchedCard.id : null,
          card_name: !isFriendPaidAi && matchedCard ? matchedCard.card_name : undefined,
          card_available: !isFriendPaidAi && matchedCard ? cardAvailable : undefined,
          expense_date: txDate,
          month: txDate.slice(0, 7),
          is_over_budget: !isIncome && cat ? cat.remaining_balance < finalPersonalAmt : false,
          is_over_bank: !isIncome && !isFriendPaidAi
            ? matchedCard
              ? matchedCard.credit_limit > 0 && cardAvailable < amt
              : bank
              ? bank.current_balance < amt
              : false
            : false,
        };
      });

      res.json({ items: enrichedItems });
    } catch (err: any) {
      console.error('AI Parse error:', err);
      const msg = err?.message || 'Failed to parse expenses using Gemini AI.';
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message, message: err.message });
      } else if (err?.status === 402 || msg.includes('prepayment credits') || msg.includes('RESOURCE_EXHAUSTED')) {
        res.status(402).json({
          error: 'Your Gemini prepayment credits are depleted. Please generate a free API key in Google AI Studio (aistudio.google.com) in a new project or recharge your prepayment balance.',
          message: 'Your Gemini prepayment credits are depleted. Please generate a free API key in Google AI Studio (aistudio.google.com) in a new project or recharge your prepayment balance.',
        });
      } else if (err?.status === 400 || msg.includes('API_KEY_INVALID') || msg.includes('API key not valid')) {
        res.status(400).json({
          error: 'The provided Gemini API Key is invalid. Please check your key at aistudio.google.com.',
          message: 'The provided Gemini API Key is invalid. Please check your key at aistudio.google.com.',
        });
      } else {
        res.status(500).json({
          error: msg,
          message: msg,
        });
      }
    }
  });

  app.post('/api/ai/parse', requireAuth, (req, res) => {
    return (app as any)._router.handle({ ...req, url: '/api/ai/parse-expenses', method: 'POST' }, res);
  });

  app.put('/api/expenses/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const expenseId = Number(req.params.id);
      if (!Number.isInteger(expenseId) || expenseId <= 0) {
        throw new HttpError(400, 'Invalid expense ID.');
      }

      const expenseDate = req.body.expense_date;
      const month =
        typeof req.body.month === 'string' && isValidMonthStr(req.body.month)
          ? req.body.month
          : isValidDateStr(expenseDate)
          ? expenseDate.slice(0, 7)
          : '';
      const categoryId = Number(req.body.category_id);
      const subcategory = typeof req.body.subcategory === 'string' ? req.body.subcategory.trim() : '';
      const rawCardId = req.body.credit_card_id ? Number(req.body.credit_card_id) : 0;
      const rawBankId = req.body.bank_account_id ? Number(req.body.bank_account_id) : 0;
      const rawTrackerId = req.body.tracker_id ? Number(req.body.tracker_id) : 0;
      const trackerId = Number.isInteger(rawTrackerId) && rawTrackerId > 0 ? rawTrackerId : null;
      const rawPm = typeof req.body.payment_method === 'string' ? req.body.payment_method.toUpperCase() : '';
      const newAmount = parsePositiveAmount(req.body.amount, 'Expense amount');
      const splitSpec = normalizeExpenseSplitSpec({
        amount: newAmount,
        personalAmountRaw: req.body.personal_amount,
        splitModeRaw: req.body.split_mode ?? (rawPm === 'FRIEND_PAID' ? 'FRIEND_PAID' : 'NONE'),
        splitsRaw: req.body.splits,
      });
      const isFriendPaid = splitSpec.splitMode === 'FRIEND_PAID' || rawPm === 'FRIEND_PAID';
      const useCard = !isFriendPaid && Number.isInteger(rawCardId) && rawCardId > 0;
      const newBankId = isFriendPaid || useCard ? null : rawBankId;
      const newCardId = !isFriendPaid && useCard ? rawCardId : null;
      const description = typeof req.body.description === 'string' ? req.body.description.trim() : '';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!isValidDateStr(expenseDate)) {
        throw new HttpError(400, 'Expense date must be in YYYY-MM-DD format.');
      }
      if (!isValidMonthStr(month)) {
        throw new HttpError(400, 'Month must be in YYYY-MM format.');
      }
      if (!Number.isInteger(categoryId) || categoryId <= 0) {
        throw new HttpError(400, 'Please select a valid category.');
      }
      if (!isFriendPaid && !useCard && (!Number.isInteger(rawBankId) || rawBankId <= 0)) {
        throw new HttpError(400, 'Please select a valid bank account or credit card.');
      }
      if (!description) {
        throw new HttpError(400, 'Expense description is required.');
      }

      await db.transaction(async () => {
        const oldExpense = (await db
          .prepare(`SELECT * FROM expense_transactions WHERE id = ? AND user_id = ?`)
          .get(expenseId, userId)) as ExpenseRow | undefined;
        if (!oldExpense) {
          throw new HttpError(404, 'Expense transaction not found.');
        }

        const catBalance = await getCategoryBalance(db, userId, categoryId);
        if (!catBalance) {
          throw new HttpError(404, 'Selected category not found.');
        }
        if (trackerId) {
          const trackerRow = await db
            .prepare(`SELECT id FROM expense_trackers WHERE id = ? AND user_id = ?`)
            .get(trackerId, userId);
          if (!trackerRow) {
            throw new HttpError(404, 'Selected tracker not found.');
          }
        }

        const existingSplits = (await db
          .prepare(`SELECT * FROM expense_splits WHERE expense_id = ? AND user_id = ?`)
          .all(expenseId, userId)) as Array<{ id: number; settled_amount: number }>;
        const hasSettled = existingSplits.some((s) => Number(s.settled_amount || 0) > 0);
        if (hasSettled && req.body.splits !== undefined) {
          throw new HttpError(
            400,
            'This expense has split settlements already recorded. Reverse the settlements first before changing split amounts.'
          );
        }

        const now = new Date().toISOString();

        // 1) Revert old balance impact first
        if (oldExpense.credit_card_id) {
          const oldCard = (await db
            .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
            .get(oldExpense.credit_card_id, userId)) as CreditCardRow | undefined;
          if (oldCard) {
            await db
              .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
              .run(
                Math.max(0, roundMoney(oldCard.current_outstanding - oldExpense.amount)),
                now,
                oldExpense.credit_card_id,
                userId
              );
          }
        } else if (oldExpense.bank_account_id) {
          const oldBank = (await db
            .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
            .get(oldExpense.bank_account_id, userId)) as BankAccountRow | undefined;
          if (oldBank) {
            await db
              .prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
              .run(roundMoney(oldBank.current_balance + oldExpense.amount), now, oldExpense.bank_account_id, userId);
          }
        }

        // 2) Validate and apply new account/card balance impact
        let accountLabel = isFriendPaid ? `Paid by ${splitSpec.splits[0]?.person_name || 'Friend'}` : '';
        if (!isFriendPaid && useCard && newCardId) {
          const newCard = (await db
            .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
            .get(newCardId, userId)) as CreditCardRow | undefined;
          if (!newCard) {
            throw new HttpError(404, 'Selected credit card not found.');
          }
          const availableCredit = roundMoney(newCard.credit_limit - newCard.current_outstanding);
          if (newCard.credit_limit > 0 && availableCredit < newAmount) {
            throw new HttpError(
              400,
              `Exceeds available credit limit on "${newCard.card_name}". Available: ${formatINR(Math.max(0, availableCredit))}, Required: ${formatINR(newAmount)}.`
            );
          }
          await db
            .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
            .run(roundMoney(newCard.current_outstanding + newAmount), now, newCardId, userId);
          accountLabel = newCard.card_name;
        } else if (!isFriendPaid && newBankId) {
          const newBank = (await db
            .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
            .get(newBankId, userId)) as BankAccountRow | undefined;
          if (!newBank) {
            throw new HttpError(404, 'Selected bank account not found.');
          }
          if (newBank.current_balance < newAmount) {
            throw new HttpError(
              400,
              `Insufficient bank balance in "${newBank.bank_name}". Available: ${formatINR(newBank.current_balance)}, Required: ${formatINR(newAmount)}.`
            );
          }
          await db
            .prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
            .run(roundMoney(newBank.current_balance - newAmount), now, newBankId, userId);
          accountLabel = newBank.bank_name;
        }

        const effectivePersonal =
          req.body.splits !== undefined || req.body.split_mode !== undefined
            ? splitSpec.personalAmount
            : oldExpense.personal_amount !== null && oldExpense.personal_amount !== undefined && existingSplits.length === 0
            ? newAmount
            : oldExpense.personal_amount ?? newAmount;
        const effectiveSplitMode =
          req.body.splits !== undefined || req.body.split_mode !== undefined
            ? splitSpec.splitMode
            : oldExpense.split_mode || 'NONE';
        const effectiveTrackerId =
          req.body.tracker_id !== undefined ? trackerId : oldExpense.tracker_id ?? null;

        await db.prepare(
          `UPDATE expense_transactions
           SET expense_date = ?, month = ?, category_id = ?, subcategory = ?, amount = ?, personal_amount = ?, split_mode = ?, tracker_id = ?, bank_account_id = ?, credit_card_id = ?, payment_method = ?, description = ?, notes = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        ).run(
          expenseDate,
          month,
          categoryId,
          subcategory,
          newAmount,
          effectivePersonal,
          effectiveSplitMode,
          effectiveTrackerId,
          newBankId,
          newCardId,
          isFriendPaid ? 'FRIEND_PAID' : useCard ? 'CREDIT_CARD' : 'BANK',
          description,
          notes,
          now,
          expenseId,
          userId
        );

        if (req.body.splits !== undefined || req.body.split_mode !== undefined) {
          await db
            .prepare(`DELETE FROM expense_splits WHERE expense_id = ? AND user_id = ?`)
            .run(expenseId, userId);
          if (splitSpec.splits.length > 0 && splitSpec.direction) {
            const insSplit = db.prepare(
              `INSERT INTO expense_splits (user_id, expense_id, direction, person_name, split_amount, settled_amount, status, notes, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, 0, 'PENDING', ?, ?, ?)`
            );
            for (const sp of splitSpec.splits) {
              await insSplit.run(
                userId,
                expenseId,
                splitSpec.direction,
                sp.person_name,
                sp.split_amount,
                sp.notes,
                now,
                now
              );
            }
          }
        }

        await db.prepare(
          `DELETE FROM transaction_ledger WHERE ref_table = 'expense_transactions' AND ref_id = ? AND user_id = ?`
        ).run(expenseId, userId);
        await db.prepare(
          `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'EXPENSE', 'expense_transactions', ?, ?, ?, ?, ?, ?, ?, 'DEBIT', ?, ?)`
        ).run(
          userId,
          expenseId,
          oldExpense.tx_code,
          expenseDate,
          month,
          newBankId,
          categoryId,
          newAmount,
          `${catBalance.name}: ${description} (${accountLabel})`,
          now
        );

        const updatedExpense = await db
          .prepare(`SELECT * FROM expense_transactions WHERE id = ? AND user_id = ?`)
          .get(expenseId, userId);

        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'EXPENSE', ?, ?, 'EDIT', ?, ?, ?)`
        ).run(
          userId,
          expenseId,
          oldExpense.tx_code,
          JSON.stringify(oldExpense),
          JSON.stringify(updatedExpense),
          now
        );
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to update expense transaction.' });
      }
    }
  });

  app.delete('/api/expenses/:id', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const expenseId = Number(req.params.id);
      if (!Number.isInteger(expenseId) || expenseId <= 0) {
        throw new HttpError(400, 'Invalid expense ID.');
      }

      await db.transaction(async () => {
        const oldExpense = (await db
          .prepare(`SELECT * FROM expense_transactions WHERE id = ? AND user_id = ?`)
          .get(expenseId, userId)) as ExpenseRow | undefined;
        if (!oldExpense) {
          throw new HttpError(404, 'Expense transaction not found.');
        }

        const now = new Date().toISOString();

        const settledRows = (await db
          .prepare(
            `SELECT st.* FROM split_settlements st
             JOIN expense_splits s ON s.id = st.split_id
             WHERE s.expense_id = ? AND st.user_id = ?`
          )
          .all(expenseId, userId)) as Array<any>;

        if (settledRows.length > 0) {
          if (req.query.reverseSettlements !== 'true') {
            throw new HttpError(
              400,
              'This expense has split settlements recorded. Reverse the settlements first before deleting.'
            );
          }
          for (const st of settledRows) {
            if (st.payment_method === 'BANK' && st.bank_account_id) {
              const stBank = (await db
                .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
                .get(Number(st.bank_account_id), userId)) as BankAccountRow | undefined;
              if (stBank) {
                const adj =
                  st.direction === 'PAYABLE'
                    ? roundMoney(stBank.current_balance + Number(st.amount))
                    : roundMoney(stBank.current_balance - Number(st.amount));
                await db
                  .prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
                  .run(adj, now, Number(st.bank_account_id), userId);
              }
            } else if (st.payment_method === 'CREDIT_CARD' && st.credit_card_id) {
              const stCard = (await db
                .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
                .get(Number(st.credit_card_id), userId)) as CreditCardRow | undefined;
              if (stCard) {
                await db
                  .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
                  .run(
                    Math.max(0, roundMoney(stCard.current_outstanding - Number(st.amount))),
                    now,
                    Number(st.credit_card_id),
                    userId
                  );
              }
            }
            await db
              .prepare(`DELETE FROM transaction_ledger WHERE ref_table = 'split_settlements' AND ref_id = ? AND user_id = ?`)
              .run(Number(st.id), userId);
            await db
              .prepare(`DELETE FROM split_settlements WHERE id = ? AND user_id = ?`)
              .run(Number(st.id), userId);
          }
        }

        if (oldExpense.credit_card_id) {
          const card = (await db
            .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
            .get(oldExpense.credit_card_id, userId)) as CreditCardRow | undefined;
          if (card) {
            await db
              .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
              .run(
                Math.max(0, roundMoney(card.current_outstanding - oldExpense.amount)),
                now,
                oldExpense.credit_card_id,
                userId
              );
          }
        } else if (oldExpense.bank_account_id) {
          const bank = (await db
            .prepare(`SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`)
            .get(oldExpense.bank_account_id, userId)) as BankAccountRow | undefined;
          if (bank) {
            const refundedBal = roundMoney(bank.current_balance + oldExpense.amount);
            await db.prepare(
              `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`
            ).run(refundedBal, now, oldExpense.bank_account_id, userId);
          }
        }

        await db.prepare(`DELETE FROM expense_splits WHERE expense_id = ? AND user_id = ?`).run(
          expenseId,
          userId
        );

        await db.prepare(
          `DELETE FROM transaction_ledger WHERE ref_table = 'expense_transactions' AND ref_id = ? AND user_id = ?`
        ).run(expenseId, userId);
        await db.prepare(`DELETE FROM expense_transactions WHERE id = ? AND user_id = ?`).run(
          expenseId,
          userId
        );

        await db.prepare(
          `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
           VALUES (?, 'EXPENSE', ?, ?, 'DELETE', ?, NULL, ?)`
        ).run(userId, expenseId, oldExpense.tx_code, JSON.stringify(oldExpense), now);
      });

      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to delete expense transaction.' });
      }
    }
  });

  // Transaction History + Audit Logs
  app.get('/api/transactions', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const result = await getTransactionsWithMonths(
        db,
        userId,
        {
          type: typeof req.query.type === 'string' ? req.query.type : 'all',
          month: typeof req.query.month === 'string' ? req.query.month : '',
          startDate: typeof req.query.startDate === 'string' ? req.query.startDate : '',
          endDate: typeof req.query.endDate === 'string' ? req.query.endDate : '',
          bankId: typeof req.query.bankId === 'string' ? req.query.bankId : '',
          cardId: typeof req.query.cardId === 'string' ? req.query.cardId : '',
          paymentMode: typeof req.query.paymentMode === 'string' ? req.query.paymentMode : 'all',
          categoryId: typeof req.query.categoryId === 'string' ? req.query.categoryId : '',
          trackerId: typeof req.query.trackerId === 'string' ? req.query.trackerId : '',
          search: typeof req.query.search === 'string' ? req.query.search : '',
        },
        true
      );

      res.json(result);
    } catch (err: any) {
      console.error('Transactions fetch error:', err);
      res.status(500).json({ error: err?.message || 'Failed to fetch transactions.' });
    }
  });

  app.get('/api/audit-logs', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const userId = req.user!.id;
    const rows = (await db
      .prepare(
        `SELECT * FROM audit_logs WHERE user_id = ? ORDER BY timestamp DESC, id DESC LIMIT 200`
      )
      .all(userId)) as Array<{
      id: number;
      entity_type: string;
      entity_id: number;
      tx_code: string | null;
      action: string;
      original_values: string;
      changed_values: string | null;
      timestamp: string;
    }>;

    res.json({
      logs: rows.map((r) => ({
        ...r,
        original_values: JSON.parse(r.original_values),
        changed_values: r.changed_values ? JSON.parse(r.changed_values) : null,
      })),
    });
  });

  // Monthly Reports
  app.get('/api/reports/monthly', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const monthParam = typeof req.query.month === 'string' ? req.query.month.trim() : '';

      let availableMonths: string[] = [];
      let requestedMonth = monthParam;

      if (!requestedMonth) {
        const monthsRows = (await db
          .prepare(
            `
            SELECT DISTINCT month FROM income_transactions WHERE user_id = ?
            UNION
            SELECT DISTINCT month FROM expense_transactions WHERE user_id = ?
            ORDER BY month DESC
          `
          )
          .all(userId, userId)) as Array<{ month: string }>;
        availableMonths = monthsRows.map((m) => m.month);
        requestedMonth = availableMonths[0] || new Date().toISOString().slice(0, 7);
      }

      const isAll = requestedMonth === 'all';
      const hasPeriod = !isAll && isValidMonthStr(requestedMonth);

      let prevMonth = '';
      if (hasPeriod) {
        const [yearStr, monthNumStr] = requestedMonth.split('-');
        const y = Number(yearStr);
        const m = Number(monthNumStr);
        const prevDate = new Date(Date.UTC(y, m - 2, 1));
        prevMonth = prevDate.toISOString().slice(0, 7);
      }

      const stmts: Array<{ sql: string; args?: any[] }> = [
        // 0: incomeSummaryRaw (totalIncome + unallocatedIncome)
        isAll
          ? {
              sql: `SELECT COALESCE(SUM(total_amount), 0) AS totalIncome, COALESCE(SUM(unallocated_amount), 0) AS unallocatedIncome FROM income_transactions WHERE user_id = ?`,
              args: [userId],
            }
          : {
              sql: `SELECT COALESCE(SUM(total_amount), 0) AS totalIncome, COALESCE(SUM(unallocated_amount), 0) AS unallocatedIncome FROM income_transactions WHERE user_id = ? AND month = ?`,
              args: [userId, requestedMonth],
            },
        // 1: raw categories
        {
          sql: `SELECT id, name, is_default, COALESCE(notes, '') AS notes, COALESCE(monthly_budget, 0) AS monthly_budget, created_at FROM categories WHERE user_id = ? ORDER BY is_default DESC, id ASC`,
          args: [userId],
        },
        // 2: allocRows by category
        {
          sql: `SELECT ia.category_id, SUM(ia.amount) AS total FROM income_allocations ia JOIN categories c ON c.id = ia.category_id WHERE c.user_id = ? GROUP BY ia.category_id`,
          args: [userId],
        },
        // 3: spentRows by category (personal share)
        {
          sql: `SELECT category_id, SUM(COALESCE(personal_amount, amount)) AS total FROM expense_transactions WHERE user_id = ? GROUP BY category_id`,
          args: [userId],
        },
        // 4: bankAccounts
        {
          sql: `SELECT id, bank_name, COALESCE(nickname, '') AS nickname, current_balance FROM bank_accounts WHERE user_id = ? ORDER BY id ASC`,
          args: [userId],
        },
        // 5: bankInflows
        {
          sql: `SELECT bank_account_id, COALESCE(SUM(total_amount), 0) AS inflow FROM income_transactions WHERE user_id = ? ${isAll ? '' : 'AND month = ?'} GROUP BY bank_account_id`,
          args: isAll ? [userId] : [userId, requestedMonth],
        },
        // 6: bankOutflows
        {
          sql: `SELECT bank_account_id, COALESCE(SUM(amount), 0) AS outflow FROM expense_transactions WHERE user_id = ? ${isAll ? '' : 'AND month = ?'} GROUP BY bank_account_id`,
          args: isAll ? [userId] : [userId, requestedMonth],
        },
        // 7: incByMonthRows (also gives availableMonths & monthly trend)
        {
          sql: `SELECT month, COALESCE(SUM(total_amount), 0) AS val FROM income_transactions WHERE user_id = ? GROUP BY month`,
          args: [userId],
        },
        // 8: expByMonthRows (personal share)
        {
          sql: `SELECT month, COALESCE(SUM(COALESCE(personal_amount, amount)), 0) AS val FROM expense_transactions WHERE user_id = ? GROUP BY month`,
          args: [userId],
        },
      ];

      let periodSpentIdx = -1;
      if (hasPeriod) {
        periodSpentIdx = stmts.length;
        stmts.push({
          sql: `SELECT category_id, SUM(COALESCE(personal_amount, amount)) AS total FROM expense_transactions WHERE user_id = ? AND month = ? GROUP BY category_id`,
          args: [userId, requestedMonth],
        });
      }

      const ccPrep = buildCreditCardBatchStatements(
        userId,
        isAll ? getIstTodayIso().slice(0, 7) : requestedMonth
      );
      const ccStartIdx = stmts.length;
      stmts.push(...ccPrep.stmts);

      const pmIdx = stmts.length;
      stmts.push({
        sql: `SELECT CASE
                       WHEN payment_method = 'FRIEND_PAID' OR split_mode = 'FRIEND_PAID' THEN 2
                       WHEN credit_card_id IS NOT NULL THEN 1
                       ELSE 0
                     END AS is_card,
                     COALESCE(SUM(COALESCE(personal_amount, amount)), 0) AS total,
                     COUNT(*) AS cnt
              FROM expense_transactions
              WHERE user_id = ? ${isAll ? '' : 'AND month = ?'}
              GROUP BY CASE
                       WHEN payment_method = 'FRIEND_PAID' OR split_mode = 'FRIEND_PAID' THEN 2
                       WHEN credit_card_id IS NOT NULL THEN 1
                       ELSE 0
                     END`,
        args: isAll ? [userId] : [userId, requestedMonth],
      });

      const cardSpentIdx = stmts.length;
      stmts.push({
        sql: `SELECT credit_card_id, COALESCE(SUM(amount), 0) AS spent
              FROM expense_transactions
              WHERE user_id = ? AND credit_card_id IS NOT NULL ${isAll ? '' : 'AND month = ?'}
              GROUP BY credit_card_id`,
        args: isAll ? [userId] : [userId, requestedMonth],
      });

      const cardPaidIdx = stmts.length;
      stmts.push({
        sql: `SELECT card_id, COALESCE(SUM(amount), 0) AS paid
              FROM credit_card_payments
              WHERE user_id = ? ${isAll ? '' : 'AND month = ?'}
              GROUP BY card_id`,
        args: isAll ? [userId] : [userId, requestedMonth],
      });

      const bankBillPayIdx = stmts.length;
      stmts.push({
        sql: `SELECT from_bank_id AS bank_account_id, COALESCE(SUM(amount), 0) AS bill_paid
              FROM credit_card_payments
              WHERE user_id = ? ${isAll ? '' : 'AND month = ?'}
              GROUP BY from_bank_id`,
        args: isAll ? [userId] : [userId, requestedMonth],
      });

      const topExpIdx = stmts.length;
      stmts.push({
        sql: `SELECT e.id, e.tx_code, e.description, COALESCE(e.subcategory, '') AS subcategory,
                     COALESCE(e.personal_amount, e.amount) AS amount, e.expense_date, c.name AS category_name,
                     COALESCE(b.bank_name, '') AS bank_name,
                     COALESCE(cc.card_name, '') AS card_name,
                     COALESCE(cc.last4, '') AS card_last4,
                     e.credit_card_id
              FROM expense_transactions e
              JOIN categories c ON c.id = e.category_id
              LEFT JOIN bank_accounts b ON b.id = e.bank_account_id
              LEFT JOIN credit_cards cc ON cc.id = e.credit_card_id
              WHERE e.user_id = ? ${isAll ? '' : 'AND e.month = ?'}
              ORDER BY COALESCE(e.personal_amount, e.amount) DESC, e.expense_date DESC, e.id DESC
              LIMIT 5`,
        args: isAll ? [userId] : [userId, requestedMonth],
      });

      const trackerPeriodIdx = stmts.length;
      stmts.push({
        sql: `SELECT t.id, t.name, t.kind, t.status, t.budget_amount,
                     COALESCE(SUM(COALESCE(e.personal_amount, e.amount)), 0) AS spent_in_period,
                     COALESCE(SUM(e.amount), 0) AS total_paid_in_period,
                     COUNT(e.id) AS expense_count
              FROM expense_trackers t
              JOIN expense_transactions e ON e.tracker_id = t.id AND e.user_id = t.user_id
              WHERE t.user_id = ? ${isAll ? '' : 'AND e.month = ?'}
              GROUP BY t.id
              ORDER BY spent_in_period DESC`,
        args: isAll ? [userId] : [userId, requestedMonth],
      });

      const results = await db.readBatch(stmts);

      const incomeSummary = (results[0]?.[0] || { totalIncome: 0, unallocatedIncome: 0 }) as {
        totalIncome: number;
        unallocatedIncome: number;
      };
      const rawCats = results[1] || [];
      const allocRowsByCat = (results[2] || []) as Array<{ category_id: number; total: number }>;
      const spentRowsByCat = (results[3] || []) as Array<{ category_id: number; total: number }>;
      const bankAccounts = (results[4] || []) as Array<{
        id: number;
        bank_name: string;
        nickname: string;
        current_balance: number;
      }>;
      const bankInflows = (results[5] || []) as Array<{ bank_account_id: number; inflow: number }>;
      const bankOutflows = (results[6] || []) as Array<{ bank_account_id: number; outflow: number }>;
      const incByMonthRows = (results[7] || []) as Array<{ month: string; val: number }>;
      const expByMonthRows = (results[8] || []) as Array<{ month: string; val: number }>;
      const periodSpentRows = hasPeriod && periodSpentIdx >= 0
        ? ((results[periodSpentIdx] || []) as Array<{ category_id: number; total: number }>)
        : [];
      const cardData = hydrateCreditCardData(
        results.slice(ccStartIdx, ccStartIdx + ccPrep.stmts.length),
        ccPrep.refDateIso
      );
      const pmRows = (results[pmIdx] || []) as Array<{ is_card: number; total: number; cnt: number }>;
      const cardSpentRows = (results[cardSpentIdx] || []) as Array<{ credit_card_id: number; spent: number }>;
      const cardPaidRows = (results[cardPaidIdx] || []) as Array<{ card_id: number; paid: number }>;
      const bankBillPayRows = (results[bankBillPayIdx] || []) as Array<{ bank_account_id: number; bill_paid: number }>;
      const topExpenses = (results[topExpIdx] || []) as Array<{
        id: number;
        tx_code: string;
        description: string;
        subcategory: string;
        amount: number;
        expense_date: string;
        category_name: string;
        bank_name: string;
        card_name: string;
        card_last4: string;
        credit_card_id: number | null;
      }>;

      const catSummaries = buildCategorySummaries(
        rawCats,
        allocRowsByCat,
        spentRowsByCat,
        periodSpentRows,
        hasPeriod
      );

      const incMap = new Map<string, number>();
      for (const r of incByMonthRows) incMap.set(r.month, r.val);
      const expMap = new Map<string, number>();
      for (const r of expByMonthRows) expMap.set(r.month, r.val);

      if (availableMonths.length === 0) {
        availableMonths = Array.from(new Set([...incMap.keys(), ...expMap.keys()])).sort().reverse();
      }

      const totalExpenses = isAll
        ? Array.from(expMap.values()).reduce((s, v) => s + v, 0)
        : expMap.get(requestedMonth) || 0;
      const expenseSummary = { totalExpenses };
      const prevExp = prevMonth ? expMap.get(prevMonth) || 0 : 0;

      const bankInflowMap = new Map<number, number>(bankInflows.map((r) => [r.bank_account_id, r.inflow]));
      const bankOutflowMap = new Map<number, number>(bankOutflows.map((r) => [r.bank_account_id, r.outflow]));
      const bankBillPayMap = new Map<number, number>(bankBillPayRows.map((r) => [r.bank_account_id, r.bill_paid]));

      const bankBreakdown = bankAccounts.map((b) => {
        const directExp = roundMoney(bankOutflowMap.get(b.id) || 0);
        const billPaid = roundMoney(bankBillPayMap.get(b.id) || 0);
        return {
          id: b.id,
          bank_name: b.bank_name,
          nickname: b.nickname,
          current_balance: roundMoney(b.current_balance),
          inflow_in_period: roundMoney(bankInflowMap.get(b.id) || 0),
          outflow_in_period: roundMoney(directExp + billPaid),
          direct_expense_in_period: directExp,
          card_bill_paid_in_period: billPaid,
        };
      });

      const categoryBreakdown = catSummaries
        .map((c) => ({
          id: c.id,
          name: c.name,
          allocated_in_period: roundMoney(c.allocated_amount || 0),
          spent_in_period: roundMoney(c.spent_in_period || 0),
          cumulative_remaining: roundMoney(c.remaining_balance || 0),
          monthly_budget: roundMoney(c.monthly_budget || 0),
        }))
        .sort((a, b) => b.spent_in_period - a.spent_in_period || b.monthly_budget - a.monthly_budget);

      const budgetedCats = categoryBreakdown.filter((c) => (c.monthly_budget || 0) > 0);
      let onTrackCount = 0;
      let nearLimitCount = 0;
      let overBudgetCount = 0;
      let totalMonthlyBudget = 0;
      let totalCappedSpent = 0;
      for (const c of budgetedCats) {
        totalMonthlyBudget += c.monthly_budget;
        totalCappedSpent += c.spent_in_period;
        const pct = c.monthly_budget > 0 ? (c.spent_in_period / c.monthly_budget) * 100 : 0;
        if (c.spent_in_period > c.monthly_budget) overBudgetCount += 1;
        else if (pct >= 80) nearLimitCount += 1;
        else onTrackCount += 1;
      }
      totalMonthlyBudget = roundMoney(totalMonthlyBudget);
      totalCappedSpent = roundMoney(totalCappedSpent);

      const totalAllocated = roundMoney(incomeSummary.totalIncome - incomeSummary.unallocatedIncome);

      const monthlyTrend = availableMonths
        .slice()
        .reverse()
        .map((m) => {
          const inc = incMap.get(m) || 0;
          const exp = expMap.get(m) || 0;
          return {
            month: m,
            income: roundMoney(inc),
            expenses: roundMoney(exp),
            net: roundMoney(inc - exp),
          };
        });

      const fmtMonthText = (ym: string, short = false): string => {
        if (!/^\d{4}-\d{2}$/.test(ym)) return ym;
        const [yy, mm] = ym.split('-').map(Number);
        const d = new Date(Date.UTC(yy, mm - 1, 1));
        return d.toLocaleDateString('en-IN', {
          month: short ? 'short' : 'long',
          year: 'numeric',
          timeZone: 'UTC',
        });
      };

      const todayIst = getIstTodayIso();
      const currentMonthKey = todayIst.slice(0, 7);
      let avgDailySpend = 0;
      let projectedMonthSpend = 0;
      let elapsedDays = 0;
      let daysInMonth = 0;
      let isCurrentMonth = false;
      const monthsTracked = Math.max(1, availableMonths.length);
      const avgMonthlySpend = roundMoney(
        Array.from(expMap.values()).reduce((s, v) => s + v, 0) / monthsTracked
      );

      if (hasPeriod) {
        const [ry, rm] = requestedMonth.split('-').map(Number);
        daysInMonth = new Date(Date.UTC(ry, rm, 0)).getUTCDate();
        isCurrentMonth = requestedMonth === currentMonthKey;
        if (isCurrentMonth) {
          elapsedDays = Math.max(1, Math.min(daysInMonth, Number(todayIst.slice(8, 10))));
        } else if (requestedMonth < currentMonthKey) {
          elapsedDays = daysInMonth;
        } else {
          elapsedDays = 1;
        }
        avgDailySpend = roundMoney(expenseSummary.totalExpenses / elapsedDays);
        projectedMonthSpend = isCurrentMonth
          ? roundMoney(avgDailySpend * daysInMonth)
          : roundMoney(expenseSummary.totalExpenses);
      }

      // Month-over-Month OR All-Time Insights
      let insights: any = null;
      const topCat = categoryBreakdown.find((c) => c.spent_in_period > 0);
      const topCatName = topCat ? topCat.name : 'None';
      const topCatAmount = topCat ? roundMoney(topCat.spent_in_period) : 0;
      const currentExpenses = roundMoney(expenseSummary.totalExpenses);
      const currentIncome = roundMoney(incomeSummary.totalIncome);
      const topCatPct =
        currentExpenses > 0 ? Math.round((topCatAmount / currentExpenses) * 100) : 0;
      const savingsRate =
        currentIncome > 0
          ? Math.round(((currentIncome - currentExpenses) / currentIncome) * 100)
          : 0;

      if (!isAll && isValidMonthStr(requestedMonth)) {
        const expenseDiff = roundMoney(currentExpenses - prevExp);
        const expenseDiffPct =
          prevExp > 0 ? Math.round(((currentExpenses - prevExp) / prevExp) * 100) : 0;
        const reqLabel = fmtMonthText(requestedMonth, false);
        const prevLabel = fmtMonthText(prevMonth, true);

        let summaryText = '';
        if (currentExpenses === 0) {
          summaryText = `No expenses recorded for ${reqLabel}.`;
        } else if (prevExp === 0) {
          summaryText = `You spent ${formatINR(currentExpenses)} in ${reqLabel}. Top category: "${topCatName}" (${topCatPct}% of spend).`;
        } else if (expenseDiff < 0) {
          summaryText = `Great job! You spent ${formatINR(Math.abs(expenseDiff))} less (${Math.abs(expenseDiffPct)}% lower) than ${prevLabel}.`;
        } else if (expenseDiff > 0) {
          summaryText = `Spending increased by ${formatINR(expenseDiff)} (+${expenseDiffPct}%) vs ${prevLabel}. Top category: "${topCatName}" (${formatINR(topCatAmount)}).`;
        } else {
          summaryText = `Spending matched ${prevLabel} at ${formatINR(currentExpenses)}.`;
        }

        insights = {
          isAllTime: false,
          prevMonth,
          prevMonthLabel: prevLabel,
          prevExpenses: roundMoney(prevExp),
          expenseDiff,
          expenseDiffPct,
          topCategoryName: topCatName,
          topCategoryAmount: topCatAmount,
          topCategoryPct: topCatPct,
          savingsRate,
          summaryText,
        };
      } else if (isAll) {
        const highestSpendRow =
          monthlyTrend.length > 0
            ? monthlyTrend.reduce((best, cur) => (cur.expenses > best.expenses ? cur : best), monthlyTrend[0])
            : null;
        const bestSavingsRow =
          monthlyTrend.length > 0
            ? monthlyTrend.reduce((best, cur) => (cur.net > best.net ? cur : best), monthlyTrend[0])
            : null;

        insights = {
          isAllTime: true,
          prevMonth: '',
          prevMonthLabel: '',
          prevExpenses: 0,
          expenseDiff: 0,
          expenseDiffPct: 0,
          topCategoryName: topCatName,
          topCategoryAmount: topCatAmount,
          topCategoryPct: topCatPct,
          savingsRate,
          monthsTracked: availableMonths.length,
          avgMonthlySpend,
          highestSpendMonth:
            highestSpendRow && highestSpendRow.expenses > 0
              ? {
                  month: highestSpendRow.month,
                  label: fmtMonthText(highestSpendRow.month, true),
                  amount: highestSpendRow.expenses,
                }
              : null,
          bestSavingsMonth:
            bestSavingsRow
              ? {
                  month: bestSavingsRow.month,
                  label: fmtMonthText(bestSavingsRow.month, true),
                  net: bestSavingsRow.net,
                }
              : null,
          summaryText:
            availableMonths.length === 0
              ? 'No transactions recorded yet.'
              : `Across ${availableMonths.length} active month${availableMonths.length === 1 ? '' : 's'}, your average monthly spend is ${formatINR(avgMonthlySpend)} with a ${savingsRate}% overall savings rate.`,
        };
      }

      const bankPm = pmRows.find((r) => Number(r.is_card) === 0);
      const cardPm = pmRows.find((r) => Number(r.is_card) === 1);
      const friendPm = pmRows.find((r) => Number(r.is_card) === 2);
      const trackerPeriodRows = (results[trackerPeriodIdx] || []) as any[];
      const cardSpentMap = new Map(cardSpentRows.map((r) => [Number(r.credit_card_id), roundMoney(Number(r.spent || 0))]));
      const cardPaidMap = new Map(cardPaidRows.map((r) => [Number(r.card_id), roundMoney(Number(r.paid || 0))]));

      res.json({
        selectedMonth: requestedMonth,
        availableMonths,
        summary: {
          totalIncome: roundMoney(incomeSummary.totalIncome),
          totalAllocated,
          unallocatedIncome: roundMoney(incomeSummary.unallocatedIncome),
          totalExpenses: roundMoney(expenseSummary.totalExpenses),
          netSavings: roundMoney(incomeSummary.totalIncome - expenseSummary.totalExpenses),
          totalMonthlyBudget,
          avgDailySpend,
          projectedMonthSpend,
          elapsedDays,
          daysInMonth,
          isCurrentMonth,
          avgMonthlySpend,
        },
        budgetSummary: {
          cappedCount: budgetedCats.length,
          onTrackCount,
          nearLimitCount,
          overBudgetCount,
          totalMonthlyBudget,
          totalCappedSpent,
        },
        insights,
        categoryBreakdown,
        bankBreakdown,
        monthlyTrend,
        topExpenses: topExpenses.map((e) => ({
          ...e,
          amount: roundMoney(e.amount),
        })),
        paymentModeBreakdown: {
          bankAndCash: roundMoney(Number(bankPm?.total || 0)),
          creditCard: roundMoney(Number(cardPm?.total || 0)),
          paidByFriend: roundMoney(Number(friendPm?.total || 0)),
          bankCount: Number(bankPm?.cnt || 0),
          cardCount: Number(cardPm?.cnt || 0),
          friendPaidCount: Number(friendPm?.cnt || 0),
        },
        trackerBreakdown: trackerPeriodRows.map((t) => ({
          id: Number(t.id),
          name: String(t.name),
          kind: t.kind,
          status: t.status,
          budget_amount: roundMoney(Number(t.budget_amount || 0)),
          spent_in_period: roundMoney(Number(t.spent_in_period || 0)),
          total_paid_in_period: roundMoney(Number(t.total_paid_in_period || 0)),
          expense_count: Number(t.expense_count || 0),
        })),
        creditCardBreakdown: cardData.creditCards.map((c) => ({
          id: c.id,
          card_name: c.card_name,
          last4: c.last4,
          spent_in_period: cardSpentMap.get(c.id) || 0,
          paid_in_period: cardPaidMap.get(c.id) || 0,
          current_outstanding: c.current_outstanding,
          credit_limit: c.credit_limit,
        })),
      });
    } catch (err) {
      console.error('Monthly report generation error:', err);
      res.status(500).json({ error: 'Failed to generate monthly report.' });
    }
  });

  // CSV Exports
  app.get('/api/export/csv', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const userId = req.user!.id;
    const scope = typeof req.query.scope === 'string' ? req.query.scope : 'transactions';
    const month = typeof req.query.month === 'string' ? req.query.month : '';

    if (scope === 'categories') {
      const cats = await getCategorySummaries(db, userId);
      const headers = ['ID', 'Category', 'Type', 'Allocated (INR)', 'Spent (INR)', 'Remaining (INR)', 'Notes'];
      const lines = [
        headers.join(','),
        ...cats.map((c) =>
          [
            c.id,
            csvEscape(c.name),
            c.is_default ? 'Default' : 'Custom',
            c.allocated_amount.toFixed(2),
            c.spent_amount.toFixed(2),
            c.remaining_balance.toFixed(2),
            csvEscape(c.notes),
          ].join(',')
        ),
      ];
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="rupeeledger-categories.csv"');
      res.send(lines.join('\n'));
      return;
    }

    const txs = await getUnifiedTransactions(db, userId, { month: month || 'all' });
    const headers = [
      'Transaction ID',
      'Type',
      'Date',
      'Month',
      'Bank Account',
      'Source / Category',
      'Subcategory / Allocations',
      'Amount (INR)',
      'Unallocated (INR)',
      'Description',
      'Notes',
    ];

    const lines = [
      headers.join(','),
      ...txs.map((t) =>
        [
          csvEscape(t.tx_code),
          t.tx_type === 'income'
            ? 'INCOME'
            : t.tx_type === 'cc_payment'
            ? 'CC_PAYMENT'
            : t.tx_type === 'split_settlement'
            ? 'SPLIT_SETTLEMENT'
            : 'EXPENSE',
          csvEscape(t.date),
          csvEscape(t.month),
          csvEscape(
            t.tx_type === 'cc_payment'
              ? `${t.bank_name} -> ${t.card_name || 'Card'}`
              : t.payment_method === 'FRIEND_PAID'
              ? 'Paid by Friend'
              : t.credit_card_id
              ? `${t.card_name || 'Credit Card'} (Card)`
              : t.bank_name
          ),
          csvEscape(t.tx_type === 'income' ? t.source : t.category_name),
          csvEscape(
            t.tx_type === 'income'
              ? (t.allocations ?? []).map((a) => `${a.category_name}: ${a.amount}`).join('; ')
              : [t.subcategory, t.tracker_name ? `Tracker: ${t.tracker_name}` : ''].filter(Boolean).join(' | ')
          ),
          (t.tx_type === 'expense' ? (t.personal_amount ?? t.amount) : t.amount).toFixed(2),
          t.tx_type === 'income' ? (t.unallocated_amount ?? 0).toFixed(2) : '',
          csvEscape(
            t.tx_type === 'income' ? `Income (${t.source})` : t.description || ''
          ),
          csvEscape(t.notes),
        ].join(',')
      ),
    ];

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="rupeeledger-transactions.csv"');
    res.send(lines.join('\n'));
  });

  // Alias for reports transactions CSV download
  app.get('/api/reports/transactions-csv', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const userId = req.user!.id;
    const month = typeof req.query.month === 'string' ? req.query.month : '';
    const txs = await getUnifiedTransactions(db, userId, { month: month || 'all' });
    const headers = [
      'Transaction ID',
      'Type',
      'Date',
      'Month',
      'Bank Account',
      'Source / Category',
      'Subcategory / Allocations',
      'Amount (INR)',
      'Unallocated (INR)',
      'Description',
      'Notes',
    ];
    const lines = [
      headers.join(','),
      ...txs.map((t) =>
        [
          csvEscape(t.tx_code),
          t.tx_type === 'income'
            ? 'INCOME'
            : t.tx_type === 'cc_payment'
            ? 'CC_PAYMENT'
            : t.tx_type === 'split_settlement'
            ? 'SPLIT_SETTLEMENT'
            : 'EXPENSE',
          csvEscape(t.date),
          csvEscape(t.month),
          csvEscape(
            t.tx_type === 'cc_payment'
              ? `${t.bank_name} -> ${t.card_name || 'Card'}`
              : t.payment_method === 'FRIEND_PAID'
              ? 'Paid by Friend'
              : t.credit_card_id
              ? `${t.card_name || 'Credit Card'} (Card)`
              : t.bank_name
          ),
          csvEscape(t.tx_type === 'income' ? t.source : t.category_name),
          csvEscape(
            t.tx_type === 'income'
              ? (t.allocations ?? []).map((a) => `${a.category_name}: ${a.amount}`).join('; ')
              : [t.subcategory, t.tracker_name ? `Tracker: ${t.tracker_name}` : ''].filter(Boolean).join(' | ')
          ),
          (t.tx_type === 'expense' ? (t.personal_amount ?? t.amount) : t.amount).toFixed(2),
          t.tx_type === 'income' ? (t.unallocated_amount ?? 0).toFixed(2) : '',
          csvEscape(
            t.tx_type === 'income' ? `Income (${t.source})` : t.description || ''
          ),
          csvEscape(t.notes),
        ].join(',')
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="rupeeledger-transactions.csv"');
    res.send(lines.join('\n'));
  });

  // SQLite Binary Backup
  app.get('/api/backup/sqlite', requireAuth, async (_req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const tempBackup = path.join(DATA_DIR, `backup-${Date.now()}.db`);
      if (fs.existsSync(tempBackup)) {
        fs.unlinkSync(tempBackup);
      }
      db.exec(`VACUUM INTO '${tempBackup.replace(/'/g, "''")}'`);
      const buffer = fs.readFileSync(tempBackup);
      fs.unlinkSync(tempBackup);

      const dateTag = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="rupeeledger-backup-${dateTag}.db"`);
      res.send(buffer);
    } catch {
      res.status(500).json({ error: 'Failed to generate SQLite database backup.' });
    }
  });

  // JSON Snapshot Backup (scoped strictly to authenticated user)
  app.get('/api/backup/json', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const db = getDb();
    const userId = req.user!.id;
    const payload = {
      exportedAt: new Date().toISOString(),
      version: 3,
      username: req.user!.username,
      bank_accounts: await db
        .prepare(`SELECT * FROM bank_accounts WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      credit_cards: await db
        .prepare(`SELECT * FROM credit_cards WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      credit_card_payments: await db
        .prepare(`SELECT * FROM credit_card_payments WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      categories: await db
        .prepare(`SELECT * FROM categories WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      income_transactions: await db
        .prepare(`SELECT * FROM income_transactions WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      income_allocations: await db
        .prepare(
          `SELECT ia.* FROM income_allocations ia JOIN income_transactions i ON i.id = ia.income_id WHERE i.user_id = ? ORDER BY ia.id ASC`
        )
        .all(userId),
      expense_trackers: await db
        .prepare(`SELECT * FROM expense_trackers WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      expense_transactions: await db
        .prepare(`SELECT * FROM expense_transactions WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      expense_splits: await db
        .prepare(`SELECT * FROM expense_splits WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      split_settlements: await db
        .prepare(`SELECT * FROM split_settlements WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      transaction_ledger: await db
        .prepare(`SELECT * FROM transaction_ledger WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
      app_settings: await db
        .prepare(`SELECT key, value, updated_at FROM app_settings WHERE user_id = ?`)
        .all(userId),
      audit_logs: await db
        .prepare(`SELECT * FROM audit_logs WHERE user_id = ? ORDER BY id ASC`)
        .all(userId),
    };
    const dateTag = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="rupeeledger-snapshot-${dateTag}.json"`);
    res.send(JSON.stringify(payload, null, 2));
  });

  // SQLite Binary Restore
  app.post(
    '/api/restore/sqlite',
    requireAuth,
    express.raw({ type: 'application/octet-stream', limit: '50mb' }),
    async (req: AuthenticatedRequest, res: Response) => {
      if (process.env.TURSO_DATABASE_URL) {
        res.status(400).json({ error: 'Binary SQLite restore is not supported in Cloud mode. Please use JSON Restore.' });
        return;
      }
      const tempVerifyPath = path.join(DATA_DIR, `restore-verify-${Date.now()}.db`);
      try {
        const buf = req.body as Buffer;
        if (!Buffer.isBuffer(buf) || buf.length < 100) {
          throw new HttpError(400, 'Invalid or empty SQLite database file.');
        }
        const header = buf.subarray(0, 16).toString('utf8');
        if (header !== 'SQLite format 3\0') {
          throw new HttpError(400, 'Uploaded file is not a valid SQLite 3 database.');
        }

        const activeDb = getDb();
        const currentUserRow = (await activeDb
          .prepare(`SELECT username, display_name, password_hash, created_at FROM users WHERE id = ?`)
          .get(req.user!.id)) as
          | { username: string; display_name: string; password_hash: string; created_at: string }
          | undefined;
        const currentSessionHash = req.sessionTokenHash;

        fs.writeFileSync(tempVerifyPath, buf);

        // Validate schema and integrity before replacing active database
        const { createClient } = await import('@libsql/client');
        const testDb = createClient({ url: `file:${tempVerifyPath}` });
        try {
          const integrity = await testDb.execute('PRAGMA integrity_check');
          if (!integrity.rows.length || (integrity.rows[0] as any).integrity_check !== 'ok') {
            throw new HttpError(400, 'Uploaded SQLite database failed integrity check.');
          }

          const tables = await testDb.execute(`SELECT name FROM sqlite_master WHERE type='table'`);
          const tableSet = new Set(tables.rows.map((t: any) => t.name));
          const requiredTables = [
            'bank_accounts',
            'categories',
            'income_transactions',
            'income_allocations',
            'expense_transactions',
            'app_settings',
          ];
          for (const reqTable of requiredTables) {
            if (!tableSet.has(reqTable)) {
              throw new HttpError(400, `Backup database is missing required table "${reqTable}".`);
            }
          }
        } finally {
          testDb.close();
        }

        closeDb();
        for (const suffix of ['', '-wal', '-shm']) {
          const target = `${DB_PATH}${suffix}`;
          if (fs.existsSync(target)) {
            fs.unlinkSync(target);
          }
        }
        fs.renameSync(tempVerifyPath, DB_PATH);

        const reopened = getDb();
        await initializeSchema(reopened);

        let requiresRelogin = false;
        const userCount = (
          (await reopened.prepare(`SELECT COUNT(*) as cnt FROM users`).get()) as { cnt: number }
        ).cnt;

        if (userCount === 0 && currentUserRow && currentSessionHash) {
          // Legacy single-user backup: re-attach current user & active session
          const nowIso = new Date().toISOString();
          const ins = await reopened
            .prepare(
              `INSERT INTO users (username, display_name, password_hash, created_at) VALUES (?, ?, ?, ?)`
            )
            .run(
              currentUserRow.username,
              currentUserRow.display_name,
              currentUserRow.password_hash,
              currentUserRow.created_at
            );
          const restoredUserId = Number(ins.lastInsertRowid);
          await claimLegacyRowsForFirstUser(reopened, restoredUserId);
          await reopened
            .prepare(
              `INSERT INTO user_sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`
            )
            .run(
              restoredUserId,
              currentSessionHash,
              new Date(Date.now() + SESSION_TTL_MS).toISOString(),
              nowIso
            );
        } else if (currentUserRow && currentSessionHash) {
          const matchingUser = (await reopened
            .prepare(`SELECT id FROM users WHERE username = ? COLLATE NOCASE`)
            .get(currentUserRow.username)) as { id: number } | undefined;
          if (matchingUser) {
            await reopened
              .prepare(
                `INSERT OR REPLACE INTO user_sessions (user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)`
              )
              .run(
                matchingUser.id,
                currentSessionHash,
                new Date(Date.now() + SESSION_TTL_MS).toISOString(),
                new Date().toISOString()
              );
          } else {
            requiresRelogin = true;
          }
        } else {
          requiresRelogin = true;
        }

        clearUserSeedingCache();
        sessionCache.clear();
        res.json({ success: true, requiresRelogin });
      } catch (err) {
        if (fs.existsSync(tempVerifyPath)) {
          fs.unlinkSync(tempVerifyPath);
        }
        if (err instanceof HttpError) {
          res.status(err.status).json({ error: err.message });
        } else {
          res.status(500).json({ error: 'Failed to restore SQLite database.' });
        }
      }
    }
  );

  // JSON Snapshot Restore (scoped strictly to authenticated user with safe ID remapping)
  app.post('/api/restore/json', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const data = req.body;
      if (
        !data ||
        !Array.isArray(data.bank_accounts) ||
        !Array.isArray(data.categories) ||
        !Array.isArray(data.income_transactions) ||
        !Array.isArray(data.income_allocations) ||
        !Array.isArray(data.expense_transactions)
      ) {
        throw new HttpError(400, 'Invalid JSON snapshot format.');
      }

      await db.transaction(async () => {
        // Delete only records belonging to the authenticated user
        await db.prepare(`DELETE FROM audit_logs WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM transaction_ledger WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM split_settlements WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM expense_splits WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM credit_card_payments WHERE user_id = ?`).run(userId);
        await db.prepare(
          `DELETE FROM income_allocations WHERE income_id IN (SELECT id FROM income_transactions WHERE user_id = ?)`
        ).run(userId);
        await db.prepare(`DELETE FROM expense_transactions WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM expense_trackers WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM income_transactions WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM credit_cards WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM categories WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM bank_accounts WHERE user_id = ?`).run(userId);
        await db.prepare(`DELETE FROM app_settings WHERE user_id = ?`).run(userId);

        const bankIdMap = new Map<number, number>();
        const insBank = db.prepare(
          `INSERT INTO bank_accounts (user_id, bank_name, nickname, opening_balance, current_balance, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`
        );
        for (const b of data.bank_accounts) {
          const r = await insBank.run(
            userId,
            b.bank_name,
            b.nickname || '',
            roundMoney(Number(b.opening_balance)),
            roundMoney(Number(b.current_balance)),
            b.created_at,
            b.updated_at
          );
          bankIdMap.set(Number(b.id), Number(r.lastInsertRowid));
        }

        const cardIdMap = new Map<number, number>();
        if (Array.isArray(data.credit_cards)) {
          const insCard = db.prepare(
            `INSERT INTO credit_cards (user_id, card_name, last4, network, credit_limit, opening_outstanding, current_outstanding, billing_day, due_day, monthly_soft_cap, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const c of data.credit_cards) {
            const r = await insCard.run(
              userId,
              c.card_name,
              c.last4 || '',
              c.network || 'Visa',
              roundMoney(Number(c.credit_limit || 0)),
              roundMoney(Number(c.opening_outstanding || 0)),
              roundMoney(Number(c.current_outstanding || 0)),
              Number(c.billing_day || 15),
              Number(c.due_day || 5),
              roundMoney(Number(c.monthly_soft_cap || 0)),
              c.notes || '',
              c.created_at,
              c.updated_at
            );
            cardIdMap.set(Number(c.id), Number(r.lastInsertRowid));
          }
        }

        const catIdMap = new Map<number, number>();
        const insCat = db.prepare(
          `INSERT INTO categories (user_id, name, is_default, notes, monthly_budget, created_at) VALUES (?, ?, ?, ?, ?, ?)`
        );
        for (const c of data.categories) {
          const r = await insCat.run(
            userId,
            c.name,
            c.is_default ? 1 : 0,
            c.notes || '',
            roundMoney(Number(c.monthly_budget || 0)),
            c.created_at
          );
          catIdMap.set(Number(c.id), Number(r.lastInsertRowid));
        }

        const trackerIdMap = new Map<number, number>();
        if (Array.isArray(data.expense_trackers)) {
          const insTracker = db.prepare(
            `INSERT INTO expense_trackers (user_id, name, kind, budget_amount, start_date, end_date, status, color, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const tr of data.expense_trackers) {
            const r = await insTracker.run(
              userId,
              tr.name,
              tr.kind || 'trip',
              roundMoney(Number(tr.budget_amount || 0)),
              tr.start_date || '',
              tr.end_date || '',
              tr.status || 'active',
              tr.color || 'indigo',
              tr.notes || '',
              tr.created_at,
              tr.updated_at || tr.created_at
            );
            trackerIdMap.set(Number(tr.id), Number(r.lastInsertRowid));
          }
        }

        const incIdMap = new Map<number, number>();
        const insInc = db.prepare(
          `INSERT INTO income_transactions (user_id, tx_code, income_date, month, source, total_amount, unallocated_amount, bank_account_id, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const i of data.income_transactions) {
          const mappedBankId = bankIdMap.get(Number(i.bank_account_id));
          if (!mappedBankId) continue;
          const r = await insInc.run(
            userId,
            i.tx_code,
            i.income_date,
            i.month,
            i.source,
            roundMoney(Number(i.total_amount)),
            roundMoney(Number(i.unallocated_amount)),
            mappedBankId,
            i.notes || '',
            i.created_at,
            i.updated_at
          );
          incIdMap.set(Number(i.id), Number(r.lastInsertRowid));
        }

        const insAlloc = db.prepare(
          `INSERT INTO income_allocations (income_id, category_id, amount, created_at) VALUES (?, ?, ?, ?)`
        );
        for (const a of data.income_allocations) {
          const mappedIncId = incIdMap.get(Number(a.income_id));
          const mappedCatId = catIdMap.get(Number(a.category_id));
          if (!mappedIncId || !mappedCatId) continue;
          await insAlloc.run(mappedIncId, mappedCatId, roundMoney(Number(a.amount)), a.created_at);
        }

        const expIdMap = new Map<number, number>();
        const insExp = db.prepare(
          `INSERT INTO expense_transactions (user_id, tx_code, expense_date, month, category_id, subcategory, amount, personal_amount, split_mode, tracker_id, bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const e of data.expense_transactions) {
          const mappedCatId = catIdMap.get(Number(e.category_id));
          const mappedBankId = e.bank_account_id ? bankIdMap.get(Number(e.bank_account_id)) ?? null : null;
          const mappedCardId = e.credit_card_id ? cardIdMap.get(Number(e.credit_card_id)) ?? null : null;
          const mappedTrackerId = e.tracker_id ? trackerIdMap.get(Number(e.tracker_id)) ?? null : null;
          const isFriendPaid = e.payment_method === 'FRIEND_PAID' || e.split_mode === 'FRIEND_PAID';
          if (!mappedCatId || (!isFriendPaid && !mappedBankId && !mappedCardId)) continue;
          const r = await insExp.run(
            userId,
            e.tx_code,
            e.expense_date,
            e.month,
            mappedCatId,
            e.subcategory || '',
            roundMoney(Number(e.amount)),
            e.personal_amount !== undefined && e.personal_amount !== null
              ? roundMoney(Number(e.personal_amount))
              : roundMoney(Number(e.amount)),
            e.split_mode || 'NONE',
            mappedTrackerId,
            mappedBankId,
            mappedCardId,
            isFriendPaid ? 'FRIEND_PAID' : mappedCardId ? 'CREDIT_CARD' : 'BANK',
            e.description,
            e.notes || '',
            e.created_at,
            e.updated_at
          );
          expIdMap.set(Number(e.id), Number(r.lastInsertRowid));
        }

        const splitIdMap = new Map<number, number>();
        if (Array.isArray(data.expense_splits)) {
          const insSplit = db.prepare(
            `INSERT INTO expense_splits (user_id, expense_id, direction, person_name, split_amount, settled_amount, status, notes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const sp of data.expense_splits) {
            const mappedExpId = expIdMap.get(Number(sp.expense_id));
            if (!mappedExpId) continue;
            const r = await insSplit.run(
              userId,
              mappedExpId,
              sp.direction || 'RECEIVABLE',
              sp.person_name,
              roundMoney(Number(sp.split_amount)),
              roundMoney(Number(sp.settled_amount || 0)),
              sp.status || 'PENDING',
              sp.notes || '',
              sp.created_at,
              sp.updated_at || sp.created_at
            );
            splitIdMap.set(Number(sp.id), Number(r.lastInsertRowid));
          }
        }

        if (Array.isArray(data.split_settlements)) {
          const insStl = db.prepare(
            `INSERT INTO split_settlements (user_id, split_id, direction, bank_account_id, credit_card_id, payment_method, amount, settlement_date, month, tx_code, batch_ref, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const st of data.split_settlements) {
            const mappedSplitId = splitIdMap.get(Number(st.split_id));
            if (!mappedSplitId) continue;
            const mappedBankId = st.bank_account_id ? bankIdMap.get(Number(st.bank_account_id)) ?? null : null;
            const mappedCardId = st.credit_card_id ? cardIdMap.get(Number(st.credit_card_id)) ?? null : null;
            await insStl.run(
              userId,
              mappedSplitId,
              st.direction || 'RECEIVABLE',
              mappedBankId,
              mappedCardId,
              st.payment_method || 'BANK',
              roundMoney(Number(st.amount)),
              st.settlement_date,
              st.month,
              st.tx_code,
              st.batch_ref || '',
              st.notes || '',
              st.created_at
            );
          }
        }

        if (Array.isArray(data.credit_card_payments)) {
          const insPay = db.prepare(
            `INSERT INTO credit_card_payments (user_id, card_id, from_bank_id, amount, payment_date, month, tx_code, notes, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const p of data.credit_card_payments) {
            const mappedCardId = cardIdMap.get(Number(p.card_id));
            const mappedBankId = bankIdMap.get(Number(p.from_bank_id));
            if (!mappedCardId || !mappedBankId) continue;
            await insPay.run(
              userId,
              mappedCardId,
              mappedBankId,
              roundMoney(Number(p.amount)),
              p.payment_date,
              p.month,
              p.tx_code,
              p.notes || '',
              p.created_at
            );
          }
        }

        if (Array.isArray(data.transaction_ledger)) {
          const insLed = db.prepare(
            `INSERT INTO transaction_ledger (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const l of data.transaction_ledger) {
            let mappedRefId = Number(l.ref_id);
            if (l.ref_table === 'bank_accounts') {
              mappedRefId = bankIdMap.get(mappedRefId) ?? mappedRefId;
            } else if (l.ref_table === 'income_transactions') {
              mappedRefId = incIdMap.get(mappedRefId) ?? mappedRefId;
            } else if (l.ref_table === 'expense_transactions') {
              mappedRefId = expIdMap.get(mappedRefId) ?? mappedRefId;
            }
            const mappedBankId = l.bank_account_id
              ? bankIdMap.get(Number(l.bank_account_id)) ?? null
              : null;
            const mappedCatId = l.category_id
              ? catIdMap.get(Number(l.category_id)) ?? null
              : null;
            await insLed.run(
              userId,
              l.tx_type,
              l.ref_table,
              mappedRefId,
              l.tx_code,
              l.tx_date,
              l.month,
              mappedBankId,
              mappedCatId,
              roundMoney(Number(l.amount)),
              l.direction,
              l.summary,
              l.created_at
            );
          }
        }

        if (Array.isArray(data.app_settings)) {
          const insSet = db.prepare(
            `INSERT OR REPLACE INTO app_settings (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)`
          );
          for (const s of data.app_settings) {
            await insSet.run(userId, s.key, s.value, s.updated_at);
          }
        }

        if (Array.isArray(data.audit_logs)) {
          const insAudit = db.prepare(
            `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          );
          for (const a of data.audit_logs) {
            await insAudit.run(
              userId,
              a.entity_type,
              a.entity_id,
              a.tx_code,
              a.action,
              a.original_values,
              a.changed_values,
              a.timestamp
            );
          }
        }

      });

      clearUserSeedingCache(userId);
      await ensureUserDefaultsSeeded(db, userId);
      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: 'Failed to restore JSON snapshot.' });
      }
    }
  });

  // ================= NOTIFICATION & CRON ROUTES =================
  const vapidPublicKey =
    process.env.VAPID_PUBLIC_KEY ||
    'BLhbRa6RsKCf4MOx-Xr5j0jfC7tTaGAw15DLwHEfDPivI1uzrH7zBTAy-YVYuC4Tu0Lu863tmFRQk1diRoijRJg';
  const vapidPrivateKey =
    process.env.VAPID_PRIVATE_KEY || 'bizfjDJC9nC1r4FAcrbYG8L_NZR5YhMMa5xCUybw5hc';
  const vapidSubject = process.env.VAPID_SUBJECT || 'mailto:admin@moneymanager.app';

  try {
    webpush.setVapidDetails(vapidSubject, vapidPublicKey, vapidPrivateKey);
  } catch (e) {
    console.warn('VAPID initialization error:', e);
  }

  app.get('/api/notifications/vapid-public-key', (_req: Request, res: Response) => {
    res.json({ publicKey: vapidPublicKey });
  });

  app.get('/api/notifications/status', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const row = (await db
        .prepare(`SELECT COUNT(*) as count FROM push_subscriptions WHERE user_id = ?`)
        .get(userId)) as { count: number } | undefined;
      res.json({ subscribed: (row?.count ?? 0) > 0 });
    } catch {
      res.json({ subscribed: false });
    }
  });

  app.post('/api/notifications/subscribe', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const { endpoint, keys } = req.body || {};

      if (!endpoint || !keys?.p256dh || !keys?.auth) {
        throw new HttpError(400, 'Invalid push subscription payload.');
      }

      const now = new Date().toISOString();
      await db
        .prepare(
          `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(endpoint) DO UPDATE SET
             user_id = excluded.user_id,
             p256dh = excluded.p256dh,
             auth = excluded.auth,
             created_at = excluded.created_at`
        )
        .run(userId, endpoint, keys.p256dh, keys.auth, now);

      res.json({ success: true, message: 'Push subscription active.' });
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to save push subscription.' });
      }
    }
  });

  app.post('/api/notifications/unsubscribe', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const { endpoint } = req.body || {};

      if (endpoint) {
        await db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?`).run(userId, endpoint);
      } else {
        await db.prepare(`DELETE FROM push_subscriptions WHERE user_id = ?`).run(userId);
      }
      res.json({ success: true });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to unsubscribe.' });
    }
  });

  app.post('/api/notifications/test-push', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const subs = (await db
        .prepare(`SELECT * FROM push_subscriptions WHERE user_id = ?`)
        .all(userId)) as Array<{ id: number; endpoint: string; p256dh: string; auth: string }>;

      if (subs.length === 0) {
        throw new HttpError(400, 'No active push subscriptions found on your device.');
      }

      const payload = JSON.stringify({
        title: 'Money Manager 🌙',
        body: 'Notifications active! You will be reminded at 9 PM if you haven’t logged transactions.',
        url: '/',
      });

      for (const s of subs) {
        try {
          await webpush.sendNotification(
            {
              endpoint: s.endpoint,
              keys: { p256dh: s.p256dh, auth: s.auth },
            },
            payload
          );
        } catch (err: any) {
          if (err.statusCode === 410 || err.statusCode === 404) {
            await db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).run(s.id);
          }
        }
      }

      res.json({ success: true, message: 'Test notification sent.' });
    } catch (err: any) {
      if (err instanceof HttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to send test push notification.' });
      }
    }
  });

  async function triggerDailyReminder() {
    const db = getDb();
    const now = new Date();
    const istTime = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
    const todayStr = istTime.toISOString().slice(0, 10);

    const activeUsers = (await db
      .prepare(`SELECT DISTINCT user_id FROM push_subscriptions`)
      .all()) as Array<{ user_id: number }>;

    let notificationsSent = 0;

    for (const { user_id } of activeUsers) {
      const txCountRow = (await db
        .prepare(
          `SELECT COUNT(*) as cnt FROM (
            SELECT id FROM expense_transactions WHERE user_id = ? AND expense_date = ?
            UNION ALL
            SELECT id FROM income_transactions WHERE user_id = ? AND income_date = ?
          )`
        )
        .get(user_id, todayStr, user_id, todayStr)) as { cnt: number } | undefined;

      const txToday = txCountRow?.cnt ?? 0;

      const subs = (await db
        .prepare(`SELECT * FROM push_subscriptions WHERE user_id = ?`)
        .all(user_id)) as Array<{ id: number; endpoint: string; p256dh: string; auth: string }>;

      const sendToUserSubs = async (payloadStr: string) => {
        for (const s of subs) {
          try {
            await webpush.sendNotification(
              {
                endpoint: s.endpoint,
                keys: { p256dh: s.p256dh, auth: s.auth },
              },
              payloadStr
            );
            notificationsSent++;
          } catch (err: any) {
            if (err.statusCode === 410 || err.statusCode === 404) {
              await db.prepare(`DELETE FROM push_subscriptions WHERE id = ?`).run(s.id);
            }
          }
        }
      };

      if (txToday === 0 && subs.length > 0) {
        await sendToUserSubs(
          JSON.stringify({
            title: 'Money Manager 🌙',
            body: "You haven't logged any expenses today. Take 10 seconds to keep your ledger up to date!",
            url: '/',
          })
        );
      }

      if (subs.length > 0) {
        const ccData = await getCreditCardBootstrapData(db, user_id, todayStr.slice(0, 7), todayStr);
        const urgentCards = ccData.creditCards.filter(
          (c) => c.statement_due > 0 && (c.days_until_due === 3 || c.days_until_due === 1 || c.days_until_due === 0)
        );
        for (const card of urgentCards) {
          const when =
            card.days_until_due === 0
              ? 'today'
              : card.days_until_due === 1
              ? 'tomorrow'
              : `in ${card.days_until_due} days`;
          await sendToUserSubs(
            JSON.stringify({
              title: `Card Bill Due ${card.days_until_due === 0 ? 'Today' : 'Soon'} 💳`,
              body: `${card.card_name}${card.last4 ? ` ••${card.last4}` : ''} bill of ${formatINR(card.statement_due)} is due ${when}.`,
              url: '/',
            })
          );
        }
      }
    }

    return { sent: notificationsSent, date: todayStr };
  }

  // Cron endpoint (triggered by Vercel Cron at 15:30 UTC = 21:00 IST)
  app.all('/api/cron/daily-reminder', async (_req: Request, res: Response) => {
    try {
      const result = await triggerDailyReminder();
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to run daily reminder cron.' });
    }
  });

async function startServer() {
  // Vite middleware in dev, static dist in production (when running as standalone server)
  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (!process.env.VERCEL) {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', async (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  if (!process.env.VERCEL) {
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`RupeeLedger server listening on http://localhost:${PORT}`);
    });
  }
}

if (!process.env.VERCEL) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}

export default app;
