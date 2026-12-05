import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  MinusCircle,
  PlusCircle,
  Sparkles,
  ArrowLeftRight,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Calendar,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  CreditCard as CreditCardIcon,
  AlertTriangle,
  Tag,
  Trash2,
} from 'lucide-react';
import type {
  BankAccount,
  CategorySummary,
  IncomeCategory,
  AiParsedExpenseItem,
  BatchExpensePayloadItem,
  CreditCard,
  CreditCardSummary,
  ExpenseTracker,
  ExpenseSplitInput,
  SplitMode,
} from '../types';
import { SplitExpenseBuilder } from './SplitExpenseBuilder';
import {
  apiFetch,
  currentMonthISO,
  formatDateShort,
  formatINR,
  isNetworkError,
  roundMoney,
  todayISO,
} from '../lib/format';
import { applyOptimisticOfflineUpdate, enqueueSyncItem } from '../lib/offlineDb';
import { syncManager } from '../lib/syncWorker';
import { hapticSuccess } from '../lib/haptics';
import { BottomSheetModal } from './BottomSheetModal';

interface QuickAddModalProps {
  isOpen: boolean;
  onClose: () => void;
  bankAccounts: BankAccount[];
  creditCards?: CreditCard[];
  creditCardSummary?: CreditCardSummary;
  categories: CategorySummary[];
  incomeCategories?: IncomeCategory[];
  preselectedCategoryId?: number;
  preselectedTrackerId?: number | null;
  trackers?: ExpenseTracker[];
  splitContacts?: string[];
  initialTab?: 'ai' | 'expense' | 'income' | 'transfer';
  onSuccess: () => Promise<void>;
}

