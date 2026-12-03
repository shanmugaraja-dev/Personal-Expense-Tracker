export function roundCardMoney(val: number): number {
  return Math.round((val + Number.EPSILON) * 100) / 100;
}

export function daysInMonth(year: number, month1Based: number): number {
  return new Date(year, month1Based, 0).getDate();
}

export function addMonthsYM(
  year: number,
  month1Based: number,
  delta: number
): { year: number; month: number } {
  const total = year * 12 + (month1Based - 1) + delta;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

export function clampMonthDay(year: number, month1Based: number, day: number): string {
  const safeDay = Math.max(1, Math.min(Math.floor(day || 1), daysInMonth(year, month1Based)));
  const y = String(year).padStart(4, '0');
  const m = String(month1Based).padStart(2, '0');
  const d = String(safeDay).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function diffDaysISO(targetIso: string, baseIso: string): number {
  const [ty, tm, td] = targetIso.split('-').map(Number);
  const [by, bm, bd] = baseIso.split('-').map(Number);
  if (!ty || !tm || !td || !by || !bm || !bd) return 0;
  const targetMs = Date.UTC(ty, tm - 1, td);
  const baseMs = Date.UTC(by, bm - 1, bd);
  return Math.round((targetMs - baseMs) / (1000 * 60 * 60 * 24));
}

export interface CardCycleDates {
  lastStatementDate: string;
  nextStatementDate: string;
  currentCycleDueDate: string;
  nextCycleDueDate: string;
}

export function computeCardCycleDates(
  billingDay: number,
  dueDay: number,
  refDateIso: string
): CardCycleDates {
  const safeBilling = Math.max(1, Math.min(31, Math.floor(billingDay || 1)));
  const safeDue = Math.max(1, Math.min(31, Math.floor(dueDay || 15)));

  const parts = refDateIso.split('-').map(Number);
  const y = parts[0] || new Date().getFullYear();
  const m = parts[1] || new Date().getMonth() + 1;

  const thisMonthStmt = clampMonthDay(y, m, safeBilling);
  let lastStmtYM: { year: number; month: number };
  let nextStmtYM: { year: number; month: number };

  if (refDateIso >= thisMonthStmt) {
    lastStmtYM = { year: y, month: m };
    nextStmtYM = addMonthsYM(y, m, 1);
  } else {
    lastStmtYM = addMonthsYM(y, m, -1);
    nextStmtYM = { year: y, month: m };
  }

  const lastStatementDate = clampMonthDay(lastStmtYM.year, lastStmtYM.month, safeBilling);
  const nextStatementDate = clampMonthDay(nextStmtYM.year, nextStmtYM.month, safeBilling);

  const dueMonthOffset = safeDue <= safeBilling ? 1 : 0;
  const curDueYM = addMonthsYM(lastStmtYM.year, lastStmtYM.month, dueMonthOffset);
  const nextDueYM = addMonthsYM(nextStmtYM.year, nextStmtYM.month, dueMonthOffset);

  return {
    lastStatementDate,
    nextStatementDate,
    currentCycleDueDate: clampMonthDay(curDueYM.year, curDueYM.month, safeDue),
    nextCycleDueDate: clampMonthDay(nextDueYM.year, nextDueYM.month, safeDue),
  };
}

export interface CardComputedMetrics {
  available_credit: number;
  utilization_pct: number;
  statement_due: number;
  last_statement_date: string;
  next_statement_date: string;
  due_date: string;
  days_until_due: number;
}

export function computeCardMetrics(params: {
  creditLimit: number;
  currentOutstanding: number;
  unbilledAmount: number;
  billingDay: number;
  dueDay: number;
  refDateIso: string;
}): CardComputedMetrics {
  const creditLimit = Math.max(0, roundCardMoney(params.creditLimit));
  const outstanding = Math.max(0, roundCardMoney(params.currentOutstanding));
  const unbilled = Math.max(0, roundCardMoney(params.unbilledAmount));

  const available_credit = Math.max(0, roundCardMoney(creditLimit - outstanding));
  const utilization_pct = creditLimit > 0 ? Math.round((outstanding / creditLimit) * 100) : 0;
  const statement_due = Math.max(0, roundCardMoney(outstanding - unbilled));

  const dates = computeCardCycleDates(params.billingDay, params.dueDay, params.refDateIso);
  const due_date = statement_due > 0 ? dates.currentCycleDueDate : dates.nextCycleDueDate;
  const days_until_due = diffDaysISO(due_date, params.refDateIso);

  return {
    available_credit,
    utilization_pct,
    statement_due,
    last_statement_date: dates.lastStatementDate,
    next_statement_date: dates.nextStatementDate,
    due_date,
    days_until_due,
  };
}
