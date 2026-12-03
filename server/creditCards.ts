import type { AppDb } from './db.ts';
import { roundMoney } from './db.ts';
import { computeCardCycleDates, computeCardMetrics } from '../src/lib/creditCardCycle.ts';
import type { CreditCard, CreditCardPayment, CreditCardSummary } from '../src/types.ts';

export interface CreditCardRow {
  id: number;
  user_id: number;
  card_name: string;
  last4: string;
  network: string;
  credit_limit: number;
  opening_outstanding: number;
  current_outstanding: number;
  billing_day: number;
  due_day: number;
  monthly_soft_cap: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface CreditCardPaymentRow {
  id: number;
  user_id: number;
  card_id: number;
  card_name: string;
  last4: string;
  from_bank_id: number;
  from_bank_name: string;
  amount: number;
  payment_date: string;
  month: string;
  tx_code: string;
  notes: string;
  created_at: string;
}

export function getIstTodayIso(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

export function buildCreditCardBatchStatements(
  userId: number,
  activeMonth: string,
  refDateIso = getIstTodayIso()
): {
  targetMonth: string;
  refDateIso: string;
  stmts: Array<{ sql: string; args?: any[] }>;
} {
  const targetMonth = /^\d{4}-\d{2}$/.test(activeMonth) ? activeMonth : refDateIso.slice(0, 7);

  // Earliest possible lastStatementDate is ~32 days prior to refDateIso
  const refParts = refDateIso.split('-').map(Number);
  const cutoffDate = new Date(Date.UTC(refParts[0], (refParts[1] || 1) - 1, (refParts[2] || 1) - 35));
  const unbilledScanCutoff = cutoffDate.toISOString().slice(0, 10);

  return {
    targetMonth,
    refDateIso,
    stmts: [
      // 0: cards
      {
        sql: `SELECT id, user_id, card_name, COALESCE(last4, '') AS last4, COALESCE(network, 'Visa') AS network,
                     credit_limit, opening_outstanding, current_outstanding, billing_day, due_day,
                     COALESCE(monthly_soft_cap, 0) AS monthly_soft_cap, COALESCE(notes, '') AS notes,
                     created_at, updated_at
              FROM credit_cards WHERE user_id = ? ORDER BY id ASC`,
        args: [userId],
      },
      // 1: month spent per card
      {
        sql: `SELECT credit_card_id, COALESCE(SUM(amount), 0) AS total
              FROM expense_transactions
              WHERE user_id = ? AND credit_card_id IS NOT NULL AND month = ?
              GROUP BY credit_card_id`,
        args: [userId, targetMonth],
      },
      // 2: recent CC expenses for unbilled cycle matching
      {
        sql: `SELECT credit_card_id, expense_date, amount
              FROM expense_transactions
              WHERE user_id = ? AND credit_card_id IS NOT NULL AND expense_date >= ?`,
        args: [userId, unbilledScanCutoff],
      },
      // 3: overall monthly budget from app_settings
      {
        sql: `SELECT value FROM app_settings WHERE user_id = ? AND key = 'cc_overall_monthly_budget'`,
        args: [userId],
      },
      // 4: recent payments
      {
        sql: `SELECT p.id, p.user_id, p.card_id, c.card_name, COALESCE(c.last4, '') AS last4,
                     p.from_bank_id, b.bank_name AS from_bank_name,
                     p.amount, p.payment_date, p.month, p.tx_code, COALESCE(p.notes, '') AS notes, p.created_at
              FROM credit_card_payments p
              JOIN credit_cards c ON c.id = p.card_id
              JOIN bank_accounts b ON b.id = p.from_bank_id
              WHERE p.user_id = ?
              ORDER BY p.payment_date DESC, p.id DESC
              LIMIT 50`,
        args: [userId],
      },
    ],
  };
}

export function hydrateCreditCardData(
  batchResults: any[][],
  refDateIso: string
): {
  creditCards: CreditCard[];
  creditCardSummary: CreditCardSummary;
  creditCardPayments: CreditCardPayment[];
} {
  const rawCards = (batchResults[0] || []) as CreditCardRow[];
  const monthRows = (batchResults[1] || []) as Array<{ credit_card_id: number; total: number }>;
  const recentCcExpenses = (batchResults[2] || []) as Array<{
    credit_card_id: number;
    expense_date: string;
    amount: number;
  }>;
  const settingRow = batchResults[3]?.[0] as { value?: string } | undefined;
  const rawPayments = (batchResults[4] || []) as CreditCardPaymentRow[];

  const monthMap = new Map<number, number>(
    monthRows.map((r) => [Number(r.credit_card_id), roundMoney(Number(r.total || 0))])
  );

  const overallMonthlyBudget = Math.max(0, roundMoney(Number(settingRow?.value || 0) || 0));

  const creditCards: CreditCard[] = rawCards.map((c) => {
    const dates = computeCardCycleDates(c.billing_day, c.due_day, refDateIso);
    let unbilledSum = 0;
    for (const exp of recentCcExpenses) {
      if (Number(exp.credit_card_id) === Number(c.id) && exp.expense_date > dates.lastStatementDate) {
        unbilledSum += Number(exp.amount || 0);
      }
    }
    const rawUnbilled = roundMoney(unbilledSum);
    const month_spent = monthMap.get(Number(c.id)) || 0;
    const metrics = computeCardMetrics({
      creditLimit: Number(c.credit_limit || 0),
      currentOutstanding: Number(c.current_outstanding || 0),
      unbilledAmount: rawUnbilled,
      billingDay: Number(c.billing_day || 15),
      dueDay: Number(c.due_day || 5),
      refDateIso,
    });
    const unbilled_amount = Math.max(
      0,
      roundMoney(Number(c.current_outstanding || 0) - metrics.statement_due)
    );

    return {
      id: c.id,
      card_name: c.card_name,
      last4: c.last4 || '',
      network: c.network || 'Visa',
      credit_limit: roundMoney(Number(c.credit_limit || 0)),
      opening_outstanding: roundMoney(Number(c.opening_outstanding || 0)),
      current_outstanding: roundMoney(Number(c.current_outstanding || 0)),
      available_credit: metrics.available_credit,
      utilization_pct: metrics.utilization_pct,
      billing_day: Number(c.billing_day || 15),
      due_day: Number(c.due_day || 5),
      monthly_soft_cap: roundMoney(Number(c.monthly_soft_cap || 0)),
      month_spent,
      unbilled_amount,
      statement_due: metrics.statement_due,
      last_statement_date: metrics.last_statement_date,
      next_statement_date: metrics.next_statement_date,
      due_date: metrics.due_date,
      days_until_due: metrics.days_until_due,
      notes: c.notes || '',
      created_at: c.created_at,
      updated_at: c.updated_at,
    };
  });

  const totalLimit = roundMoney(creditCards.reduce((s, c) => s + c.credit_limit, 0));
  const totalOutstanding = roundMoney(creditCards.reduce((s, c) => s + c.current_outstanding, 0));
  const totalAvailable = roundMoney(creditCards.reduce((s, c) => s + c.available_credit, 0));
  const totalStatementDue = roundMoney(creditCards.reduce((s, c) => s + c.statement_due, 0));
  const overallMonthSpent = roundMoney(creditCards.reduce((s, c) => s + c.month_spent, 0));
  const overallBudgetRemaining =
    overallMonthlyBudget > 0 ? roundMoney(overallMonthlyBudget - overallMonthSpent) : 0;
  const overallBudgetPct =
    overallMonthlyBudget > 0 ? Math.round((overallMonthSpent / overallMonthlyBudget) * 100) : 0;

  const dueCards = creditCards
    .filter((c) => c.statement_due > 0)
    .sort((a, b) => a.days_until_due - b.days_until_due);
  const firstDue = dueCards[0] || null;

  const creditCardSummary: CreditCardSummary = {
    totalLimit,
    totalOutstanding,
    totalAvailable,
    totalStatementDue,
    overallMonthlyBudget,
    overallMonthSpent,
    overallBudgetRemaining,
    overallBudgetPct,
    nextDueCard: firstDue
      ? {
          id: firstDue.id,
          card_name: firstDue.card_name,
          last4: firstDue.last4,
          statement_due: firstDue.statement_due,
          due_date: firstDue.due_date,
          days_until_due: firstDue.days_until_due,
        }
      : null,
  };

  const creditCardPayments: CreditCardPayment[] = rawPayments.map((p) => ({
    id: p.id,
    card_id: p.card_id,
    card_name: p.card_name,
    last4: p.last4 || '',
    from_bank_id: p.from_bank_id,
    from_bank_name: p.from_bank_name,
    amount: roundMoney(Number(p.amount || 0)),
    payment_date: p.payment_date,
    month: p.month,
    tx_code: p.tx_code,
    notes: p.notes || '',
    created_at: p.created_at,
  }));

  return {
    creditCards,
    creditCardSummary,
    creditCardPayments,
  };
}

export async function getCreditCardBootstrapData(
  db: AppDb,
  userId: number,
  activeMonth: string,
  refDateIso = getIstTodayIso()
): Promise<{
  creditCards: CreditCard[];
  creditCardSummary: CreditCardSummary;
  creditCardPayments: CreditCardPayment[];
}> {
  const prep = buildCreditCardBatchStatements(userId, activeMonth, refDateIso);
  const results = await db.readBatch(prep.stmts);
  return hydrateCreditCardData(results, prep.refDateIso);
}
