import type { Express, NextFunction, Request, Response } from 'express';
import type { AppDb } from './db.ts';
import { generateTxCode, roundMoney } from './db.ts';
import { getIstTodayIso } from './creditCards.ts';
import type {
  ExpenseSplitInput,
  ExpenseSplitItem,
  ExpenseTracker,
  SplitDirection,
  SplitMode,
  SplitOverviewSummary,
  SplitPersonSummary,
  SplitSettlementItem,
  SplitStatus,
  TrackerKind,
  TrackerStatus,
} from '../src/types.ts';

class RouteHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface AuthReq extends Request {
  user?: {
    id: number;
    username: string;
    display_name: string;
  };
}

export type RequireAuthMiddleware = (
  req: any,
  res: Response,
  next: NextFunction
) => Promise<void> | void;

const VALID_TRACKER_KINDS: TrackerKind[] = ['trip', 'medical', 'event', 'project', 'custom'];
const VALID_TRACKER_STATUSES: TrackerStatus[] = ['active', 'completed', 'archived'];

function isValidDateStr(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function parsePositiveAmount(v: unknown, label = 'Amount'): number {
  const num = Number(v);
  if (!Number.isFinite(num) || num <= 0) {
    throw new RouteHttpError(400, `${label} must be a positive number.`);
  }
  return roundMoney(num);
}

function parseNonNegativeAmount(v: unknown, label = 'Amount'): number {
  const num = Number(v);
  if (!Number.isFinite(num) || num < 0) {
    throw new RouteHttpError(400, `${label} must be zero or a positive number.`);
  }
  return roundMoney(num);
}

function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(amount);
}

export interface NormalizedSplitSpec {
  splitMode: SplitMode;
  personalAmount: number;
  direction: SplitDirection | null;
  splits: Array<{ person_name: string; split_amount: number; notes: string }>;
}

export function normalizeExpenseSplitSpec(params: {
  amount: number;
  personalAmountRaw: unknown;
  splitModeRaw: unknown;
  splitsRaw: unknown;
}): NormalizedSplitSpec {
  const totalAmount = roundMoney(params.amount);
  const rawMode = typeof params.splitModeRaw === 'string' ? params.splitModeRaw.toUpperCase() : 'NONE';
  const splitMode: SplitMode =
    rawMode === 'SPLIT' || rawMode === 'FOR_OTHERS' || rawMode === 'FRIEND_PAID' ? rawMode : 'NONE';

  if (splitMode === 'NONE') {
    return {
      splitMode: 'NONE',
      personalAmount: totalAmount,
      direction: null,
      splits: [],
    };
  }

  const rawList = Array.isArray(params.splitsRaw) ? (params.splitsRaw as ExpenseSplitInput[]) : [];
  if (rawList.length === 0) {
    throw new RouteHttpError(400, 'Please add at least one person for a split expense.');
  }

  const cleanedSplits: Array<{ person_name: string; split_amount: number; notes: string }> = [];
  let splitsSum = 0;

  for (let i = 0; i < rawList.length; i++) {
    const item = rawList[i];
    const personName = typeof item?.person_name === 'string' ? item.person_name.trim() : '';
    if (!personName) {
      throw new RouteHttpError(400, `Person #${i + 1} name is required for split.`);
    }
    const amt = parsePositiveAmount(item?.split_amount, `Split amount for ${personName}`);
    cleanedSplits.push({
      person_name: personName,
      split_amount: amt,
      notes: typeof item?.notes === 'string' ? item.notes.trim() : '',
    });
    splitsSum = roundMoney(splitsSum + amt);
  }

  if (splitMode === 'FRIEND_PAID') {
    if (cleanedSplits.length !== 1) {
      throw new RouteHttpError(400, 'Paid-by-friend expense must specify the single friend you owe.');
    }
    if (Math.abs(splitsSum - totalAmount) > 0.02) {
      throw new RouteHttpError(
        400,
        `Owed amount (${formatINR(splitsSum)}) must match your share (${formatINR(totalAmount)}).`
      );
    }
    return {
      splitMode: 'FRIEND_PAID',
      personalAmount: totalAmount,
      direction: 'PAYABLE',
      splits: [
        {
          ...cleanedSplits[0],
          split_amount: totalAmount,
        },
      ],
    };
  }

  if (splitMode === 'FOR_OTHERS') {
    if (Math.abs(splitsSum - totalAmount) > 0.02) {
      throw new RouteHttpError(
        400,
        `Split total (${formatINR(splitsSum)}) must equal paid amount (${formatINR(totalAmount)}) for 100% paid-for-others.`
      );
    }
    return {
      splitMode: 'FOR_OTHERS',
      personalAmount: 0,
      direction: 'RECEIVABLE',
      splits: cleanedSplits,
    };
  }

  // splitMode === 'SPLIT'
  if (splitsSum > totalAmount + 0.01) {
    throw new RouteHttpError(
      400,
      `Friends' split total (${formatINR(splitsSum)}) cannot exceed paid amount (${formatINR(totalAmount)}).`
    );
  }

  const computedPersonal = roundMoney(Math.max(0, totalAmount - splitsSum));
  const requestedPersonal =
    params.personalAmountRaw !== undefined && params.personalAmountRaw !== null && params.personalAmountRaw !== ''
      ? parseNonNegativeAmount(params.personalAmountRaw, 'Your share')
      : computedPersonal;

  if (Math.abs(roundMoney(requestedPersonal + splitsSum) - totalAmount) > 0.05) {
    throw new RouteHttpError(
      400,
      `Your share (${formatINR(requestedPersonal)}) + Friends' share (${formatINR(splitsSum)}) must equal Total Paid (${formatINR(totalAmount)}).`
    );
  }

  return {
    splitMode: 'SPLIT',
    personalAmount: computedPersonal,
    direction: 'RECEIVABLE',
    splits: cleanedSplits,
  };
}