const getYesterdayISO = (): string => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
};

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  isOpen,
  onClose,
  bankAccounts,
  creditCards = [],
  creditCardSummary,
  categories,
  incomeCategories = [],
  preselectedCategoryId,
  preselectedTrackerId = null,
  trackers = [],
  splitContacts = [],
  initialTab = 'ai',
  onSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<'ai' | 'expense' | 'income' | 'transfer'>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setError(null);
      setSuccess(null);
    }
  }, [isOpen, initialTab]);

  // Shared state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const todayStr = useMemo(() => todayISO(), []);
  const yesterdayStr = useMemo(() => getYesterdayISO(), []);

  // ================= EXPENSE FORM =================
  const [expAmount, setExpAmount] = useState('');
  const [expCategoryId, setExpCategoryId] = useState<number>(() => {
    if (preselectedCategoryId) return preselectedCategoryId;
    const funded = categories.find((c) => c.remaining_balance > 0);
    return funded?.id ?? categories[0]?.id ?? 0;
  });
  const [expBankId, setExpBankId] = useState<number>(bankAccounts[0]?.id ?? 0);
  const [expPaymentMode, setExpPaymentMode] = useState<'bank' | 'card'>('bank');
  const [expCardId, setExpCardId] = useState<number>(creditCards[0]?.id ?? 0);
  const [expDate, setExpDate] = useState(todayISO());
  const [expSubcategory, setExpSubcategory] = useState('');
  const [expDescription, setExpDescription] = useState('');
  const [expNotes, setExpNotes] = useState('');
  const [showExpAdvanced, setShowExpAdvanced] = useState(false);
  const [expTrackerId, setExpTrackerId] = useState<number | null>(preselectedTrackerId ?? null);
  const [expSplitMode, setExpSplitMode] = useState<SplitMode>('NONE');
  const [expPersonalAmount, setExpPersonalAmount] = useState<number>(0);
  const [expSplits, setExpSplits] = useState<ExpenseSplitInput[]>([]);
  const [creatingQuickTracker, setCreatingQuickTracker] = useState(false);
  const [quickTrackerName, setQuickTrackerName] = useState('');
  const [localTrackers, setLocalTrackers] = useState<ExpenseTracker[]>(trackers);

  useEffect(() => {
    setLocalTrackers(trackers);
  }, [trackers]);

  useEffect(() => {
    if (isOpen) {
      setExpTrackerId(preselectedTrackerId ?? null);
    }
  }, [isOpen, preselectedTrackerId]);

  const activeTrackers = useMemo(
    () => localTrackers.filter((t) => t.status === 'active'),
    [localTrackers]
  );

  const handleQuickCreateTracker = async () => {
    const trimmed = quickTrackerName.trim();
    if (!trimmed) return;
    try {
      const res = await apiFetch<{ tracker: ExpenseTracker | null }>('/api/trackers', {
        method: 'POST',
        body: JSON.stringify({ name: trimmed, kind: 'trip' }),
      });
      if (res.tracker) {
        setLocalTrackers((prev) => [res.tracker!, ...prev]);
        setExpTrackerId(res.tracker.id);
      }
      setQuickTrackerName('');
      setCreatingQuickTracker(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tracker.');
    }
  };

  useEffect(() => {
    if (preselectedCategoryId) {
      setExpCategoryId(preselectedCategoryId);
    }
  }, [preselectedCategoryId]);

  useEffect(() => {
    if (!expBankId && bankAccounts.length > 0) {
      setExpBankId(bankAccounts[0].id);
    }
  }, [bankAccounts, expBankId]);

  useEffect(() => {
    if (!expCardId && creditCards.length > 0) {
      setExpCardId(creditCards[0].id);
    }
  }, [creditCards, expCardId]);

  const selectedExpCategory = useMemo(
    () => categories.find((c) => c.id === expCategoryId) ?? null,
    [categories, expCategoryId]
  );
  const selectedExpBank = useMemo(
    () => bankAccounts.find((b) => b.id === expBankId) ?? null,
    [bankAccounts, expBankId]
  );
  const selectedExpCard = useMemo(
    () => creditCards.find((c) => c.id === expCardId) ?? null,
    [creditCards, expCardId]
  );

  const parsedExpAmount = useMemo(() => {
    const n = Number(expAmount);
    return Number.isFinite(n) && n > 0 ? roundMoney(n) : 0;
  }, [expAmount]);

  const ccBudgetWarning = useMemo(() => {
    if (expPaymentMode !== 'card' || !creditCardSummary || creditCardSummary.overallMonthlyBudget <= 0) {
      return null;
    }
    const expMonth = expDate.slice(0, 7);
    const curMonth = currentMonthISO();
    const baseSpent = expMonth === curMonth ? creditCardSummary.overallMonthSpent : 0;
    const projected = roundMoney(baseSpent + parsedExpAmount);
    const cap = creditCardSummary.overallMonthlyBudget;
    const pct = Math.round((projected / cap) * 100);
    if (projected > cap) {
      return {
        level: 'over' as const,
        message: `Soft warning: exceeds monthly CC cap of ${formatINR(cap)} (projected ${formatINR(projected)}).`,
      };
    }
    if (pct >= 80) {
      return {
        level: 'warn' as const,
        message: `${pct}% of your ${formatINR(cap)} monthly CC budget used (${formatINR(roundMoney(cap - projected))} left).`,
      };
    }
    return null;
  }, [expPaymentMode, creditCardSummary, expDate, parsedExpAmount]);

  const handleCreateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (parsedExpAmount <= 0) {
      setError('Please enter a valid expense amount.');
      return;
    }
    if (!expCategoryId) {
      setError('Please choose a category.');
      return;
    }
    const isFriendPaid = expSplitMode === 'FRIEND_PAID';
    const useCard = !isFriendPaid && expPaymentMode === 'card';
    if (!isFriendPaid && useCard && !expCardId) {
      setError('Please choose a credit card.');
      return;
    }
    if (!isFriendPaid && !useCard && !expBankId) {
      setError('Please choose a bank account.');
      return;
    }

    const effectivePersonal =
      expSplitMode === 'NONE' || expSplitMode === 'FRIEND_PAID'
        ? parsedExpAmount
        : expSplitMode === 'FOR_OTHERS'
        ? 0
        : expPersonalAmount;

    if (expSplitMode !== 'NONE') {
      if (expSplits.length === 0) {
        setError('Please add at least one person for the split.');
        return;
      }
      for (const sp of expSplits) {
        if (!sp.person_name.trim()) {
          setError('Please enter a name for each friend in the split.');
          return;
        }
        if (!Number.isFinite(sp.split_amount) || sp.split_amount <= 0) {
          setError(`Please enter a valid positive split amount for ${sp.person_name}.`);
          return;
        }
      }
    }

    const expensePayload = {
      expense_date: expDate,
      month: expDate.slice(0, 7),
      amount: parsedExpAmount,
      personal_amount: effectivePersonal,
      split_mode: expSplitMode,
      splits: expSplitMode === 'NONE' ? [] : expSplits,
      tracker_id: expTrackerId,
      category_id: expCategoryId,
      subcategory: expSubcategory.trim(),
      payment_method: isFriendPaid ? 'FRIEND_PAID' : useCard ? 'CREDIT_CARD' : 'BANK',
      bank_account_id: isFriendPaid || useCard ? null : expBankId,
      credit_card_id: !isFriendPaid && useCard ? expCardId : null,
      description: expDescription.trim() || selectedExpCategory?.name || 'Expense',
      notes: expNotes.trim(),
    };

    const saveExpenseOffline = async () => {
      await enqueueSyncItem({
        endpoint: '/api/expenses',
        method: 'POST',
        body: expensePayload,
        label: `Expense: ${expDescription.trim() || selectedExpCategory?.name || 'Expense'} (${formatINR(parsedExpAmount)})`,
      });
      await applyOptimisticOfflineUpdate({
        kind: 'expense',
        amount: parsedExpAmount,
        personal_amount: effectivePersonal,
        split_mode: expSplitMode,
        tracker_id: expTrackerId,
        payment_method: isFriendPaid ? 'FRIEND_PAID' : useCard ? 'CREDIT_CARD' : 'BANK',
        bank_account_id: isFriendPaid || useCard ? null : expBankId,
        credit_card_id: !isFriendPaid && useCard ? expCardId : null,
        category_id: expCategoryId,
        description: expDescription.trim() || selectedExpCategory?.name || 'Expense',
        subcategory: expSubcategory.trim(),
        notes: expNotes.trim(),
        expense_date: expDate,
        month: expDate.slice(0, 7),
      });
      await syncManager.updatePendingCount();
      setSuccess(`Saved offline! Will sync automatically when connected.`);
    };

    setSubmitting(true);
    try {
      if (!navigator.onLine) {
        await saveExpenseOffline();
      } else {
        await apiFetch('/api/expenses', {
          method: 'POST',
          body: JSON.stringify(expensePayload),
        });
        setSuccess(`Expense of ${formatINR(parsedExpAmount)} recorded.`);
      }

      setExpAmount('');
      setExpDescription('');
      setExpNotes('');
      setExpSplitMode('NONE');
      setExpPersonalAmount(0);
      setExpSplits([]);
      hapticSuccess();
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err: any) {
      if (isNetworkError(err)) {
        await saveExpenseOffline();
        setExpAmount('');
        setExpDescription('');
        setExpNotes('');
        await onSuccess();
        setTimeout(() => {
          onClose();
        }, 700);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to record expense.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ================= INCOME FORM =================
  const [incAmount, setIncAmount] = useState('');
  const [incSource, setIncSource] = useState('Salary');
  const [incBankId, setIncBankId] = useState<number>(bankAccounts[0]?.id ?? 0);
  const [incDate, setIncDate] = useState(todayISO());
  const [incNotes, setIncNotes] = useState('');

  const availableIncomeSources = useMemo(() => {
    if (incomeCategories && incomeCategories.length > 0) {
      return incomeCategories.map((c) => c.name);
    }
    return ['Salary', 'Freelance', 'Bonus', 'Investment', 'Refund', 'Gift'];
  }, [incomeCategories]);

  const selectedIncBank = useMemo(
    () => bankAccounts.find((b) => b.id === incBankId) ?? null,
    [bankAccounts, incBankId]
  );

  const parsedIncAmount = useMemo(() => {
    const n = Number(incAmount);
    return Number.isFinite(n) && n > 0 ? roundMoney(n) : 0;
  }, [incAmount]);

  const handleCreateIncome = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (parsedIncAmount <= 0) {
      setError('Please enter a valid income amount.');
      return;
    }
    if (!incBankId) {
      setError('Please choose a bank account to receive the income.');
      return;
    }

    const incomePayload = {
      income_date: incDate,
      month: incDate.slice(0, 7),
      source: incSource.trim() || 'Salary',
      total_amount: parsedIncAmount,
      bank_account_id: incBankId,
      notes: incNotes.trim(),
      allocations: [],
    };

    const saveIncomeOffline = async () => {
      await enqueueSyncItem({
        endpoint: '/api/income',
        method: 'POST',
        body: incomePayload,
        label: `Income: ${incomePayload.source} (${formatINR(parsedIncAmount)})`,
      });
      await applyOptimisticOfflineUpdate({
        kind: 'income',
        total_amount: parsedIncAmount,
        bank_account_id: incBankId,
        source: incomePayload.source,
        notes: incNotes.trim(),
        income_date: incDate,
        month: incDate.slice(0, 7),
      });
      await syncManager.updatePendingCount();
      setSuccess(`Income saved offline! Will sync automatically when connected.`);
    };

    setSubmitting(true);
    try {
      if (!navigator.onLine) {
        await saveIncomeOffline();
      } else {
        await apiFetch('/api/income', {
          method: 'POST',
          body: JSON.stringify(incomePayload),
        });
        setSuccess(`Income of ${formatINR(parsedIncAmount)} credited.`);
      }

      setIncAmount('');
      setIncNotes('');
      hapticSuccess();
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err: any) {
      if (isNetworkError(err)) {
        await saveIncomeOffline();
        setIncAmount('');
        setIncNotes('');
        await onSuccess();
        setTimeout(() => {
          onClose();
        }, 700);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to add income.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ================= AI PARSE FORM =================
  const [aiText, setAiText] = useState('');
  const [apiKey] = useState(() => localStorage.getItem('user_gemini_api_key') || '');
  const [aiParsing, setAiParsing] = useState(false);
  const [parsedAiItems, setParsedAiItems] = useState<AiParsedExpenseItem[]>([]);
  const lastAiParseRef = useRef<{ sig: string; items: AiParsedExpenseItem[] } | null>(null);

  const handleParseAi = async () => {
    const trimmed = aiText.trim();
    if (!trimmed) return;
    const todayStr = todayISO();
    const sig = `${trimmed}|${todayStr}`;
    if (lastAiParseRef.current && lastAiParseRef.current.sig === sig && lastAiParseRef.current.items.length > 0) {
      setError(null);
      setSuccess(null);
      setParsedAiItems(lastAiParseRef.current.items);
      return;
    }

    setAiParsing(true);
    setError(null);
    setSuccess(null);

    try {
      const today = new Date();
      const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
      const clientDay = days[today.getDay()];

      const res = await apiFetch<{ items: AiParsedExpenseItem[]; error?: string; message?: string }>(
        '/api/ai/parse-expenses',
        {
          method: 'POST',
          body: JSON.stringify({
            text: trimmed,
            clientDate: todayStr,
            clientDay,
            apiKey: apiKey.trim() || undefined,
          }),
        }
      );

      if (res.items && res.items.length > 0) {
        lastAiParseRef.current = { sig, items: res.items };
        setParsedAiItems(res.items);
      } else {
        setError('Could not detect any expenses or incomes. Try e.g. "salary 75000, petrol 500, groceries 1200".');
      }
    } catch (err: any) {
      const msg = err?.message || err?.error || '';
      setError(msg || 'Failed to parse text. Please try again.');
    } finally {
      setAiParsing(false);
    }
  };

  const handleSaveAiItems = async () => {
    if (parsedAiItems.length === 0) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    const payload: BatchExpensePayloadItem[] = parsedAiItems.map((it) => ({
      type: it.type || (it.source ? 'income' : 'expense'),
      amount: it.amount,
      personal_amount: it.personal_amount,
      split_mode: it.split_mode,
      splits: it.splits,
      tracker_id: it.tracker_id ?? null,
      category_id: it.category_id,
      source: it.source || it.category_name || 'Income',
      subcategory: it.subcategory || '',
      payment_method:
        it.payment_method === 'FRIEND_PAID'
          ? 'FRIEND_PAID'
          : it.credit_card_id
          ? 'CREDIT_CARD'
          : 'BANK',
      bank_account_id: it.bank_account_id,
      credit_card_id: it.credit_card_id ?? null,
      expense_date: it.expense_date,
      description: it.description || '',
      notes: 'AI Quick Entry',
    }));

    const saveAiOffline = async () => {
      await enqueueSyncItem({
        endpoint: '/api/expenses/batch',
        method: 'POST',
        body: { items: payload },
        label: `AI Batch (${payload.length} item${payload.length > 1 ? 's' : ''})`,
      });
      for (const it of payload) {
        if (it.type === 'income') {
          await applyOptimisticOfflineUpdate({
            kind: 'income',
            total_amount: it.amount,
            bank_account_id: it.bank_account_id || bankAccounts[0]?.id || 0,
            source: it.source || 'Income',
            notes: it.notes,
            income_date: it.expense_date,
            month: it.expense_date.slice(0, 7),
          });
        } else {
          await applyOptimisticOfflineUpdate({
            kind: 'expense',
            amount: it.amount,
            personal_amount: it.personal_amount,
            split_mode: it.split_mode,
            tracker_id: it.tracker_id ?? null,
            payment_method: it.payment_method,
            bank_account_id: it.bank_account_id,
            credit_card_id: it.credit_card_id ?? null,
            category_id: it.category_id || categories[0]?.id || 1,
            description: it.description,
            subcategory: it.subcategory,
            notes: it.notes,
            expense_date: it.expense_date,
            month: it.expense_date.slice(0, 7),
          });
        }
      }
      await syncManager.updatePendingCount();
      setSuccess(`Saved ${payload.length} item(s) offline! Will sync automatically when connected.`);
      setParsedAiItems([]);
      setAiText('');
      lastAiParseRef.current = null;
      hapticSuccess();
      void onSuccess();
      setTimeout(() => onClose(), 650);
    };

    try {
      if (!navigator.onLine) {
        await saveAiOffline();
        return;
      }

      const res = await apiFetch<{
        success: boolean;
        createdCount: number;
        totalAmount: number;
        transactions: any[];
      }>('/api/expenses/batch', {
        method: 'POST',
        body: JSON.stringify({ items: payload }),
      });

      setSuccess(`Saved ${res.createdCount} item(s) totaling ${formatINR(res.totalAmount)}.`);
      setParsedAiItems([]);
      setAiText('');
      lastAiParseRef.current = null;
      hapticSuccess();
      void onSuccess();
      setTimeout(() => {
        onClose();
      }, 350);
    } catch (err) {
      if (isNetworkError(err)) {
        await saveAiOffline();
      } else {
        setError(err instanceof Error ? err.message : 'Failed to save parsed transactions.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  // ================= TRANSFER FORM =================
  const [transferFromId, setTransferFromId] = useState<number>(bankAccounts[0]?.id ?? 0);
  const [transferToId, setTransferToId] = useState<number>(bankAccounts[1]?.id ?? 0);
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDate, setTransferDate] = useState(todayISO());
  const [transferNotes, setTransferNotes] = useState('');

  const parsedTransferAmount = useMemo(() => {
    const n = Number(transferAmount);
    return Number.isFinite(n) && n > 0 ? roundMoney(n) : 0;
  }, [transferAmount]);

  const handleCreateTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (parsedTransferAmount <= 0) {
      setError('Please enter a valid transfer amount.');
      return;
    }
    if (transferFromId === transferToId) {
      setError('From and To accounts must be different.');
      return;
    }

    const transferPayload = {
      from_bank_id: transferFromId,
      to_bank_id: transferToId,
      amount: parsedTransferAmount,
      transfer_date: transferDate,
      notes: transferNotes.trim(),
    };

    const saveTransferOffline = async () => {
      await enqueueSyncItem({
        endpoint: '/api/transfers',
        method: 'POST',
        body: transferPayload,
        label: `Transfer: ${formatINR(parsedTransferAmount)}`,
      });
      await applyOptimisticOfflineUpdate({
        kind: 'transfer',
        from_bank_id: transferFromId,
        to_bank_id: transferToId,
        amount: parsedTransferAmount,
      });
      await syncManager.updatePendingCount();
      setSuccess(`Transfer saved offline! Will sync automatically when connected.`);
    };

    setSubmitting(true);
    try {
      if (!navigator.onLine) {
        await saveTransferOffline();
      } else {
        await apiFetch('/api/transfers', {
          method: 'POST',
          body: JSON.stringify(transferPayload),
        });
        setSuccess(`Transferred ${formatINR(parsedTransferAmount)} successfully.`);
      }

      setTransferAmount('');
      setTransferNotes('');
      hapticSuccess();
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err: any) {
      if (isNetworkError(err)) {
        await saveTransferOffline();
        setTransferAmount('');
        setTransferNotes('');
        await onSuccess();
        setTimeout(() => {
          onClose();
        }, 700);
      } else {
        setError(err instanceof Error ? err.message : 'Failed to execute transfer.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  // Reusable 1-Tap Date Selector
  const renderDateSelector = (currentDate: string, setDate: (d: string) => void) => {
    const isToday = currentDate === todayStr;
    const isYesterday = currentDate === yesterdayStr;
    const isCustom = !isToday && !isYesterday;

    return (
      <div className="flex items-center justify-center gap-1.5 py-1">
        <button
          type="button"
          onClick={() => setDate(todayStr)}
          className={`px-3 py-1 text-xs font-semibold rounded-full transition-all active:scale-95 ${
            isToday
              ? 'bg-blue-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Today
        </button>
        <button
          type="button"
          onClick={() => setDate(yesterdayStr)}
          className={`px-3 py-1 text-xs font-semibold rounded-full transition-all active:scale-95 ${
            isYesterday
              ? 'bg-blue-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          Yesterday
        </button>
        <label
          className={`relative inline-flex items-center gap-1.5 px-3 py-1 text-xs font-semibold rounded-full transition-all active:scale-95 cursor-pointer ${
            isCustom
              ? 'bg-blue-600 text-white shadow-xs'
              : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Calendar className="w-3.5 h-3.5 shrink-0" />
          <span>{isCustom ? formatDateShort(currentDate) : 'Pick Date'}</span>
          <input
            type="date"
            value={currentDate}
            onChange={(e) => {
              if (e.target.value) setDate(e.target.value);
            }}
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
          />
        </label>
      </div>
    );
  };

  return (
    <BottomSheetModal
      onClose={onClose}
      maxWidthClass="sm:max-w-xl"
      maxHeightClass="max-h-[92dvh] sm:max-h-[85vh]"
      scrollableBody={false}
      ariaLabel="Quick Add Transaction"
    >
        {/* Minimal Header with Segmented Tabs: AI -> Expense -> Income -> Transfer */}
        <div className="px-4 py-3 sm:px-5 sm:py-3.5 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex-1 flex items-center p-1 bg-[#e4dfd3] dark:bg-slate-800/80 border border-[#d9d2c5] dark:border-transparent rounded-xl overflow-x-auto scrollbar-none text-xs font-semibold gap-0.5">
            {/* Tab 1: AI Quick */}
            <button
              type="button"
              onClick={() => { setActiveTab('ai'); setError(null); }}
              className={`flex-1 min-w-[65px] min-h-[34px] flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg transition-all active:scale-95 ${
                activeTab === 'ai'
                  ? 'bg-indigo-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>AI</span>
            </button>

            {/* Tab 2: Expense */}
            <button
              type="button"
              onClick={() => { setActiveTab('expense'); setError(null); }}
              className={`flex-1 min-w-[65px] min-h-[34px] flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg transition-all active:scale-95 ${
                activeTab === 'expense'
                  ? 'bg-rose-500 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <MinusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Expense</span>
            </button>

            {/* Tab 3: Income */}
            <button
              type="button"
              onClick={() => { setActiveTab('income'); setError(null); }}
              className={`flex-1 min-w-[65px] min-h-[34px] flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg transition-all active:scale-95 ${
                activeTab === 'income'
                  ? 'bg-emerald-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <PlusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Income</span>
            </button>

            {/* Tab 4: Transfer */}
            <button
              type="button"
              onClick={() => { setActiveTab('transfer'); setError(null); }}
              className={`flex-1 min-w-[65px] min-h-[34px] flex items-center justify-center gap-1.5 px-2 py-1 rounded-lg transition-all active:scale-95 ${
                activeTab === 'transfer'
                  ? 'bg-blue-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
              <span>Transfer</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all shrink-0 ml-1"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 flex items-start gap-2 text-xs text-red-700 dark:text-red-300 animate-in fade-in">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300 animate-in fade-in">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          {/* ================= TAB 1: EXPENSE ================= */}
          {activeTab === 'expense' && (
            <form onSubmit={handleCreateExpense} className="space-y-4">
              {/* Minimal Hero Amount */}
              <div className="pt-1 pb-2 text-center">
                <div className="inline-flex items-center justify-center">
                  <span className="text-3xl sm:text-4xl font-bold text-rose-500 mr-1.5 select-none">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    autoFocus
                    placeholder="0"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    className="w-48 sm:w-56 text-center text-4xl sm:text-5xl font-black text-slate-900 dark:text-white bg-transparent outline-none font-mono-num tabular-nums placeholder-slate-300 dark:placeholder-slate-700 tracking-tight"
                  />
                </div>
                {/* 1-Tap Date Selector */}
                {renderDateSelector(expDate, setExpDate)}
              </div>

              {/* Minimal Category Selection */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Category</span>
                  {selectedExpCategory && (
                    <span className="text-[11px] text-slate-500 font-mono-num font-normal">
                      Remaining: {formatINR(selectedExpCategory.remaining_balance)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto pr-0.5">
                  {categories.map((c) => {
                    const isSelected = expCategoryId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setExpCategoryId(c.id)}
                        className={`px-3 py-2.5 rounded-xl text-left transition-all active:scale-95 flex items-center justify-between border ${
                          isSelected
                            ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-500 text-rose-900 dark:text-rose-200 ring-1 ring-rose-500 font-semibold'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                        }`}
                      >
                        <span className="text-xs truncate">{c.name}</span>
                        {isSelected && <Check className="w-3.5 h-3.5 text-rose-600 shrink-0 ml-1" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Unified Account & Card Selector (Hidden when Friend Paid) */}
              {expSplitMode === 'FRIEND_PAID' ? (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
                  <span>
                    Paid by <strong>{expSplits[0]?.person_name || 'Friend'}</strong> — no bank or card balance deducted now.
                  </span>
                </div>
              ) : (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Paid From</span>
                  {expPaymentMode === 'card' && selectedExpCard ? (
                    <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-mono-num font-normal">
                      Avail limit: {formatINR(selectedExpCard.available_credit)}
                    </span>
                  ) : selectedExpBank ? (
                    <span className="text-[11px] text-slate-500 font-mono-num font-normal">
                      Balance: {formatINR(selectedExpBank.current_balance)}
                    </span>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {bankAccounts.map((b) => {
                    const isSelected = expPaymentMode === 'bank' && expBankId === b.id;
                    return (
                      <button
                        key={`bank-${b.id}`}
                        type="button"
                        onClick={() => {
                          setExpPaymentMode('bank');
                          setExpBankId(b.id);
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-blue-900 dark:text-blue-200 ring-1 ring-blue-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>{b.bank_name}</span>
                        {b.nickname && <span className="text-[10px] text-slate-400">({b.nickname})</span>}
                      </button>
                    );
                  })}

                  {creditCards.map((c) => {
                    const isSelected = expPaymentMode === 'card' && expCardId === c.id;
                    return (
                      <button
                        key={`card-${c.id}`}
                        type="button"
                        onClick={() => {
                          setExpPaymentMode('card');
                          setExpCardId(c.id);
                        }}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                          isSelected
                            ? 'bg-indigo-50 dark:bg-indigo-950/60 border-indigo-500 text-indigo-900 dark:text-indigo-200 ring-1 ring-indigo-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <CreditCardIcon className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>{c.card_name}</span>
                        {c.last4 && <span className="text-[10px] font-mono-num text-slate-400">••{c.last4}</span>}
                      </button>
                    );
                  })}
                </div>

                {ccBudgetWarning && (
                  <div
                    className={`mt-1.5 px-3 py-2 rounded-xl border flex items-start gap-2 text-[11px] font-medium ${
                      ccBudgetWarning.level === 'over'
                        ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                        : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{ccBudgetWarning.message}</span>
                  </div>
                )}
              </div>
              )}

              {/* Event / Trip Tracker Chips */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span className="flex items-center gap-1">
                    <Tag className="w-3.5 h-3.5 text-indigo-500" />
                    <span>Trip / Event Tracker (Optional)</span>
                  </span>
                  {!creatingQuickTracker && (
                    <button
                      type="button"
                      onClick={() => setCreatingQuickTracker(true)}
                      className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      + New Tracker
                    </button>
                  )}
                </div>

                {creatingQuickTracker && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="e.g. Tirupati Trip, Dental Treatment"
                      value={quickTrackerName}
                      onChange={(e) => setQuickTrackerName(e.target.value)}
                      className="flex-1 px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleQuickCreateTracker()}
                      className="px-3 py-1.5 text-xs font-bold bg-indigo-600 text-white rounded-xl"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingQuickTracker(false);
                        setQuickTrackerName('');
                      }}
                      className="px-2 py-1.5 text-xs text-slate-500"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                {activeTrackers.length > 0 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-none pb-0.5">
                    <button
                      type="button"
                      onClick={() => setExpTrackerId(null)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all shrink-0 ${
                        expTrackerId === null
                          ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 border-transparent'
                          : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      None
                    </button>
                    {activeTrackers.map((tr) => {
                      const active = expTrackerId === tr.id;
                      return (
                        <button
                          key={tr.id}
                          type="button"
                          onClick={() => setExpTrackerId(active ? null : tr.id)}
                          className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all shrink-0 ${
                            active
                              ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                              : 'bg-indigo-50/60 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800/60 text-indigo-800 dark:text-indigo-200'
                          }`}
                        >
                          {tr.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Split / Paid for Others Builder */}
              <SplitExpenseBuilder
                totalAmount={parsedExpAmount}
                splitMode={expSplitMode}
                splits={expSplits}
                contacts={splitContacts}
                onChange={({ splitMode, personalAmount, splits }) => {
                  setExpSplitMode(splitMode);
                  setExpPersonalAmount(personalAmount);
                  setExpSplits(splits);
                }}
                onApplyShareAmount={(amt) => setExpAmount(String(amt))}
              />

              {/* Description & Optional Notes */}
              <div>
                <input
                  type="text"
                  placeholder="Description / Merchant (e.g. Swiggy, Fuel, Coffee)"
                  value={expDescription}
                  onChange={(e) => setExpDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-rose-500/40"
                />
              </div>

              {/* Advanced Fields Toggle (Subcategory, Notes) */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowExpAdvanced(!showExpAdvanced)}
                  className="flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
                >
                  <span>{showExpAdvanced ? 'Hide extra details' : '+ Add subcategory or notes'}</span>
                  {showExpAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>

                {showExpAdvanced && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <input
                      type="text"
                      placeholder="Subcategory (e.g. Dinner, Snacks)"
                      value={expSubcategory}
                      onChange={(e) => setExpSubcategory(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                    />
                    <input
                      type="text"
                      placeholder="Notes / Tags"
                      value={expNotes}
                      onChange={(e) => setExpNotes(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                )}
              </div>

              {/* Submit CTA */}
              <button
                type="submit"
                disabled={submitting || parsedExpAmount <= 0}
                className="w-full min-h-[48px] py-3 px-4 text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-2xl shadow-md shadow-rose-600/20 transition-all flex items-center justify-center gap-2 active:scale-98"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving...</span>
                  </>
                ) : (
                  <>
                    <MinusCircle className="w-4 h-4" />
                    <span>Record Expense {parsedExpAmount > 0 ? `(${formatINR(parsedExpAmount)})` : ''}</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* ================= TAB 2: INCOME ================= */}
          {activeTab === 'income' && (
            <form onSubmit={handleCreateIncome} className="space-y-4">
              {/* Minimal Hero Amount */}
              <div className="pt-1 pb-2 text-center">
                <div className="inline-flex items-center justify-center">
                  <span className="text-3xl sm:text-4xl font-bold text-emerald-500 mr-1.5 select-none">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    autoFocus
                    placeholder="0"
                    value={incAmount}
                    onChange={(e) => setIncAmount(e.target.value)}
                    className="w-48 sm:w-56 text-center text-4xl sm:text-5xl font-black text-slate-900 dark:text-white bg-transparent outline-none font-mono-num tabular-nums placeholder-slate-300 dark:placeholder-slate-700 tracking-tight"
                  />
                </div>
                {/* 1-Tap Date Selector */}
                {renderDateSelector(incDate, setIncDate)}
              </div>

              {/* Income Source Chips */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Income Category / Source
                </label>
                <div className="flex flex-wrap gap-2 max-h-36 overflow-y-auto pr-0.5">
                  {availableIncomeSources.map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setIncSource(src)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all active:scale-95 ${
                        incSource === src
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 ring-1 ring-emerald-500 font-bold'
                          : 'border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>
              </div>

              {/* Deposit Into Account Chips */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Deposit Into</span>
                  {selectedIncBank && (
                    <span className="text-[11px] text-slate-500 font-mono-num font-normal">
                      Balance: {formatINR(selectedIncBank.current_balance)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {bankAccounts.map((b) => {
                    const isSelected = incBankId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setIncBankId(b.id)}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                          isSelected
                            ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-500 text-emerald-900 dark:text-emerald-200 ring-1 ring-emerald-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Building2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span>{b.bank_name}</span>
                        {b.nickname && <span className="text-[10px] text-slate-400">({b.nickname})</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Notes */}
              <div>
                <input
                  type="text"
                  placeholder="Notes (e.g. Monthly paycheck or client payout)"
                  value={incNotes}
                  onChange={(e) => setIncNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-emerald-500/40"
                />
              </div>

              {/* Submit CTA */}
              <button
                type="submit"
                disabled={submitting || parsedIncAmount <= 0}
                className="w-full min-h-[48px] py-3 px-4 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-2xl shadow-md shadow-emerald-600/20 transition-all flex items-center justify-center gap-2 active:scale-98"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Crediting...</span>
                  </>
                ) : (
                  <>
                    <PlusCircle className="w-4 h-4" />
                    <span>Credit Income {parsedIncAmount > 0 ? `(${formatINR(parsedIncAmount)})` : ''}</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* ================= TAB 3: TRANSFER ================= */}
          {activeTab === 'transfer' && (
            <form onSubmit={handleCreateTransfer} className="space-y-4">
              {/* Minimal Hero Amount */}
              <div className="pt-1 pb-2 text-center">
                <div className="inline-flex items-center justify-center">
                  <span className="text-3xl sm:text-4xl font-bold text-blue-500 mr-1.5 select-none">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    autoFocus
                    placeholder="0"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    className="w-48 sm:w-56 text-center text-4xl sm:text-5xl font-black text-slate-900 dark:text-white bg-transparent outline-none font-mono-num tabular-nums placeholder-slate-300 dark:placeholder-slate-700 tracking-tight"
                  />
                </div>
                {/* 1-Tap Date Selector */}
                {renderDateSelector(transferDate, setTransferDate)}
              </div>

              {/* From Account Chips */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Transfer From
                </label>
                <div className="flex flex-wrap gap-2">
                  {bankAccounts.map((b) => {
                    const isSelected = transferFromId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setTransferFromId(b.id)}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                          isSelected
                            ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-blue-900 dark:text-blue-200 ring-1 ring-blue-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>{b.bank_name}</span>
                        <span className="text-[10px] font-mono-num text-slate-400">({formatINR(b.current_balance)})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* To Account Chips */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                  Transfer To
                </label>
                <div className="flex flex-wrap gap-2">
                  {bankAccounts.map((b) => {
                    const isSelected = transferToId === b.id;
                    const isSame = transferFromId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        disabled={isSame}
                        onClick={() => setTransferToId(b.id)}
                        className={`px-3 py-2 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                          isSame
                            ? 'opacity-35 cursor-not-allowed bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                            : isSelected
                            ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-500 text-blue-900 dark:text-blue-200 ring-1 ring-blue-500'
                            : 'bg-slate-50 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Building2 className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        <span>{b.bank_name}</span>
                        <span className="text-[10px] font-mono-num text-slate-400">({formatINR(b.current_balance)})</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Notes */}
              <div>
                <input
                  type="text"
                  placeholder="Notes (e.g. ATM withdrawal or self transfer)"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              {/* Submit CTA */}
              <button
                type="submit"
                disabled={submitting || parsedTransferAmount <= 0}
                className="w-full min-h-[48px] py-3 px-4 text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-2xl shadow-md shadow-blue-600/20 transition-all flex items-center justify-center gap-2 active:scale-98"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Executing Transfer...</span>
                  </>
                ) : (
                  <>
                    <ArrowLeftRight className="w-4 h-4" />
                    <span>Transfer {parsedTransferAmount > 0 ? `(${formatINR(parsedTransferAmount)})` : ''}</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* ================= TAB 1: AI QUICK ================= */}
          {activeTab === 'ai' && (
            <div className="space-y-3.5">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400">
                <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                <span>AI Quick Entry</span>
              </div>

              <textarea
                rows={3}
                placeholder="e.g. lunch 250, petrol 500, salary 50000"
                value={aiText}
                onChange={(e) => setAiText(e.target.value)}
                className="w-full p-3.5 text-xs sm:text-sm bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 rounded-2xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-indigo-500 font-mono-num"
              />

              {parsedAiItems.length === 0 ? (
                <button
                  type="button"
                  onClick={handleParseAi}
                  disabled={aiParsing || !aiText.trim()}
                  className="w-full min-h-[46px] py-2.5 px-4 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 active:scale-98"
                >
                  {aiParsing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Parsing...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 text-amber-300" />
                      <span>Parse</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span>Parsed {parsedAiItems.length} Item(s):</span>
                    <button
                      type="button"
                      onClick={() => setParsedAiItems([])}
                      className="text-slate-500 hover:text-red-500 text-[11px]"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {parsedAiItems.map((item, idx) => {
                      const isIncome = item.type === 'income' || Boolean(item.source);
                      return (
                        <div
                          key={idx}
                          className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                            isIncome
                              ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
                              : 'bg-slate-50 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                              <span
                                className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded-md ${
                                  isIncome
                                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                                    : 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-300'
                                }`}
                              >
                                {isIncome ? 'Income' : 'Expense'}
                              </span>
                              <span className="truncate">{item.description || (isIncome ? item.source : 'Expense')}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                              <span>
                                {isIncome
                                  ? `Source: ${item.source || 'General'}`
                                  : item.category_name}{' '}
                                • via{' '}
                                {!isIncome && item.payment_method === 'FRIEND_PAID'
                                  ? `${item.splits?.[0]?.person_name || 'Friend'} (You owe)`
                                  : !isIncome && item.credit_card_id
                                  ? `${item.card_name || 'Card'} (Card)`
                                  : item.bank_name}
                              </span>
                              {!isIncome && item.tracker_name && (
                                <span className="px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 font-semibold text-[10px]">
                                  {item.tracker_name}
                                </span>
                              )}
                              {!isIncome && item.split_mode && item.split_mode !== 'NONE' && (
                                <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold text-[10px]">
                                  {item.split_mode === 'FRIEND_PAID'
                                    ? `Owe ${item.splits?.[0]?.person_name || 'Friend'}`
                                    : `Yours ${formatINR(item.personal_amount ?? item.amount)} • Split`}
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-700/80 text-slate-800 dark:text-slate-200 font-mono-num font-semibold text-[10px]">
                                <Calendar className="w-2.5 h-2.5 text-blue-500 shrink-0" />
                                <span>{formatDateShort(item.expense_date || todayISO())}</span>
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="text-right">
                              <div
                                className={`font-bold font-mono-num ${
                                  isIncome
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {isIncome ? '+' : '-'}
                                {formatINR(item.amount)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                setParsedAiItems((prev) => prev.filter((_, i) => i !== idx))
                              }
                              className="p-1 text-slate-400 hover:text-rose-600 rounded-lg"
                              aria-label="Remove parsed item"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveAiItems}
                    disabled={submitting}
                    className="w-full min-h-[46px] py-2.5 px-4 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-2xl shadow-md transition-all flex items-center justify-center gap-2 active:scale-98"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Saving Batch...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Confirm & Save All ({parsedAiItems.length})</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
    </BottomSheetModal>
  );
};
