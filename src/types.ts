export type NavPage =
  | 'dashboard'
  | 'history'
  | 'vault'
  | 'reports'
  | 'banks'
  | 'categories'
  | 'add-money'
  | 'add-expense';

export interface BankAccount {
  id: number;
  bank_name: string;
  nickname: string;
  opening_balance: number;
  current_balance: number;
  created_at: string;
  updated_at: string;
}

export interface CreditCard {
  id: number;
  card_name: string;
  last4: string;
  network: string;
  credit_limit: number;
  opening_outstanding: number;
  current_outstanding: number;
  available_credit: number;
  utilization_pct: number;
  billing_day: number;
  due_day: number;
  monthly_soft_cap: number;
  month_spent: number;
  unbilled_amount: number;
  statement_due: number;
  last_statement_date: string;
  next_statement_date: string;
  due_date: string;
  days_until_due: number;
  notes: string;
  created_at: string;
  updated_at: string;
}

export type TrackerKind = 'trip' | 'medical' | 'event' | 'project' | 'custom';
export type TrackerStatus = 'active' | 'completed' | 'archived';

export interface ExpenseTracker {
  id: number;
  name: string;
  kind: TrackerKind;
  budget_amount: number;
  start_date: string;
  end_date: string;
  status: TrackerStatus;
  color: string;
  notes: string;
  total_paid: number;
  personal_spent: number;
  expense_count: number;
  created_at: string;
  updated_at: string;
}

export interface TrackerDetailSummary {
  tracker: ExpenseTracker;
  categoryBreakdown: Array<{
    category_id: number;
    category_name: string;
    total_paid: number;
    personal_spent: number;
    count: number;
  }>;
  expenses: UnifiedTransaction[];
}

export type SplitMode = 'NONE' | 'SPLIT' | 'FOR_OTHERS' | 'FRIEND_PAID';
export type SplitDirection = 'RECEIVABLE' | 'PAYABLE';
export type SplitStatus = 'PENDING' | 'PARTIAL' | 'SETTLED' | 'WRITTEN_OFF';

export interface ExpenseSplitInput {
  person_name: string;
  split_amount: number;
  notes?: string;
}

export interface ExpenseSplitItem {
  id: number;
  expense_id: number;
  direction: SplitDirection;
  person_name: string;
  split_amount: number;
  settled_amount: number;
  remaining_amount: number;
  status: SplitStatus;
  notes: string;
  tx_code?: string;
  expense_date?: string;
  description?: string;
  category_name?: string;
  total_expense_amount?: number;
  personal_amount?: number;
  tracker_id?: number | null;
  tracker_name?: string;
  created_at: string;
  updated_at: string;
}

export interface SplitSettlementItem {
  id: number;
  split_id: number;
  direction: SplitDirection;
  person_name: string;
  expense_id: number;
  expense_description: string;
  bank_account_id: number | null;
  bank_name: string;
  credit_card_id: number | null;
  card_name: string;
  payment_method: 'BANK' | 'CREDIT_CARD' | 'NET_OFFSET';
  amount: number;
  settlement_date: string;
  month: string;
  tx_code: string;
  batch_ref: string;
  notes: string;
  created_at: string;
}

export interface SplitPersonSummary {
  person_name: string;
  receivable_pending: number;
  payable_pending: number;
  net_balance: number;
  pending_count: number;
  items: ExpenseSplitItem[];
}

export interface SplitOverviewSummary {
  totalReceivablePending: number;
  totalPayablePending: number;
  netBalance: number;
  peopleCount: number;
}

export interface BankLedgerItem {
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
}

export interface BankTransactionsResponse {
  bank: BankAccount;
  summary: {
    totalCredits: number;
    totalDebits: number;
    netChange: number;
    count: number;
  };
  months: string[];
  transactions: BankLedgerItem[];
}

export interface CardLedgerItem {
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
}

export interface CardTransactionsResponse {
  card: CreditCard | null;
  cardsCount: number;
  summary: {
    totalLimit: number;
    totalOutstanding: number;
    totalSpent: number;
    totalPayments: number;
    netChange: number;
    count: number;
  };
  months: string[];
  transactions: CardLedgerItem[];
}