function mapTrackerRow(r: any): ExpenseTracker {
  return {
    id: Number(r.id),
    name: String(r.name),
    kind: (VALID_TRACKER_KINDS.includes(r.kind) ? r.kind : 'custom') as TrackerKind,
    budget_amount: roundMoney(Number(r.budget_amount || 0)),
    start_date: String(r.start_date || ''),
    end_date: String(r.end_date || ''),
    status: (VALID_TRACKER_STATUSES.includes(r.status) ? r.status : 'active') as TrackerStatus,
    color: String(r.color || 'indigo'),
    notes: String(r.notes || ''),
    total_paid: roundMoney(Number(r.total_paid || 0)),
    personal_spent: roundMoney(Number(r.personal_spent || 0)),
    expense_count: Number(r.expense_count || 0),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

export async function getTrackersWithStats(db: AppDb, userId: number): Promise<ExpenseTracker[]> {
  const rows = await db.all<any>(
    `SELECT t.*,
            COALESCE(SUM(e.amount), 0) AS total_paid,
            COALESCE(SUM(COALESCE(e.personal_amount, e.amount)), 0) AS personal_spent,
            COUNT(e.id) AS expense_count
     FROM expense_trackers t
     LEFT JOIN expense_transactions e ON e.tracker_id = t.id AND e.user_id = t.user_id
     WHERE t.user_id = ?
     GROUP BY t.id
     ORDER BY CASE t.status WHEN 'active' THEN 0 WHEN 'completed' THEN 1 ELSE 2 END ASC,
              t.updated_at DESC, t.id DESC`,
    userId
  );

  return rows.map(mapTrackerRow);
}

export async function getSplitBootstrapSummary(
  db: AppDb,
  userId: number
): Promise<{ splitSummary: SplitOverviewSummary; splitContacts: string[] }> {
  const [aggRows, contactRows] = await db.readBatch([
    {
      sql: `SELECT direction,
                   COALESCE(SUM(CASE WHEN status IN ('PENDING', 'PARTIAL') THEN MAX(0, split_amount - settled_amount) ELSE 0 END), 0) AS pending,
                   COUNT(DISTINCT CASE WHEN status IN ('PENDING', 'PARTIAL') THEN LOWER(TRIM(person_name)) END) AS people_cnt
            FROM expense_splits
            WHERE user_id = ?
            GROUP BY direction`,
      args: [userId],
    },
    {
      sql: `SELECT DISTINCT person_name
            FROM expense_splits
            WHERE user_id = ? AND TRIM(person_name) != ''
            ORDER BY id DESC
            LIMIT 30`,
      args: [userId],
    },
  ]);

  let totalReceivablePending = 0;
  let totalPayablePending = 0;
  for (const r of (aggRows || []) as Array<{ direction: string; pending: number }>) {
    if (r.direction === 'PAYABLE') {
      totalPayablePending = roundMoney(Number(r.pending || 0));
    } else {
      totalReceivablePending = roundMoney(Number(r.pending || 0));
    }
  }

  const allPendingPeopleRow = await db.get<{ cnt: number }>(
    `SELECT COUNT(DISTINCT LOWER(TRIM(person_name))) AS cnt
     FROM expense_splits
     WHERE user_id = ? AND status IN ('PENDING', 'PARTIAL')`,
    userId
  );

  const seenContacts = new Set<string>();
  const splitContacts: string[] = [];
  for (const c of (contactRows || []) as Array<{ person_name: string }>) {
    const clean = String(c.person_name || '').trim();
    const key = clean.toLowerCase();
    if (clean && !seenContacts.has(key)) {
      seenContacts.add(key);
      splitContacts.push(clean);
    }
  }

  return {
    splitSummary: {
      totalReceivablePending,
      totalPayablePending,
      netBalance: roundMoney(totalReceivablePending - totalPayablePending),
      peopleCount: Number(allPendingPeopleRow?.cnt || 0),
    },
    splitContacts,
  };
}

export async function fetchSplitsByExpenseIds(
  db: AppDb,
  userId: number,
  expenseIds: number[]
): Promise<Map<number, ExpenseSplitItem[]>> {
  const map = new Map<number, ExpenseSplitItem[]>();
  if (expenseIds.length === 0) return map;

  const placeholders = expenseIds.map(() => '?').join(', ');
  const rows = await db.all<any>(
    `SELECT * FROM expense_splits
     WHERE user_id = ? AND expense_id IN (${placeholders})
     ORDER BY id ASC`,
    userId,
    ...expenseIds
  );

  for (const r of rows) {
    const expId = Number(r.expense_id);
    const splitAmt = roundMoney(Number(r.split_amount || 0));
    const settledAmt = roundMoney(Number(r.settled_amount || 0));
    const list = map.get(expId) ?? [];
    list.push({
      id: Number(r.id),
      expense_id: expId,
      direction: (r.direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE') as SplitDirection,
      person_name: String(r.person_name),
      split_amount: splitAmt,
      settled_amount: settledAmt,
      remaining_amount: Math.max(0, roundMoney(splitAmt - settledAmt)),
      status: r.status as SplitStatus,
      notes: String(r.notes || ''),
      created_at: String(r.created_at),
      updated_at: String(r.updated_at),
    });
    map.set(expId, list);
  }

  return map;
}

function handleRouteErr(res: Response, err: any, fallback: string) {
  if (err instanceof RouteHttpError) {
    res.status(err.status).json({ error: err.message });
  } else {
    console.error(fallback, err);
    res.status(500).json({ error: err?.message || fallback });
  }
}

export function registerTrackerAndSplitRoutes(
  app: Express,
  getDb: () => AppDb,
  requireAuth: RequireAuthMiddleware
) {
  // ================= TRACKERS (TRIPS / EVENTS / TREATMENTS) =================

  app.get('/api/trackers', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const trackers = await getTrackersWithStats(db, req.user!.id);
      res.json({ trackers });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to fetch trackers.');
    }
  });

  app.post('/api/trackers', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      const kind = VALID_TRACKER_KINDS.includes(req.body.kind) ? req.body.kind : 'trip';
      const budgetAmount =
        req.body.budget_amount !== undefined && req.body.budget_amount !== ''
          ? parseNonNegativeAmount(req.body.budget_amount, 'Tracker budget')
          : 0;
      const startDate = isValidDateStr(req.body.start_date) ? req.body.start_date : '';
      const endDate = isValidDateStr(req.body.end_date) ? req.body.end_date : '';
      const color = typeof req.body.color === 'string' && req.body.color.trim() ? req.body.color.trim() : 'indigo';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!name || name.length > 60) {
        throw new RouteHttpError(400, 'Tracker name is required (max 60 characters).');
      }

      const existing = await db.get<{ id: number }>(
        `SELECT id FROM expense_trackers WHERE user_id = ? AND name = ? COLLATE NOCASE`,
        userId,
        name
      );
      if (existing) {
        throw new RouteHttpError(409, `A tracker named "${name}" already exists.`);
      }

      const now = new Date().toISOString();
      const r = await db.run(
        `INSERT INTO expense_trackers (user_id, name, kind, budget_amount, start_date, end_date, status, color, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
        userId,
        name,
        kind,
        budgetAmount,
        startDate,
        endDate,
        color,
        notes,
        now,
        now
      );

      const trackers = await getTrackersWithStats(db, userId);
      const created = trackers.find((t) => t.id === Number(r.lastInsertRowid)) || null;
      res.status(201).json({ tracker: created });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to create tracker.');
    }
  });

  app.put('/api/trackers/:id', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const trackerId = Number(req.params.id);
      if (!Number.isInteger(trackerId) || trackerId <= 0) {
        throw new RouteHttpError(400, 'Invalid tracker ID.');
      }

      const existing = await db.get<any>(
        `SELECT * FROM expense_trackers WHERE id = ? AND user_id = ?`,
        trackerId,
        userId
      );
      if (!existing) {
        throw new RouteHttpError(404, 'Tracker not found.');
      }

      const name = typeof req.body.name === 'string' ? req.body.name.trim() : existing.name;
      if (!name || name.length > 60) {
        throw new RouteHttpError(400, 'Tracker name is required (max 60 characters).');
      }

      const duplicate = await db.get<{ id: number }>(
        `SELECT id FROM expense_trackers WHERE user_id = ? AND name = ? COLLATE NOCASE AND id != ?`,
        userId,
        name,
        trackerId
      );
      if (duplicate) {
        throw new RouteHttpError(409, `Another tracker named "${name}" already exists.`);
      }

      const kind = VALID_TRACKER_KINDS.includes(req.body.kind) ? req.body.kind : existing.kind;
      const status = VALID_TRACKER_STATUSES.includes(req.body.status) ? req.body.status : existing.status;
      const budgetAmount =
        req.body.budget_amount !== undefined
          ? req.body.budget_amount === ''
            ? 0
            : parseNonNegativeAmount(req.body.budget_amount, 'Tracker budget')
          : Number(existing.budget_amount || 0);
      const startDate =
        req.body.start_date !== undefined
          ? isValidDateStr(req.body.start_date)
            ? req.body.start_date
            : ''
          : String(existing.start_date || '');
      const endDate =
        req.body.end_date !== undefined
          ? isValidDateStr(req.body.end_date)
            ? req.body.end_date
            : ''
          : String(existing.end_date || '');
      const color =
        typeof req.body.color === 'string' && req.body.color.trim()
          ? req.body.color.trim()
          : String(existing.color || 'indigo');
      const notes =
        typeof req.body.notes === 'string' ? req.body.notes.trim() : String(existing.notes || '');

      const now = new Date().toISOString();
      await db.run(
        `UPDATE expense_trackers
         SET name = ?, kind = ?, budget_amount = ?, start_date = ?, end_date = ?, status = ?, color = ?, notes = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
        name,
        kind,
        budgetAmount,
        startDate,
        endDate,
        status,
        color,
        notes,
        now,
        trackerId,
        userId
      );

      const trackers = await getTrackersWithStats(db, userId);
      res.json({ tracker: trackers.find((t) => t.id === trackerId) || null });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to update tracker.');
    }
  });

  app.delete('/api/trackers/:id', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const trackerId = Number(req.params.id);
      if (!Number.isInteger(trackerId) || trackerId <= 0) {
        throw new RouteHttpError(400, 'Invalid tracker ID.');
      }

      const existing = await db.get<any>(
        `SELECT * FROM expense_trackers WHERE id = ? AND user_id = ?`,
        trackerId,
        userId
      );
      if (!existing) {
        throw new RouteHttpError(404, 'Tracker not found.');
      }

      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE expense_transactions SET tracker_id = NULL WHERE tracker_id = ? AND user_id = ?`,
          trackerId,
          userId
        );
        await tx.run(
          `DELETE FROM expense_trackers WHERE id = ? AND user_id = ?`,
          trackerId,
          userId
        );
      });

      res.json({ success: true });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to delete tracker.');
    }
  });

  app.get('/api/trackers/:id/summary', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const trackerId = Number(req.params.id);
      if (!Number.isInteger(trackerId) || trackerId <= 0) {
        throw new RouteHttpError(400, 'Invalid collection ID.');
      }

      const [trackerRows, catRows, expRows] = await db.readBatch([
        {
          sql: `SELECT t.*,
                       COALESCE(SUM(e.amount), 0) AS total_paid,
                       COALESCE(SUM(COALESCE(e.personal_amount, e.amount)), 0) AS personal_spent,
                       COUNT(e.id) AS expense_count
                FROM expense_trackers t
                LEFT JOIN expense_transactions e ON e.tracker_id = t.id AND e.user_id = t.user_id
                WHERE t.id = ? AND t.user_id = ?
                GROUP BY t.id`,
          args: [trackerId, userId],
        },
        {
          sql: `SELECT c.id AS category_id, c.name AS category_name,
                       COALESCE(SUM(e.amount), 0) AS total_paid,
                       COALESCE(SUM(COALESCE(e.personal_amount, e.amount)), 0) AS personal_spent,
                       COUNT(e.id) AS count
                FROM expense_transactions e
                JOIN categories c ON c.id = e.category_id
                WHERE e.user_id = ? AND e.tracker_id = ?
                GROUP BY c.id, c.name
                ORDER BY personal_spent DESC, total_paid DESC`,
          args: [userId, trackerId],
        },
        {
          sql: `SELECT e.*,
                       COALESCE(b.bank_name, '') AS bank_name,
                       COALESCE(b.nickname, '') AS bank_nickname,
                       COALESCE(cc.card_name, '') AS card_name,
                       COALESCE(cc.last4, '') AS card_last4,
                       c.name AS category_name
                FROM expense_transactions e
                LEFT JOIN bank_accounts b ON b.id = e.bank_account_id
                LEFT JOIN credit_cards cc ON cc.id = e.credit_card_id
                JOIN categories c ON c.id = e.category_id
                WHERE e.user_id = ? AND e.tracker_id = ?
                ORDER BY e.expense_date DESC, e.id DESC`,
          args: [userId, trackerId],
        },
      ]);

      const rawTracker = trackerRows && trackerRows[0];
      if (!rawTracker) {
        throw new RouteHttpError(404, 'Collection not found.');
      }
      const tracker = mapTrackerRow(rawTracker);

      const rawExps = (expRows || []) as any[];
      const splitExpenseIds = rawExps
        .filter((e) => e.split_mode && e.split_mode !== 'NONE')
        .map((e) => Number(e.id));
      const splitMap =
        splitExpenseIds.length > 0
          ? await fetchSplitsByExpenseIds(db, userId, splitExpenseIds)
          : new Map();

      const expenses = rawExps.map((exp) => {
        const isCard = Boolean(exp.credit_card_id) || exp.payment_method === 'CREDIT_CARD';
        const isFriendPaid = exp.payment_method === 'FRIEND_PAID' || exp.split_mode === 'FRIEND_PAID';
        return {
          uid: `expense-${exp.id}`,
          id: Number(exp.id),
          tx_type: 'expense' as const,
          tx_code: exp.tx_code,
          date: exp.expense_date,
          month: exp.month,
          amount: roundMoney(Number(exp.amount)),
          personal_amount:
            exp.personal_amount !== null && exp.personal_amount !== undefined
              ? roundMoney(Number(exp.personal_amount))
              : roundMoney(Number(exp.amount)),
          split_mode: (exp.split_mode || 'NONE') as SplitMode,
          splits: splitMap.get(Number(exp.id)) || [],
          tracker_id: tracker.id,
          tracker_name: tracker.name,
          bank_account_id: exp.bank_account_id ?? null,
          bank_name: exp.bank_name || '',
          bank_nickname: exp.bank_nickname || '',
          credit_card_id: exp.credit_card_id ?? null,
          card_name: exp.card_name || '',
          card_last4: exp.card_last4 || '',
          payment_method: isFriendPaid ? ('FRIEND_PAID' as const) : isCard ? ('CREDIT_CARD' as const) : ('BANK' as const),
          category_id: Number(exp.category_id),
          category_name: exp.category_name,
          subcategory: exp.subcategory || '',
          description: exp.description,
          notes: exp.notes || '',
          created_at: exp.created_at,
          updated_at: exp.updated_at,
        };
      });

      res.json({
        tracker,
        categoryBreakdown: (catRows || []).map((r: any) => ({
          category_id: Number(r.category_id),
          category_name: String(r.category_name),
          total_paid: roundMoney(Number(r.total_paid || 0)),
          personal_spent: roundMoney(Number(r.personal_spent || 0)),
          count: Number(r.count || 0),
        })),
        expenses,
      });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to load tracker summary.');
    }
  });

  app.post('/api/trackers/:id/link-expenses', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const trackerId = Number(req.params.id);
      const action = req.body.action === 'unlink' ? 'unlink' : 'link';
      const rawIds = Array.isArray(req.body.expenseIds) ? req.body.expenseIds : [];
      const expenseIds = rawIds
        .map((x: unknown) => Number(x))
        .filter((n: number) => Number.isInteger(n) && n > 0);

      if (!Number.isInteger(trackerId) || trackerId <= 0) {
        throw new RouteHttpError(400, 'Invalid tracker ID.');
      }
      if (expenseIds.length === 0) {
        throw new RouteHttpError(400, 'Please select at least one expense.');
      }

      const tracker = await db.get<any>(
        `SELECT id FROM expense_trackers WHERE id = ? AND user_id = ?`,
        trackerId,
        userId
      );
      if (!tracker) {
        throw new RouteHttpError(404, 'Tracker not found.');
      }

      const placeholders = expenseIds.map(() => '?').join(', ');
      const now = new Date().toISOString();
      if (action === 'unlink') {
        await db.run(
          `UPDATE expense_transactions
           SET tracker_id = NULL, updated_at = ?
           WHERE user_id = ? AND tracker_id = ? AND id IN (${placeholders})`,
          now,
          userId,
          trackerId,
          ...expenseIds
        );
      } else {
        await db.run(
          `UPDATE expense_transactions
           SET tracker_id = ?, updated_at = ?
           WHERE user_id = ? AND id IN (${placeholders})`,
          trackerId,
          now,
          userId,
          ...expenseIds
        );
      }

      res.json({ success: true });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to link expenses to tracker.');
    }
  });

  // ================= TWO-WAY SPLITS & SETTLEMENTS =================

  app.get('/api/splits', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;

      const [splitRows, settlementRows] = await db.readBatch([
        {
          sql: `SELECT s.*,
                       e.tx_code, e.expense_date, e.description, e.amount AS total_expense_amount,
                       COALESCE(e.personal_amount, e.amount) AS personal_amount,
                       e.tracker_id, COALESCE(t.name, '') AS tracker_name,
                       c.name AS category_name
                FROM expense_splits s
                JOIN expense_transactions e ON e.id = s.expense_id
                JOIN categories c ON c.id = e.category_id
                LEFT JOIN expense_trackers t ON t.id = e.tracker_id
                WHERE s.user_id = ?
                ORDER BY CASE WHEN s.status IN ('PENDING', 'PARTIAL') THEN 0 ELSE 1 END ASC,
                         e.expense_date DESC, s.id DESC`,
          args: [userId],
        },
        {
          sql: `SELECT st.*,
                       s.person_name, s.expense_id,
                       COALESCE(e.description, '') AS expense_description,
                       COALESCE(b.bank_name, '') AS bank_name,
                       COALESCE(cc.card_name, '') AS card_name
                FROM split_settlements st
                JOIN expense_splits s ON s.id = st.split_id
                JOIN expense_transactions e ON e.id = s.expense_id
                LEFT JOIN bank_accounts b ON b.id = st.bank_account_id
                LEFT JOIN credit_cards cc ON cc.id = st.credit_card_id
                WHERE st.user_id = ?
                ORDER BY st.settlement_date DESC, st.id DESC
                LIMIT 100`,
          args: [userId],
        },
      ]);

      const items: ExpenseSplitItem[] = (splitRows || []).map((r: any) => {
        const splitAmt = roundMoney(Number(r.split_amount || 0));
        const settledAmt = roundMoney(Number(r.settled_amount || 0));
        const remaining = r.status === 'WRITTEN_OFF' ? 0 : Math.max(0, roundMoney(splitAmt - settledAmt));
        return {
          id: Number(r.id),
          expense_id: Number(r.expense_id),
          direction: (r.direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE') as SplitDirection,
          person_name: String(r.person_name),
          split_amount: splitAmt,
          settled_amount: settledAmt,
          remaining_amount: remaining,
          status: r.status as SplitStatus,
          notes: String(r.notes || ''),
          tx_code: String(r.tx_code || ''),
          expense_date: String(r.expense_date || ''),
          description: String(r.description || ''),
          category_name: String(r.category_name || ''),
          total_expense_amount: roundMoney(Number(r.total_expense_amount || 0)),
          personal_amount: roundMoney(Number(r.personal_amount || 0)),
          tracker_id: r.tracker_id ? Number(r.tracker_id) : null,
          tracker_name: String(r.tracker_name || ''),
          created_at: String(r.created_at),
          updated_at: String(r.updated_at),
        };
      });

      const peopleMap = new Map<string, SplitPersonSummary>();
      let totalReceivablePending = 0;
      let totalPayablePending = 0;

      for (const item of items) {
        const key = item.person_name.trim().toLowerCase();
        let person = peopleMap.get(key);
        if (!person) {
          person = {
            person_name: item.person_name.trim(),
            receivable_pending: 0,
            payable_pending: 0,
            net_balance: 0,
            pending_count: 0,
            items: [],
          };
          peopleMap.set(key, person);
        }
        person.items.push(item);

        if (item.status === 'PENDING' || item.status === 'PARTIAL') {
          person.pending_count += 1;
          if (item.direction === 'PAYABLE') {
            person.payable_pending = roundMoney(person.payable_pending + item.remaining_amount);
            totalPayablePending = roundMoney(totalPayablePending + item.remaining_amount);
          } else {
            person.receivable_pending = roundMoney(person.receivable_pending + item.remaining_amount);
            totalReceivablePending = roundMoney(totalReceivablePending + item.remaining_amount);
          }
          person.net_balance = roundMoney(person.receivable_pending - person.payable_pending);
        }
      }

      const people = Array.from(peopleMap.values()).sort((a, b) => {
        const aOpen = a.pending_count > 0 ? 1 : 0;
        const bOpen = b.pending_count > 0 ? 1 : 0;
        if (aOpen !== bOpen) return bOpen - aOpen;
        return Math.abs(b.net_balance) - Math.abs(a.net_balance);
      });

      const settlements: SplitSettlementItem[] = (settlementRows || []).map((st: any) => ({
        id: Number(st.id),
        split_id: Number(st.split_id),
        direction: (st.direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE') as SplitDirection,
        person_name: String(st.person_name || ''),
        expense_id: Number(st.expense_id),
        expense_description: String(st.expense_description || ''),
        bank_account_id: st.bank_account_id ? Number(st.bank_account_id) : null,
        bank_name: String(st.bank_name || ''),
        credit_card_id: st.credit_card_id ? Number(st.credit_card_id) : null,
        card_name: String(st.card_name || ''),
        payment_method: (st.payment_method || 'BANK') as 'BANK' | 'CREDIT_CARD' | 'NET_OFFSET',
        amount: roundMoney(Number(st.amount || 0)),
        settlement_date: String(st.settlement_date),
        month: String(st.month),
        tx_code: String(st.tx_code),
        batch_ref: String(st.batch_ref || ''),
        notes: String(st.notes || ''),
        created_at: String(st.created_at),
      }));

      const summary: SplitOverviewSummary = {
        totalReceivablePending,
        totalPayablePending,
        netBalance: roundMoney(totalReceivablePending - totalPayablePending),
        peopleCount: people.filter((p) => p.pending_count > 0).length,
      };

      res.json({
        summary,
        people,
        items,
        settlements,
        contacts: people.map((p) => p.person_name),
      });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to fetch splits.');
    }
  });

  // Shared atomic helper to settle one or more splits against a Bank Account or Credit Card
  async function executeSplitSettlement(params: {
    db: AppDb;
    userId: number;
    splits: Array<{
      id: number;
      expense_id: number;
      direction: SplitDirection;
      person_name: string;
      split_amount: number;
      settled_amount: number;
      description: string;
    }>;
    totalSettleAmount: number;
    direction: SplitDirection;
    bankAccountId: number | null;
    creditCardId: number | null;
    settlementDate: string;
    notes: string;
  }) {
    const { db, userId, splits, totalSettleAmount, direction, bankAccountId, creditCardId, settlementDate, notes } =
      params;
    const month = settlementDate.slice(0, 7);
    const now = new Date().toISOString();
    const useCard = direction === 'PAYABLE' && Boolean(creditCardId);

    if (direction === 'RECEIVABLE' && useCard) {
      throw new RouteHttpError(400, 'Incoming reimbursements must be deposited into a Bank or Cash account.');
    }
    if (!useCard && (!bankAccountId || bankAccountId <= 0)) {
      throw new RouteHttpError(400, 'Please select a valid Bank or Cash account.');
    }

    return await db.transaction(async (tx) => {
      let bank: any = null;
      let card: any = null;

      if (useCard && creditCardId) {
        card = await tx.get<any>(
          `SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`,
          creditCardId,
          userId
        );
        if (!card) throw new RouteHttpError(404, 'Selected credit card not found.');
        const avail = roundMoney(Number(card.credit_limit || 0) - Number(card.current_outstanding || 0));
        if (Number(card.credit_limit || 0) > 0 && avail < totalSettleAmount) {
          throw new RouteHttpError(
            400,
            `Exceeds available credit limit on "${card.card_name}" (${formatINR(Math.max(0, avail))} available).`
          );
        }
      } else if (bankAccountId) {
        bank = await tx.get<any>(
          `SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`,
          bankAccountId,
          userId
        );
        if (!bank) throw new RouteHttpError(404, 'Selected bank account not found.');
        if (direction === 'PAYABLE' && Number(bank.current_balance) < totalSettleAmount) {
          throw new RouteHttpError(
            400,
            `Insufficient balance in "${bank.bank_name}". Available: ${formatINR(Number(bank.current_balance))}, Required: ${formatINR(totalSettleAmount)}.`
          );
        }
      }

      let remainingToAllocate = roundMoney(totalSettleAmount);
      const batchRef = splits.length > 1 ? `BATCH-${Date.now()}` : '';
      let firstTxCode = '';

      for (const sp of splits) {
        if (remainingToAllocate <= 0) break;
        const spRemaining = Math.max(0, roundMoney(sp.split_amount - sp.settled_amount));
        if (spRemaining <= 0) continue;

        const portion = roundMoney(Math.min(spRemaining, remainingToAllocate));
        remainingToAllocate = roundMoney(remainingToAllocate - portion);

        const nextSettled = roundMoney(sp.settled_amount + portion);
        const nextStatus: SplitStatus = nextSettled >= sp.split_amount - 0.009 ? 'SETTLED' : 'PARTIAL';
        const txCode = await generateTxCode(tx, userId, 'STL');
        if (!firstTxCode) firstTxCode = txCode;

        const ins = await tx.run(
          `INSERT INTO split_settlements
           (user_id, split_id, direction, bank_account_id, credit_card_id, payment_method, amount, settlement_date, month, tx_code, batch_ref, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          userId,
          sp.id,
          direction,
          useCard ? null : bankAccountId,
          useCard ? creditCardId : null,
          useCard ? 'CREDIT_CARD' : 'BANK',
          portion,
          settlementDate,
          month,
          txCode,
          batchRef,
          notes,
          now
        );

        await tx.run(
          `UPDATE expense_splits SET settled_amount = ?, status = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
          nextSettled,
          nextStatus,
          now,
          sp.id,
          userId
        );

        const summaryText =
          direction === 'RECEIVABLE'
            ? `Settled by ${sp.person_name}: ${sp.description}`
            : `Paid ${sp.person_name}: ${sp.description}`;

        await tx.run(
          `INSERT INTO transaction_ledger
           (user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month, bank_account_id, category_id, amount, direction, summary, created_at)
           VALUES (?, 'SPLIT_SETTLEMENT', 'split_settlements', ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
          userId,
          Number(ins.lastInsertRowid),
          txCode,
          settlementDate,
          month,
          useCard ? null : bankAccountId,
          portion,
          direction === 'RECEIVABLE' ? 'CREDIT' : 'DEBIT',
          summaryText,
          now
        );
      }

      if (useCard && card) {
        const nextOut = roundMoney(Number(card.current_outstanding || 0) + totalSettleAmount);
        await tx.run(
          `UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
          nextOut,
          now,
          card.id,
          userId
        );
      } else if (bank) {
        const nextBal =
          direction === 'RECEIVABLE'
            ? roundMoney(Number(bank.current_balance) + totalSettleAmount)
            : roundMoney(Number(bank.current_balance) - totalSettleAmount);
        await tx.run(
          `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
          nextBal,
          now,
          bank.id,
          userId
        );
      }

      return { tx_code: firstTxCode, settled: totalSettleAmount };
    });
  }

  app.post('/api/splits/:id/settle', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const splitId = Number(req.params.id);
      if (!Number.isInteger(splitId) || splitId <= 0) {
        throw new RouteHttpError(400, 'Invalid split ID.');
      }

      const split = await db.get<any>(
        `SELECT s.*, e.description
         FROM expense_splits s
         JOIN expense_transactions e ON e.id = s.expense_id
         WHERE s.id = ? AND s.user_id = ?`,
        splitId,
        userId
      );
      if (!split) {
        throw new RouteHttpError(404, 'Split item not found.');
      }
      if (split.status === 'SETTLED' || split.status === 'WRITTEN_OFF') {
        throw new RouteHttpError(400, 'This split is already settled.');
      }

      const splitAmt = roundMoney(Number(split.split_amount));
      const settledAmt = roundMoney(Number(split.settled_amount));
      const remaining = Math.max(0, roundMoney(splitAmt - settledAmt));

      const amount =
        req.body.amount !== undefined && req.body.amount !== ''
          ? parsePositiveAmount(req.body.amount, 'Settlement amount')
          : remaining;
      if (amount > remaining + 0.01) {
        throw new RouteHttpError(
          400,
          `Settlement amount (${formatINR(amount)}) exceeds pending balance (${formatINR(remaining)}).`
        );
      }

      const settlementDate = isValidDateStr(req.body.settlement_date)
        ? req.body.settlement_date
        : getIstTodayIso();
      const rawCardId = req.body.credit_card_id ? Number(req.body.credit_card_id) : 0;
      const rawBankId = req.body.bank_account_id ? Number(req.body.bank_account_id) : 0;
      const direction: SplitDirection = split.direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      const result = await executeSplitSettlement({
        db,
        userId,
        splits: [
          {
            id: Number(split.id),
            expense_id: Number(split.expense_id),
            direction,
            person_name: String(split.person_name),
            split_amount: splitAmt,
            settled_amount: settledAmt,
            description: String(split.description || ''),
          },
        ],
        totalSettleAmount: Math.min(amount, remaining),
        direction,
        bankAccountId: rawCardId > 0 ? null : rawBankId,
        creditCardId: rawCardId > 0 ? rawCardId : null,
        settlementDate,
        notes,
      });

      res.json({ success: true, ...result });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to settle split.');
    }
  });

  app.post('/api/splits/settle-person', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const personName = typeof req.body.person_name === 'string' ? req.body.person_name.trim() : '';
      const direction: SplitDirection = req.body.direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE';
      const settlementDate = isValidDateStr(req.body.settlement_date)
        ? req.body.settlement_date
        : getIstTodayIso();
      const rawCardId = req.body.credit_card_id ? Number(req.body.credit_card_id) : 0;
      const rawBankId = req.body.bank_account_id ? Number(req.body.bank_account_id) : 0;
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim() : '';

      if (!personName) {
        throw new RouteHttpError(400, 'Person name is required.');
      }

      const openSplits = await db.all<any>(
        `SELECT s.*, e.description, e.expense_date
         FROM expense_splits s
         JOIN expense_transactions e ON e.id = s.expense_id
         WHERE s.user_id = ?
           AND LOWER(TRIM(s.person_name)) = LOWER(?)
           AND s.direction = ?
           AND s.status IN ('PENDING', 'PARTIAL')
         ORDER BY e.expense_date ASC, s.id ASC`,
        userId,
        personName,
        direction
      );

      if (openSplits.length === 0) {
        throw new RouteHttpError(400, `No pending ${direction.toLowerCase()} balances found for ${personName}.`);
      }

      const totalPending = roundMoney(
        openSplits.reduce(
          (sum, r) => sum + Math.max(0, roundMoney(Number(r.split_amount) - Number(r.settled_amount))),
          0
        )
      );

      const amount =
        req.body.amount !== undefined && req.body.amount !== ''
          ? parsePositiveAmount(req.body.amount, 'Settlement amount')
          : totalPending;

      if (amount > totalPending + 0.01) {
        throw new RouteHttpError(
          400,
          `Amount (${formatINR(amount)}) exceeds total pending balance (${formatINR(totalPending)}).`
        );
      }

      const result = await executeSplitSettlement({
        db,
        userId,
        splits: openSplits.map((r) => ({
          id: Number(r.id),
          expense_id: Number(r.expense_id),
          direction,
          person_name: String(r.person_name),
          split_amount: roundMoney(Number(r.split_amount)),
          settled_amount: roundMoney(Number(r.settled_amount)),
          description: String(r.description || ''),
        })),
        totalSettleAmount: Math.min(amount, totalPending),
        direction,
        bankAccountId: rawCardId > 0 ? null : rawBankId,
        creditCardId: rawCardId > 0 ? rawCardId : null,
        settlementDate,
        notes,
      });

      res.json({ success: true, ...result });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to settle person balances.');
    }
  });

  // Net off mutual Receivable + Payable balances with a friend (0 cash movement)
  app.post('/api/splits/net-person', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const personName = typeof req.body.person_name === 'string' ? req.body.person_name.trim() : '';
      const settlementDate = isValidDateStr(req.body.settlement_date)
        ? req.body.settlement_date
        : getIstTodayIso();
      const month = settlementDate.slice(0, 7);
      const notes =
        typeof req.body.notes === 'string' && req.body.notes.trim()
          ? req.body.notes.trim()
          : `Mutual net-off with ${personName}`;

      if (!personName) {
        throw new RouteHttpError(400, 'Person name is required.');
      }

      const openSplits = await db.all<any>(
        `SELECT s.*, e.expense_date
         FROM expense_splits s
         JOIN expense_transactions e ON e.id = s.expense_id
         WHERE s.user_id = ?
           AND LOWER(TRIM(s.person_name)) = LOWER(?)
           AND s.status IN ('PENDING', 'PARTIAL')
         ORDER BY e.expense_date ASC, s.id ASC`,
        userId,
        personName
      );

      const recList = openSplits.filter((s) => s.direction !== 'PAYABLE');
      const payList = openSplits.filter((s) => s.direction === 'PAYABLE');
      const recPending = roundMoney(
        recList.reduce((s, r) => s + Math.max(0, roundMoney(Number(r.split_amount) - Number(r.settled_amount))), 0)
      );
      const payPending = roundMoney(
        payList.reduce((s, r) => s + Math.max(0, roundMoney(Number(r.split_amount) - Number(r.settled_amount))), 0)
      );

      const offsetAmount = roundMoney(Math.min(recPending, payPending));
      if (offsetAmount <= 0) {
        throw new RouteHttpError(400, `No mutual receivable and payable balances to net off for ${personName}.`);
      }

      const now = new Date().toISOString();
      const batchRef = `NET-${Date.now()}`;

      await db.transaction(async (tx) => {
        const settleSide = async (list: any[], dir: SplitDirection) => {
          let rem = offsetAmount;
          for (const sp of list) {
            if (rem <= 0) break;
            const spAmt = roundMoney(Number(sp.split_amount));
            const settled = roundMoney(Number(sp.settled_amount));
            const spRem = Math.max(0, roundMoney(spAmt - settled));
            if (spRem <= 0) continue;

            const portion = roundMoney(Math.min(spRem, rem));
            rem = roundMoney(rem - portion);
            const nextSettled = roundMoney(settled + portion);
            const nextStatus: SplitStatus = nextSettled >= spAmt - 0.009 ? 'SETTLED' : 'PARTIAL';
            const txCode = await generateTxCode(tx, userId, 'STL');

            await tx.run(
              `INSERT INTO split_settlements
               (user_id, split_id, direction, bank_account_id, credit_card_id, payment_method, amount, settlement_date, month, tx_code, batch_ref, notes, created_at)
               VALUES (?, ?, ?, NULL, NULL, 'NET_OFFSET', ?, ?, ?, ?, ?, ?, ?)`,
              userId,
              Number(sp.id),
              dir,
              portion,
              settlementDate,
              month,
              txCode,
              batchRef,
              notes,
              now
            );
            await tx.run(
              `UPDATE expense_splits SET settled_amount = ?, status = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
              nextSettled,
              nextStatus,
              now,
              Number(sp.id),
              userId
            );
          }
        };

        await settleSide(recList, 'RECEIVABLE');
        await settleSide(payList, 'PAYABLE');
      });

      res.json({ success: true, offsetAmount });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to net off balances.');
    }
  });

  app.post('/api/splits/:id/write-off', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const splitId = Number(req.params.id);
      if (!Number.isInteger(splitId) || splitId <= 0) {
        throw new RouteHttpError(400, 'Invalid split ID.');
      }

      const split = await db.get<any>(
        `SELECT s.*, e.amount AS expense_amount, e.personal_amount
         FROM expense_splits s
         JOIN expense_transactions e ON e.id = s.expense_id
         WHERE s.id = ? AND s.user_id = ?`,
        splitId,
        userId
      );
      if (!split) {
        throw new RouteHttpError(404, 'Split item not found.');
      }
      if (split.status === 'SETTLED' || split.status === 'WRITTEN_OFF') {
        throw new RouteHttpError(400, 'Split is already closed.');
      }

      const remaining = Math.max(0, roundMoney(Number(split.split_amount) - Number(split.settled_amount)));
      const now = new Date().toISOString();

      await db.transaction(async (tx) => {
        await tx.run(
          `UPDATE expense_splits SET status = 'WRITTEN_OFF', updated_at = ? WHERE id = ? AND user_id = ?`,
          now,
          splitId,
          userId
        );

        // If friend won't pay us back, absorb remaining receivable into our personal expense
        if (split.direction !== 'PAYABLE' && remaining > 0) {
          const curPersonal =
            split.personal_amount !== null && split.personal_amount !== undefined
              ? Number(split.personal_amount)
              : Number(split.expense_amount);
          const nextPersonal = Math.min(
            roundMoney(Number(split.expense_amount)),
            roundMoney(curPersonal + remaining)
          );
          await tx.run(
            `UPDATE expense_transactions SET personal_amount = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
            nextPersonal,
            now,
            Number(split.expense_id),
            userId
          );
        }
      });

      res.json({ success: true });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to write off split.');
    }
  });

  const handleReverseSettlement = async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const settlementId = Number(req.params.id);
      if (!Number.isInteger(settlementId) || settlementId <= 0) {
        throw new RouteHttpError(400, 'Invalid settlement ID.');
      }

      const target = await db.get<any>(
        `SELECT * FROM split_settlements WHERE id = ? AND user_id = ?`,
        settlementId,
        userId
      );
      if (!target) {
        throw new RouteHttpError(404, 'Settlement record not found.');
      }

      const now = new Date().toISOString();

      await db.transaction(async (tx) => {
        // If this was part of a mutual NET_OFFSET batch, reverse the whole batch together so both sides stay balanced
        const rowsToReverse =
          target.payment_method === 'NET_OFFSET' && target.batch_ref
            ? await tx.all<any>(
                `SELECT * FROM split_settlements WHERE user_id = ? AND batch_ref = ?`,
                userId,
                target.batch_ref
              )
            : [target];

        for (const st of rowsToReverse) {
          const split = await tx.get<any>(
            `SELECT * FROM expense_splits WHERE id = ? AND user_id = ?`,
            Number(st.split_id),
            userId
          );
          if (split) {
            const nextSettled = Math.max(0, roundMoney(Number(split.settled_amount) - Number(st.amount)));
            const nextStatus: SplitStatus = nextSettled <= 0.009 ? 'PENDING' : 'PARTIAL';
            await tx.run(
              `UPDATE expense_splits SET settled_amount = ?, status = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
              nextSettled,
              nextStatus,
              now,
              Number(split.id),
              userId
            );
          }

          if (st.payment_method === 'BANK' && st.bank_account_id) {
            const bank = await tx.get<any>(
              `SELECT * FROM bank_accounts WHERE id = ? AND user_id = ?`,
              Number(st.bank_account_id),
              userId
            );
            if (bank) {
              const nextBal =
                st.direction === 'PAYABLE'
                  ? roundMoney(Number(bank.current_balance) + Number(st.amount))
                  : roundMoney(Number(bank.current_balance) - Number(st.amount));
              await tx.run(
                `UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
                nextBal,
                now,
                Number(bank.id),
                userId
              );
            }
          } else if (st.payment_method === 'CREDIT_CARD' && st.credit_card_id) {
            const card = await tx.get<any>(
              `SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`,
              Number(st.credit_card_id),
              userId
            );
            if (card) {
              const nextOut = Math.max(0, roundMoney(Number(card.current_outstanding) - Number(st.amount)));
              await tx.run(
                `UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
                nextOut,
                now,
                Number(card.id),
                userId
              );
            }
          }

          await tx.run(
            `DELETE FROM transaction_ledger WHERE ref_table = 'split_settlements' AND ref_id = ? AND user_id = ?`,
            Number(st.id),
            userId
          );
          await tx.run(
            `DELETE FROM split_settlements WHERE id = ? AND user_id = ?`,
            Number(st.id),
            userId
          );
          await tx.run(
            `INSERT INTO audit_logs (user_id, entity_type, entity_id, tx_code, action, original_values, changed_values, timestamp)
             VALUES (?, 'SPLIT_SETTLEMENT', ?, ?, 'DELETE', ?, NULL, ?)`,
            userId,
            Number(st.id),
            st.tx_code,
            JSON.stringify(st),
            now
          );
        }
      });

      res.json({ success: true });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to reverse settlement.');
    }
  };

  app.delete('/api/splits/settlements/:id', requireAuth, handleReverseSettlement);
  app.post('/api/splits/settlements/:id/reverse', requireAuth, handleReverseSettlement);

  // Rename or merge a friend contact across all split & settlement records
  app.post('/api/splits/rename-person', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const oldName = typeof req.body.old_name === 'string' ? req.body.old_name.trim() : '';
      const newName = typeof req.body.new_name === 'string' ? req.body.new_name.trim() : '';
      if (!oldName || !newName) {
        throw new RouteHttpError(400, 'Both old_name and new_name are required.');
      }
      if (newName.length > 60) {
        throw new RouteHttpError(400, 'Friend name cannot exceed 60 characters.');
      }
      const now = new Date().toISOString();
      const r = await db.run(
        `UPDATE expense_splits
         SET person_name = ?, updated_at = ?
         WHERE user_id = ? AND LOWER(TRIM(person_name)) = LOWER(TRIM(?))`,
        newName,
        now,
        userId,
        oldName
      );
      res.json({ success: true, updatedCount: Number(r.changes || 0) });
    } catch (err) {
      handleRouteErr(res, err, 'Failed to update friend name.');
    }
  });
}
