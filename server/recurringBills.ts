import type { Express, NextFunction, Request, Response } from 'express';
import type { AppDb } from './db.ts';
import { generateTxCode, roundMoney } from './db.ts';
import { getIstTodayIso, type CreditCardRow } from './creditCards.ts';
import type {
  RecurringBill,
  RecurringBillStatus,
  RecurringBillSummary,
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

interface RawRecurringBillRow {
  id: number;
  user_id: number;
  title: string;
  amount: number;
  category_id: number;
  category_name: string;
  bank_account_id: number | null;
  bank_name: string;
  credit_card_id: number | null;
  card_name: string;
  card_last4: string;
  payment_method: string;
  due_day: number;
  remind_days_before: number;
  notes: string;
  is_active: number;
  last_paid_month: string;
  last_paid_date: string;
  last_paid_amount: number | null;
  skipped_month: string;
  last_reminded_date: string;
  created_at: string;
  updated_at: string;
}

function isValidDateStr(v: unknown): v is string {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
}

function parsePositiveAmount(value: unknown, label: string): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    throw new RouteHttpError(400, `${label} must be a positive number.`);
  }
  return roundMoney(num);
}

function formatINRSimple(amount: number): string {
  return `₹${roundMoney(amount).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function getDaysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

export function diffIsoDays(fromIso: string, toIso: string): number {
  const [fy, fm, fd] = fromIso.split('-').map(Number);
  const [ty, tm, td] = toIso.split('-').map(Number);
  const fromMs = Date.UTC(fy, (fm || 1) - 1, fd || 1);
  const toMs = Date.UTC(ty, (tm || 1) - 1, td || 1);
  return Math.round((toMs - fromMs) / 86400000);
}

export function hydrateRecurringBill(
  row: RawRecurringBillRow,
  refDateIso = getIstTodayIso()
): RecurringBill {
  const currentMonth = refDateIso.slice(0, 7);
  const [yearStr, monthStr, dayStr] = refDateIso.split('-');
  const year = Number(yearStr) || 2026;
  const monthNum = Number(monthStr) || 1;
  const todayDay = Number(dayStr) || 1;
  const daysInMonth = getDaysInMonth(year, monthNum);

  const dueDay = Math.min(31, Math.max(1, Math.floor(Number(row.due_day) || 1)));
  const effectiveDueDay = Math.min(dueDay, daysInMonth);
  const dueDateThisMonth = `${currentMonth}-${String(effectiveDueDay).padStart(2, '0')}`;
  const daysUntilDue = effectiveDueDay - todayDay;
  const remindDaysBefore = Math.min(14, Math.max(0, Math.floor(Number(row.remind_days_before ?? 2))));

  const isActive = Number(row.is_active) === 1;
  const isPaidThisMonth = (row.last_paid_month || '') === currentMonth;
  const isSkippedThisMonth = (row.skipped_month || '') === currentMonth;
  const needsConfirmation =
    isActive && !isPaidThisMonth && !isSkippedThisMonth && daysUntilDue <= remindDaysBefore;

  let status: RecurringBillStatus;
  if (!isActive) {
    status = 'PAUSED';
  } else if (isPaidThisMonth) {
    status = 'PAID';
  } else if (isSkippedThisMonth) {
    status = 'SKIPPED';
  } else if (daysUntilDue < 0) {
    status = 'OVERDUE';
  } else if (daysUntilDue === 0) {
    status = 'DUE_TODAY';
  } else if (daysUntilDue <= remindDaysBefore) {
    status = 'UPCOMING';
  } else {
    status = 'SCHEDULED';
  }

  const paymentMethod =
    String(row.payment_method || 'BANK').toUpperCase() === 'CREDIT_CARD' && row.credit_card_id
      ? 'CREDIT_CARD'
      : 'BANK';

  return {
    id: Number(row.id),
    title: row.title,
    amount: roundMoney(row.amount),
    category_id: Number(row.category_id),
    category_name: row.category_name || '',
    payment_method: paymentMethod,
    bank_account_id: row.bank_account_id ? Number(row.bank_account_id) : null,
    bank_name: row.bank_name || '',
    credit_card_id: row.credit_card_id ? Number(row.credit_card_id) : null,
    card_name: row.card_name || '',
    card_last4: row.card_last4 || '',
    due_day: dueDay,
    effective_due_day: effectiveDueDay,
    due_date_this_month: dueDateThisMonth,
    days_until_due: daysUntilDue,
    remind_days_before: remindDaysBefore,
    notes: row.notes || '',
    is_active: isActive ? 1 : 0,
    last_paid_month: row.last_paid_month || '',
    last_paid_date: row.last_paid_date || '',
    last_paid_amount:
      row.last_paid_amount !== null && row.last_paid_amount !== undefined
        ? roundMoney(row.last_paid_amount)
        : null,
    skipped_month: row.skipped_month || '',
    last_reminded_date: row.last_reminded_date || '',
    is_paid_this_month: isPaidThisMonth,
    is_skipped_this_month: isSkippedThisMonth,
    needs_confirmation: needsConfirmation,
    status,
    created_at: row.created_at,
    updated_at: row.updated_at || row.created_at,
  };
}

function billSortRank(bill: RecurringBill): number {
  switch (bill.status) {
    case 'OVERDUE':
      return 0;
    case 'DUE_TODAY':
      return 1;
    case 'UPCOMING':
      return 2;
    case 'SCHEDULED':
      return 3;
    case 'PAID':
      return 4;
    case 'SKIPPED':
      return 5;
    case 'PAUSED':
      return 6;
  }
}

export async function getRecurringBillsOverview(
  db: AppDb,
  userId: number,
  refDateIso = getIstTodayIso()
): Promise<{ bills: RecurringBill[]; summary: RecurringBillSummary }> {
  const rows = (await db
    .prepare(
      `
      SELECT
        r.*,
        COALESCE(c.name, '') AS category_name,
        COALESCE(b.bank_name, '') AS bank_name,
        COALESCE(cc.card_name, '') AS card_name,
        COALESCE(cc.last4, '') AS card_last4
      FROM recurring_bills r
      LEFT JOIN categories c ON c.id = r.category_id
      LEFT JOIN bank_accounts b ON b.id = r.bank_account_id
      LEFT JOIN credit_cards cc ON cc.id = r.credit_card_id
      WHERE r.user_id = ?
      ORDER BY r.due_day ASC, r.id ASC
    `
    )
    .all(userId)) as RawRecurringBillRow[];

  const bills = rows
    .map((r) => hydrateRecurringBill(r, refDateIso))
    .sort((a, b) => {
      const rankDiff = billSortRank(a) - billSortRank(b);
      if (rankDiff !== 0) return rankDiff;
      if (a.effective_due_day !== b.effective_due_day) {
        return a.effective_due_day - b.effective_due_day;
      }
      return a.id - b.id;
    });

  let activeCount = 0;
  let monthlyTotal = 0;
  let paidTotal = 0;
  let remainingTotal = 0;
  let dueCount = 0;
  let overdueCount = 0;

  for (const bill of bills) {
    if (bill.is_active !== 1) continue;
    activeCount++;
    if (!bill.is_skipped_this_month) {
      monthlyTotal = roundMoney(monthlyTotal + bill.amount);
    }
    if (bill.is_paid_this_month) {
      paidTotal = roundMoney(paidTotal + (bill.last_paid_amount ?? bill.amount));
    } else if (!bill.is_skipped_this_month) {
      remainingTotal = roundMoney(remainingTotal + bill.amount);
    }
    if (bill.needs_confirmation) {
      dueCount++;
      if (bill.status === 'OVERDUE') overdueCount++;
    }
  }

  return {
    bills,
    summary: {
      activeCount,
      monthlyTotal,
      paidTotal,
      remainingTotal,
      dueCount,
      overdueCount,
    },
  };
}

export function shouldSendRecurringPush(bill: RecurringBill, todayIso: string): boolean {
  if (bill.is_active !== 1 || bill.is_paid_this_month || bill.is_skipped_this_month) {
    return false;
  }
  if (!bill.needs_confirmation) return false;
  if (bill.last_reminded_date === todayIso) return false;

  if (
    bill.days_until_due === bill.remind_days_before ||
    bill.days_until_due === 1 ||
    bill.days_until_due === 0
  ) {
    return true;
  }
  if (bill.days_until_due < 0) {
    if (!bill.last_reminded_date) return true;
    return diffIsoDays(bill.last_reminded_date, todayIso) >= 2;
  }
  return false;
}

async function validateOwnedReferences(
  db: AppDb,
  userId: number,
  categoryId: number,
  paymentMethod: 'BANK' | 'CREDIT_CARD',
  bankAccountId: number | null,
  creditCardId: number | null
): Promise<void> {
  const cat = await db
    .prepare(`SELECT id FROM categories WHERE id = ? AND user_id = ?`)
    .get(categoryId, userId);
  if (!cat) {
    throw new RouteHttpError(404, 'Selected category not found.');
  }

  if (paymentMethod === 'CREDIT_CARD') {
    if (!creditCardId || creditCardId <= 0) {
      throw new RouteHttpError(400, 'Please select a valid credit card.');
    }
    const card = await db
      .prepare(`SELECT id FROM credit_cards WHERE id = ? AND user_id = ?`)
      .get(creditCardId, userId);
    if (!card) {
      throw new RouteHttpError(404, 'Selected credit card not found.');
    }
  } else {
    if (!bankAccountId || bankAccountId <= 0) {
      throw new RouteHttpError(400, 'Please select a valid bank account.');
    }
    const bank = await db
      .prepare(`SELECT id FROM bank_accounts WHERE id = ? AND user_id = ?`)
      .get(bankAccountId, userId);
    if (!bank) {
      throw new RouteHttpError(404, 'Selected bank account not found.');
    }
  }
}

export function registerRecurringBillRoutes(
  app: Express,
  getDb: () => AppDb,
  requireAuth: RequireAuthMiddleware
): void {
  app.get('/api/recurring-bills', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const data = await getRecurringBillsOverview(db, userId);
      res.json(data);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || 'Failed to fetch recurring bills.' });
    }
  });

  app.post('/api/recurring-bills', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const title = typeof req.body.title === 'string' ? req.body.title.trim() : '';
      const amount = parsePositiveAmount(req.body.amount, 'Bill amount');
      const categoryId = Number(req.body.category_id);
      const rawPm = typeof req.body.payment_method === 'string' ? req.body.payment_method.toUpperCase() : 'BANK';
      const paymentMethod: 'BANK' | 'CREDIT_CARD' =
        rawPm === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'BANK';
      const bankAccountId =
        paymentMethod === 'BANK' && Number(req.body.bank_account_id) > 0
          ? Number(req.body.bank_account_id)
          : null;
      const creditCardId =
        paymentMethod === 'CREDIT_CARD' && Number(req.body.credit_card_id) > 0
          ? Number(req.body.credit_card_id)
          : null;
      const dueDay = Math.min(31, Math.max(1, Math.floor(Number(req.body.due_day) || 1)));
      const remindDaysBefore = Math.min(
        14,
        Math.max(0, Math.floor(Number(req.body.remind_days_before ?? 2)))
      );
      const notes = typeof req.body.notes === 'string' ? req.body.notes.trim().slice(0, 300) : '';

      if (!title) {
        throw new RouteHttpError(400, 'Title is required for recurring bill.');
      }
      if (!Number.isInteger(categoryId) || categoryId <= 0) {
        throw new RouteHttpError(400, 'Please select a valid category.');
      }

      await validateOwnedReferences(
        db,
        userId,
        categoryId,
        paymentMethod,
        bankAccountId,
        creditCardId
      );

      const now = new Date().toISOString();
      const result = await db
        .prepare(
          `INSERT INTO recurring_bills (
            user_id, title, amount, category_id, bank_account_id, credit_card_id,
            payment_method, due_day, remind_days_before, notes, is_active,
            last_paid_month, last_paid_date, last_paid_amount, skipped_month,
            last_reminded_date, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '', '', NULL, '', '', ?, ?)`
        )
        .run(
          userId,
          title.slice(0, 120),
          amount,
          categoryId,
          bankAccountId,
          creditCardId,
          paymentMethod,
          dueDay,
          remindDaysBefore,
          notes,
          now,
          now
        );

      res.status(201).json({ id: Number(result.lastInsertRowid) });
    } catch (err: any) {
      if (err instanceof RouteHttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to create recurring bill.' });
      }
    }
  });

  app.patch('/api/recurring-bills/:id', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new RouteHttpError(400, 'Invalid recurring bill ID.');
      }

      const existing = (await db
        .prepare(`SELECT * FROM recurring_bills WHERE id = ? AND user_id = ?`)
        .get(id, userId)) as RawRecurringBillRow | undefined;

      if (!existing) {
        throw new RouteHttpError(404, 'Recurring bill not found.');
      }

      const now = new Date().toISOString();
      const todayIso = getIstTodayIso();
      const currentMonth = todayIso.slice(0, 7);
      const action = typeof req.body.action === 'string' ? req.body.action : '';

      if (action === 'skip') {
        await db
          .prepare(`UPDATE recurring_bills SET skipped_month = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(currentMonth, now, id, userId);
        res.json({ success: true, skipped_month: currentMonth });
        return;
      }

      if (action === 'unskip') {
        await db
          .prepare(`UPDATE recurring_bills SET skipped_month = '', updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(now, id, userId);
        res.json({ success: true });
        return;
      }

      if (action === 'toggle_active') {
        const nextActive = Number(existing.is_active) === 1 ? 0 : 1;
        await db
          .prepare(`UPDATE recurring_bills SET is_active = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
          .run(nextActive, now, id, userId);
        res.json({ success: true, is_active: nextActive });
        return;
      }

      const title =
        req.body.title !== undefined
          ? String(req.body.title || '').trim()
          : existing.title;
      if (!title) {
        throw new RouteHttpError(400, 'Title is required for recurring bill.');
      }
      const amount =
        req.body.amount !== undefined
          ? parsePositiveAmount(req.body.amount, 'Bill amount')
          : roundMoney(existing.amount);
      const categoryId =
        req.body.category_id !== undefined
          ? Number(req.body.category_id)
          : Number(existing.category_id);

      const rawPm =
        req.body.payment_method !== undefined
          ? String(req.body.payment_method).toUpperCase()
          : String(existing.payment_method || 'BANK').toUpperCase();
      const paymentMethod: 'BANK' | 'CREDIT_CARD' =
        rawPm === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'BANK';

      const bankAccountId =
        paymentMethod === 'BANK'
          ? req.body.bank_account_id !== undefined
            ? Number(req.body.bank_account_id)
            : existing.bank_account_id
          : null;
      const creditCardId =
        paymentMethod === 'CREDIT_CARD'
          ? req.body.credit_card_id !== undefined
            ? Number(req.body.credit_card_id)
            : existing.credit_card_id
          : null;

      await validateOwnedReferences(
        db,
        userId,
        categoryId,
        paymentMethod,
        bankAccountId,
        creditCardId
      );

      const dueDay =
        req.body.due_day !== undefined
          ? Math.min(31, Math.max(1, Math.floor(Number(req.body.due_day) || 1)))
          : Number(existing.due_day);
      const remindDaysBefore =
        req.body.remind_days_before !== undefined
          ? Math.min(14, Math.max(0, Math.floor(Number(req.body.remind_days_before) || 0)))
          : Number(existing.remind_days_before ?? 2);
      const notes =
        req.body.notes !== undefined
          ? String(req.body.notes || '').trim().slice(0, 300)
          : existing.notes || '';
      const isActive =
        req.body.is_active !== undefined ? (Number(req.body.is_active) === 1 ? 1 : 0) : Number(existing.is_active);

      await db
        .prepare(
          `UPDATE recurring_bills
           SET title = ?, amount = ?, category_id = ?, bank_account_id = ?, credit_card_id = ?,
               payment_method = ?, due_day = ?, remind_days_before = ?, notes = ?, is_active = ?, updated_at = ?
           WHERE id = ? AND user_id = ?`
        )
        .run(
          title.slice(0, 120),
          amount,
          categoryId,
          bankAccountId,
          creditCardId,
          paymentMethod,
          dueDay,
          remindDaysBefore,
          notes,
          isActive,
          now,
          id,
          userId
        );

      res.json({ success: true });
    } catch (err: any) {
      if (err instanceof RouteHttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to update recurring bill.' });
      }
    }
  });

  app.delete('/api/recurring-bills/:id', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new RouteHttpError(400, 'Invalid recurring bill ID.');
      }
      const del = await db
        .prepare(`DELETE FROM recurring_bills WHERE id = ? AND user_id = ?`)
        .run(id, userId);
      if (!del.changes) {
        throw new RouteHttpError(404, 'Recurring bill not found.');
      }
      res.json({ success: true });
    } catch (err: any) {
      if (err instanceof RouteHttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to delete recurring bill.' });
      }
    }
  });

  app.post('/api/recurring-bills/:id/pay', requireAuth, async (req: AuthReq, res: Response) => {
    try {
      const db = getDb();
      const userId = req.user!.id;
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        throw new RouteHttpError(400, 'Invalid recurring bill ID.');
      }

      const bill = (await db
        .prepare(`SELECT * FROM recurring_bills WHERE id = ? AND user_id = ?`)
        .get(id, userId)) as RawRecurringBillRow | undefined;

      if (!bill) {
        throw new RouteHttpError(404, 'Recurring bill not found.');
      }

      const todayIst = getIstTodayIso();
      const paidDate = isValidDateStr(req.body?.paid_date) ? req.body.paid_date : todayIst;
      const targetMonth = paidDate.slice(0, 7);
      const currentIstMonth = todayIst.slice(0, 7);
      const allowDuplicate = Boolean(req.body?.allow_duplicate);

      if (bill.last_paid_month === currentIstMonth && !allowDuplicate) {
        throw new RouteHttpError(409, `"${bill.title}" is already marked as paid for this month.`);
      }

      const paidAmount =
        req.body?.amount !== undefined && req.body?.amount !== null && req.body?.amount !== ''
          ? parsePositiveAmount(req.body.amount, 'Paid amount')
          : roundMoney(bill.amount);

      const recordExpense = req.body?.record_expense !== false;
      const rawPm =
        typeof req.body?.payment_method === 'string'
          ? req.body.payment_method.toUpperCase()
          : String(bill.payment_method || 'BANK').toUpperCase();
      const paymentMethod: 'BANK' | 'CREDIT_CARD' =
        rawPm === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'BANK';

      const bankAccountId =
        paymentMethod === 'BANK'
          ? req.body?.bank_account_id
            ? Number(req.body.bank_account_id)
            : bill.bank_account_id
          : null;
      const creditCardId =
        paymentMethod === 'CREDIT_CARD'
          ? req.body?.credit_card_id
            ? Number(req.body.credit_card_id)
            : bill.credit_card_id
          : null;

      const now = new Date().toISOString();

      await db.transaction(async () => {
        if (recordExpense) {
          const catRow = (await db
            .prepare(`SELECT id, name FROM categories WHERE id = ? AND user_id = ?`)
            .get(bill.category_id, userId)) as { id: number; name: string } | undefined;
          if (!catRow) {
            throw new RouteHttpError(404, 'Category associated with this bill no longer exists.');
          }

          const txCode = await generateTxCode(db, userId, 'EXP');
          const noteText = bill.notes
            ? `${bill.notes} (Recurring bill)`
            : 'Confirmed recurring bill payment';

          if (paymentMethod === 'CREDIT_CARD') {
            if (!creditCardId) {
              throw new RouteHttpError(400, 'Please select a credit card for this payment.');
            }
            const card = (await db
              .prepare(`SELECT * FROM credit_cards WHERE id = ? AND user_id = ?`)
              .get(creditCardId, userId)) as CreditCardRow | undefined;
            if (!card) {
              throw new RouteHttpError(404, 'Credit card associated with this bill no longer exists.');
            }
            const availableCredit = roundMoney(card.credit_limit - card.current_outstanding);
            if (card.credit_limit > 0 && availableCredit < paidAmount) {
              throw new RouteHttpError(
                400,
                `Exceeds available credit limit on "${card.card_name}". Available: ${formatINRSimple(Math.max(0, availableCredit))}.`
              );
            }

            const expResult = await db
              .prepare(
                `INSERT INTO expense_transactions (
                  user_id, tx_code, expense_date, month, category_id, subcategory, amount,
                  bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'Recurring Bill', ?, NULL, ?, 'CREDIT_CARD', ?, ?, ?, ?)`
              )
              .run(
                userId,
                txCode,
                paidDate,
                targetMonth,
                bill.category_id,
                paidAmount,
                card.id,
                bill.title,
                noteText,
                now,
                now
              );

            const expId = Number(expResult.lastInsertRowid);
            await db
              .prepare(`UPDATE credit_cards SET current_outstanding = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
              .run(roundMoney(card.current_outstanding + paidAmount), now, card.id, userId);

            await db
              .prepare(
                `INSERT INTO transaction_ledger (
                  user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month,
                  bank_account_id, category_id, amount, direction, summary, created_at
                ) VALUES (?, 'EXPENSE', 'expense_transactions', ?, ?, ?, ?, NULL, ?, ?, 'DEBIT', ?, ?)`
              )
              .run(
                userId,
                expId,
                txCode,
                paidDate,
                targetMonth,
                bill.category_id,
                paidAmount,
                `Recurring bill: ${bill.title} (${card.card_name})`,
                now
              );
          } else {
            if (!bankAccountId) {
              throw new RouteHttpError(400, 'Please select a bank account for this payment.');
            }
            const bank = (await db
              .prepare(`SELECT id, bank_name, current_balance FROM bank_accounts WHERE id = ? AND user_id = ?`)
              .get(bankAccountId, userId)) as
              | { id: number; bank_name: string; current_balance: number }
              | undefined;
            if (!bank) {
              throw new RouteHttpError(404, 'Bank account associated with this bill no longer exists.');
            }

            const expResult = await db
              .prepare(
                `INSERT INTO expense_transactions (
                  user_id, tx_code, expense_date, month, category_id, subcategory, amount,
                  bank_account_id, credit_card_id, payment_method, description, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, 'Recurring Bill', ?, ?, NULL, 'BANK', ?, ?, ?, ?)`
              )
              .run(
                userId,
                txCode,
                paidDate,
                targetMonth,
                bill.category_id,
                paidAmount,
                bank.id,
                bill.title,
                noteText,
                now,
                now
              );

            const expId = Number(expResult.lastInsertRowid);
            await db
              .prepare(`UPDATE bank_accounts SET current_balance = ?, updated_at = ? WHERE id = ? AND user_id = ?`)
              .run(roundMoney(bank.current_balance - paidAmount), now, bank.id, userId);

            await db
              .prepare(
                `INSERT INTO transaction_ledger (
                  user_id, tx_type, ref_table, ref_id, tx_code, tx_date, month,
                  bank_account_id, category_id, amount, direction, summary, created_at
                ) VALUES (?, 'EXPENSE', 'expense_transactions', ?, ?, ?, ?, ?, ?, ?, 'DEBIT', ?, ?)`
              )
              .run(
                userId,
                expId,
                txCode,
                paidDate,
                targetMonth,
                bank.id,
                bill.category_id,
                paidAmount,
                `Recurring bill: ${bill.title}`,
                now
              );
          }
        }

        await db
          .prepare(
            `UPDATE recurring_bills
             SET last_paid_month = ?, last_paid_date = ?, last_paid_amount = ?, skipped_month = '', updated_at = ?
             WHERE id = ? AND user_id = ?`
          )
          .run(currentIstMonth, paidDate, paidAmount, now, id, userId);
      });

      res.json({
        success: true,
        message: recordExpense
          ? `Confirmed & logged ${formatINRSimple(paidAmount)} for "${bill.title}".`
          : `Marked "${bill.title}" as paid for this month.`,
      });
    } catch (err: any) {
      if (err instanceof RouteHttpError) {
        res.status(err.status).json({ error: err.message });
      } else {
        res.status(500).json({ error: err?.message || 'Failed to confirm recurring bill payment.' });
      }
    }
  });
}