export interface CreditCardPayment {
  id: number;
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

export interface CreditCardSummary {
  totalLimit: number;
  totalOutstanding: number;
  totalAvailable: number;
  totalStatementDue: number;
  overallMonthlyBudget: number;
  overallMonthSpent: number;
  overallBudgetRemaining: number;
  overallBudgetPct: number;
  nextDueCard: {
    id: number;
    card_name: string;
    last4: string;
    statement_due: number;
    due_date: string;
    days_until_due: number;
  } | null;
}

export interface AccountTransfer {
  id: number;
  from_bank_id: number;
  from_bank_name: string;
  to_bank_id: number;
  to_bank_name: string;
  amount: number;
  transfer_date: string;
  month: string;
  tx_code: string;
  notes: string;
  created_at: string;
}

export type RecurringBillStatus =
  | 'PAUSED'
  | 'PAID'
  | 'SKIPPED'
  | 'OVERDUE'
  | 'DUE_TODAY'
  | 'UPCOMING'
  | 'SCHEDULED';

export interface RecurringBill {
  id: number;
  title: string;
  amount: number;
  category_id: number;
  category_name: string;
  payment_method: 'BANK' | 'CREDIT_CARD';
  bank_account_id: number | null;
  bank_name: string;
  credit_card_id: number | null;
  card_name: string;
  card_last4: string;
  due_day: number;
  effective_due_day: number;
  due_date_this_month: string;
  days_until_due: number;
  remind_days_before: number;
  notes: string;
  is_active: number;
  last_paid_month: string;
  last_paid_date: string;
  last_paid_amount: number | null;
  skipped_month: string;
  last_reminded_date: string;
  is_paid_this_month: boolean;
  is_skipped_this_month: boolean;
  needs_confirmation: boolean;
  status: RecurringBillStatus;
  created_at: string;
  updated_at?: string;
}

export interface RecurringBillSummary {
  activeCount: number;
  monthlyTotal: number;
  paidTotal: number;
  remainingTotal: number;
  dueCount: number;
  overdueCount: number;
}

export interface CategorySummary {
  id: number;
  name: string;
  is_default: number;
  notes: string;
  monthly_budget: number;
  created_at: string;
  allocated_amount: number;
  spent_amount: number;
  spent_in_period?: number;
  remaining_balance: number;
}

export interface PeriodSummary {
  selectedMonth: string; // 'YYYY-MM' or 'all'
  availableMonths: string[];
  periodIncome: number;
  periodExpenses: number;
  periodNet: number;
  savingsRate: number;
}

export interface AllocationItem {
  category_id: number;
  category_name: string;
  amount: number;
}

export interface UnifiedTransaction {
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
  bank_account_id?: number | null;
  bank_name?: string;
  bank_nickname?: string;
  credit_card_id?: number | null;
  card_name?: string;
  card_last4?: string;
  payment_method?: 'BANK' | 'CREDIT_CARD' | 'FRIEND_PAID' | 'NET_OFFSET';
  source?: string;
  unallocated_amount?: number;
  allocations?: AllocationItem[];
  category_id?: number;
  category_name?: string;
  subcategory?: string;
  description?: string;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface AuthUser {
  id: number;
  username: string;
  display_name: string;
  email?: string;
  avatar_url?: string;
  created_at: string;
}

export interface IncomeCategory {
  id: number;
  name: string;
  is_default: number;
  notes?: string;
  created_at?: string;
}

export interface BootstrapData {
  user: AuthUser;
  needsSetup: boolean;
  bankAccounts: BankAccount[];
  creditCards?: CreditCard[];
  creditCardSummary?: CreditCardSummary;
  creditCardPayments?: CreditCardPayment[];
  categories: CategorySummary[];
  incomeCategories?: IncomeCategory[];
  periodSummary?: PeriodSummary;
  totals: {
    totalBankBalance: number;
    totalIncome: number;
    totalAllocated: number;
    totalUnallocated: number;
    totalExpenses: number;
  };
  recentTransactions: UnifiedTransaction[];
  transfers?: AccountTransfer[];
  trackers?: ExpenseTracker[];
  splitSummary?: SplitOverviewSummary;
  splitContacts?: string[];
  recurringBills?: RecurringBill[];
  recurringSummary?: RecurringBillSummary;
}

export interface AuditLogEntry {
  id: number;
  entity_type: string;
  entity_id: number;
  tx_code: string | null;
  action: 'EDIT' | 'DELETE';
  original_values: Record<string, unknown>;
  changed_values: Record<string, unknown> | null;
  timestamp: string;
}

export interface MonthlyReportInsights {
  isAllTime?: boolean;
  prevMonth: string;
  prevMonthLabel?: string;
  prevExpenses: number;
  expenseDiff: number;
  expenseDiffPct: number;
  topCategoryName: string;
  topCategoryAmount: number;
  topCategoryPct: number;
  savingsRate: number;
  summaryText: string;
  monthsTracked?: number;
  avgMonthlySpend?: number;
  highestSpendMonth?: { month: string; label: string; amount: number } | null;
  bestSavingsMonth?: { month: string; label: string; net: number } | null;
}

export interface ReportTopExpense {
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
}

export interface MonthlyReportResponse {
  selectedMonth: string;
  availableMonths: string[];
  summary: {
    totalIncome: number;
    totalAllocated: number;
    unallocatedIncome: number;
    totalExpenses: number;
    netSavings: number;
    totalMonthlyBudget?: number;
    avgDailySpend?: number;
    projectedMonthSpend?: number;
    elapsedDays?: number;
    daysInMonth?: number;
    isCurrentMonth?: boolean;
    avgMonthlySpend?: number;
  };
  budgetSummary?: {
    cappedCount: number;
    onTrackCount: number;
    nearLimitCount: number;
    overBudgetCount: number;
    totalMonthlyBudget: number;
    totalCappedSpent: number;
  };
  insights?: MonthlyReportInsights;
  categoryBreakdown: Array<{
    id: number;
    name: string;
    allocated_in_period: number;
    spent_in_period: number;
    cumulative_remaining: number;
    monthly_budget?: number;
  }>;
  bankBreakdown: Array<{
    id: number;
    bank_name: string;
    nickname: string;
    current_balance: number;
    inflow_in_period: number;
    outflow_in_period: number;
    direct_expense_in_period?: number;
    card_bill_paid_in_period?: number;
  }>;
  monthlyTrend: Array<{
    month: string;
    income: number;
    expenses: number;
    net: number;
  }>;
  topExpenses?: ReportTopExpense[];
  paymentModeBreakdown?: {
    bankAndCash: number;
    creditCard: number;
    paidByFriend?: number;
    bankCount: number;
    cardCount: number;
    friendPaidCount?: number;
  };
  trackerBreakdown?: Array<{
    id: number;
    name: string;
    kind: TrackerKind;
    status: TrackerStatus;
    budget_amount: number;
    spent_in_period: number;
    total_paid_in_period: number;
    expense_count: number;
  }>;
  creditCardBreakdown?: Array<{
    id: number;
    card_name: string;
    last4: string;
    spent_in_period: number;
    paid_in_period: number;
    current_outstanding: number;
    credit_limit: number;
  }>;
}

export interface AiParsedExpenseItem {
  id: string;
  type?: 'expense' | 'income' | 'settlement';
  description: string;
  amount: number;
  personal_amount?: number;
  split_mode?: SplitMode;
  split_direction?: SplitDirection;
  splits?: ExpenseSplitInput[];
  tracker_id?: number | null;
  tracker_name?: string;
  category_id?: number;
  category_name?: string;
  category_remaining?: number;
  source?: string;
  subcategory?: string;
  notes?: string;
  payment_method?: 'BANK' | 'CREDIT_CARD' | 'FRIEND_PAID';
  bank_account_id: number;
  bank_name: string;
  bank_balance: number;
  credit_card_id?: number | null;
  card_name?: string;
  card_available?: number;
  expense_date: string;
  month: string;
  is_over_budget?: boolean;
  is_over_bank?: boolean;
}

export interface AiParseResponse {
  items: AiParsedExpenseItem[];
  error?: string;
  message?: string;
}

export interface BatchExpensePayloadItem {
  type?: 'expense' | 'income';
  expense_date: string;
  month?: string;
  category_id?: number;
  source?: string;
  subcategory?: string;
  amount: number;
  personal_amount?: number;
  split_mode?: SplitMode;
  splits?: ExpenseSplitInput[];
  tracker_id?: number | null;
  payment_method?: 'BANK' | 'CREDIT_CARD' | 'FRIEND_PAID';
  bank_account_id?: number | null;
  credit_card_id?: number | null;
  description: string;
  notes?: string;
}
