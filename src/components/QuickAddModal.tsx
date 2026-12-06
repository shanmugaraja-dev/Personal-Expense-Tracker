import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  MinusCircle,
  PlusCircle,
  Sparkles,
  ArrowLeftRight,
  AlertCircle,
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
  Pencil,
  Users,
  ArrowDownUp,
} from 'lucide-react';
import { AppSelect, type AppSelectGroup } from './AppSelect';
import { useFeedback } from './AppFeedback';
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
  const { showToast } = useFeedback();
  const [activeTab, setActiveTab] = useState<'ai' | 'expense' | 'income' | 'transfer'>(initialTab);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setError(null);
    }
  }, [isOpen, initialTab]);

  // Shared state
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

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
  const [showCollectionPicker, setShowCollectionPicker] = useState(Boolean(preselectedTrackerId));
  const [showSplitBuilder, setShowSplitBuilder] = useState(false);
  const [addingCustomSource, setAddingCustomSource] = useState(false);
  const [customSourceName, setCustomSourceName] = useState('');

  useEffect(() => {
    setLocalTrackers(trackers);
  }, [trackers]);

  useEffect(() => {
    if (isOpen) {
      setExpTrackerId(preselectedTrackerId ?? null);
      setShowCollectionPicker(Boolean(preselectedTrackerId));
      setShowSplitBuilder(false);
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
        body: JSON.stringify({ name: trimmed, kind: 'custom' }),
      });
      if (res.tracker) {
        setLocalTrackers((prev) => [res.tracker!, ...prev]);
        setExpTrackerId(res.tracker.id);
      }
      setQuickTrackerName('');
      setCreatingQuickTracker(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create tag.');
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
      showToast('Saved offline! Will sync when connected.', 'info');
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
        showToast(`Expense of ${formatINR(parsedExpAmount)} recorded.`);
      }

      setExpAmount('');
      setExpDescription('');
      setExpNotes('');
      setExpSplitMode('NONE');
      setExpPersonalAmount(0);
      setExpSplits([]);
      hapticSuccess();
      onClose();
      await onSuccess();
    } catch (err: any) {
      if (isNetworkError(err)) {
        await saveExpenseOffline();
        setExpAmount('');
        setExpDescription('');
        setExpNotes('');
        onClose();
        await onSuccess();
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
      showToast('Income saved offline! Will sync when connected.', 'info');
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
        showToast(`Income of ${formatINR(parsedIncAmount)} credited.`);
      }

      setIncAmount('');
      setIncNotes('');
      hapticSuccess();
      onClose();
      await onSuccess();
    } catch (err: any) {
      if (isNetworkError(err)) {
        await saveIncomeOffline();
        setIncAmount('');
        setIncNotes('');
        onClose();
        await onSuccess();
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
  const [editingAiIdx, setEditingAiIdx] = useState<number | null>(null);
  const lastAiParseRef = useRef<{ sig: string; items: AiParsedExpenseItem[] } | null>(null);

  const AI_SAMPLE_PROMPTS = [
    'tea 20, metro 45',
    'dinner 900 split 3 with Rahul, Priya',
    'rahul returned 500 to hdfc',
    'salary 75000',
  ];

  const handleUpdateAiItem = (idx: number, patch: Partial<AiParsedExpenseItem>) => {
    setParsedAiItems((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, ...patch };
        if (patch.category_id !== undefined) {
          const cat = categories.find((c) => c.id === Number(patch.category_id));
          if (cat) next.category_name = cat.name;
        }
        if (patch.tracker_id !== undefined) {
          const tr = localTrackers.find((t) => t.id === patch.tracker_id);
          next.tracker_name = tr ? tr.name : '';
        }
        if (patch.expense_date) {
          next.month = patch.expense_date.slice(0, 7);
        }
        return next;
      })
    );
  };

  const handleAiPaymentChange = (idx: number, rawKey: string) => {
    const isCard = rawKey.startsWith('card:');
    const parsedId = Number(rawKey.split(':')[1] || 0);
    if (isCard) {
      const card = creditCards.find((c) => c.id === parsedId);
      if (card) {
        handleUpdateAiItem(idx, {
          payment_method: 'CREDIT_CARD',
          credit_card_id: card.id,
          card_name: card.card_name,
        });
      }
    } else {
      const bank = bankAccounts.find((b) => b.id === parsedId);
      if (bank) {
        handleUpdateAiItem(idx, {
          payment_method: 'BANK',
          credit_card_id: null,
          card_name: undefined,
          bank_account_id: bank.id,
          bank_name: bank.bank_name,
        });
      }
    }
  };

  const handleParseAi = async () => {
    const trimmed = aiText.trim();
    if (!trimmed) return;
    const todayStr = todayISO();
    const sig = `${trimmed}|${todayStr}`;
    if (lastAiParseRef.current && lastAiParseRef.current.sig === sig && lastAiParseRef.current.items.length > 0) {
      setError(null);
      setParsedAiItems(lastAiParseRef.current.items);
      return;
    }

    setAiParsing(true);
    setError(null);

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
        setEditingAiIdx(null);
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

    const settlementItems = parsedAiItems.filter((it) => it.type === 'settlement');
    const txItems = parsedAiItems.filter((it) => it.type !== 'settlement');

    const payload: BatchExpensePayloadItem[] = txItems.map((it) => ({
      type: it.type === 'income' || (!it.type && it.source) ? 'income' : 'expense',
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
      notes: (it.notes || '').trim(),
    }));

    const saveAiOffline = async () => {
      if (settlementItems.length > 0) {
        setError('Split settlements require an online connection to reconcile friend balances.');
        return;
      }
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
      showToast(`Saved ${payload.length} item(s) offline! Will sync when connected.`, 'info');
      setParsedAiItems([]);
      setAiText('');
      lastAiParseRef.current = null;
      hapticSuccess();
      onClose();
      void onSuccess();
    };

    try {
      if (!navigator.onLine) {
        await saveAiOffline();
        return;
      }

      let totalCreated = 0;
      let totalAmount = 0;

      if (payload.length > 0) {
        const res = await apiFetch<{
          success: boolean;
          createdCount: number;
          totalAmount: number;
          transactions: any[];
        }>('/api/expenses/batch', {
          method: 'POST',
          body: JSON.stringify({ items: payload }),
        });
        totalCreated += res.createdCount;
        totalAmount += res.totalAmount;
      }

      for (const st of settlementItems) {
        const friendName = st.splits?.[0]?.person_name?.trim() || st.description?.trim() || '';
        const settlementRes = await apiFetch<{ settled: number }>('/api/splits/settle-person', {
          method: 'POST',
          body: JSON.stringify({
            person_name: friendName,
            direction: st.split_direction === 'PAYABLE' ? 'PAYABLE' : 'RECEIVABLE',
            amount: st.amount,
            settlement_date: st.expense_date || todayISO(),
            bank_account_id: st.credit_card_id ? null : st.bank_account_id,
            credit_card_id: st.credit_card_id ?? null,
            notes: (st.notes || '').trim(),
          }),
        });
        totalCreated += 1;
        totalAmount += Number(settlementRes.settled ?? st.amount ?? 0);
      }

      showToast(`Saved ${totalCreated} item(s) totaling ${formatINR(totalAmount)}.`);
      setParsedAiItems([]);
      setAiText('');
      lastAiParseRef.current = null;
      hapticSuccess();
      onClose();
      await onSuccess();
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
      showToast('Transfer saved offline! Will sync when connected.', 'info');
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
        showToast(`Transferred ${formatINR(parsedTransferAmount)} successfully.`);
      }

      setTransferAmount('');
      setTransferNotes('');
      hapticSuccess();
      onClose();
      await onSuccess();
    } catch (err: any) {
      if (isNetworkError(err)) {
        await saveTransferOffline();
        setTransferAmount('');
        setTransferNotes('');
        onClose();
        await onSuccess();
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

          {/* ================= TAB 1: EXPENSE ================= */}
          {activeTab === 'expense' && (
            <form onSubmit={handleCreateExpense} className="space-y-4">
              {/* Minimal Hero Amount & Date */}
              <div className="pt-1 pb-2 text-center space-y-2 border-b border-[#d9d2c5]/60 dark:border-slate-800">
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
                {renderDateSelector(expDate, setExpDate)}
              </div>

              {/* Description first — natural entry order */}
              <div>
                <input
                  type="text"
                  placeholder="What was this for? (e.g., Swiggy, Metro, Coffee)"
                  value={expDescription}
                  onChange={(e) => setExpDescription(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-[#fcfbf8] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-rose-500/40"
                />
              </div>

              {/* Category Pills (Single unified scroll — no nested scrollbar) */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Category</span>
                  {selectedExpCategory && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num font-normal">
                      Left: {formatINR(selectedExpCategory.remaining_balance)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((c) => {
                    const isSelected = expCategoryId === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setExpCategoryId(c.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs transition-all active:scale-95 flex items-center gap-1.5 border ${
                          isSelected
                            ? 'bg-rose-600 border-rose-600 text-white font-bold shadow-xs'
                            : 'bg-[#fcfbf8] dark:bg-slate-800/60 border-[#d9d2c5] dark:border-slate-700/80 text-slate-700 dark:text-slate-300 hover:border-slate-400 font-medium'
                        }`}
                      >
                        <span>{c.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Paid From (Hidden when Friend Paid) */}
              {expSplitMode === 'FRIEND_PAID' ? (
                <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-200">
                  Paid by <strong>{expSplits[0]?.person_name || 'Friend'}</strong> — no bank or card deducted now.
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span>Paid From</span>
                    {expPaymentMode === 'card' && selectedExpCard ? (
                      <span className="text-[11px] text-indigo-600 dark:text-indigo-400 font-mono-num font-normal">
                        Avail: {formatINR(selectedExpCard.available_credit)}
                      </span>
                    ) : selectedExpBank ? (
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num font-normal">
                        Bal: {formatINR(selectedExpBank.current_balance)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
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
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                            isSelected
                              ? 'bg-blue-600 border-blue-600 text-white shadow-xs'
                              : 'bg-[#fcfbf8] dark:bg-slate-800/60 border-[#d9d2c5] dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <Building2
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isSelected ? 'text-white' : 'text-blue-600 dark:text-blue-400'
                            }`}
                          />
                          <span>{b.bank_name}</span>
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
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                            isSelected
                              ? 'bg-indigo-600 border-indigo-600 text-white shadow-xs'
                              : 'bg-[#fcfbf8] dark:bg-slate-800/60 border-[#d9d2c5] dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                          }`}
                        >
                          <CreditCardIcon
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isSelected ? 'text-white' : 'text-indigo-600 dark:text-indigo-400'
                            }`}
                          />
                          <span>{c.card_name}</span>
                          {c.last4 && (
                            <span
                              className={`text-[10px] font-mono-num ${
                                isSelected ? 'text-indigo-100' : 'text-slate-400'
                              }`}
                            >
                              ••{c.last4}
                            </span>
                          )}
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

              {/* Minimal Progressive Disclosure Pill Bar */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {(() => {
                  const selectedCol = activeTrackers.find((t) => t.id === expTrackerId);
                  return (
                    <button
                      type="button"
                      onClick={() => setShowCollectionPicker((v) => !v)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-all ${
                        selectedCol || showCollectionPicker
                          ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300'
                          : 'bg-[#ede9df]/70 dark:bg-slate-800 border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      <Tag className="w-3.5 h-3.5 shrink-0" />
                      <span>{selectedCol ? selectedCol.name : '+ Tag'}</span>
                    </button>
                  );
                })()}

                <button
                  type="button"
                  onClick={() => setShowSplitBuilder((v) => !v)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-all ${
                    expSplitMode !== 'NONE' || showSplitBuilder
                      ? 'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-300 dark:border-indigo-700 text-indigo-700 dark:text-indigo-300'
                      : 'bg-[#ede9df]/70 dark:bg-slate-800 border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <Users className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {expSplitMode !== 'NONE'
                      ? expSplitMode === 'FRIEND_PAID'
                        ? `Owe ${expSplits[0]?.person_name || 'Friend'}`
                        : `Split (${expSplits.length})`
                      : '+ Split Bill'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowExpAdvanced((v) => !v)}
                  className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-full text-[11px] font-semibold border transition-all ${
                    showExpAdvanced || expSubcategory || expNotes
                      ? 'bg-slate-200/80 dark:bg-slate-700 border-slate-300 dark:border-slate-600 text-slate-800 dark:text-white'
                      : 'bg-[#ede9df]/70 dark:bg-slate-800 border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-300'
                  }`}
                >
                  <span>{showExpAdvanced ? 'Hide Details' : '+ Subcategory / Notes'}</span>
                  {showExpAdvanced ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                </button>
              </div>

              {/* Optional Tag Selector */}
              {(showCollectionPicker || expTrackerId !== null) && (
                <div className="p-3 rounded-2xl bg-[#fcfbf8] dark:bg-slate-800/40 border border-[#d9d2c5] dark:border-slate-700/80 space-y-2">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span className="flex items-center gap-1.5">
                      <Tag className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Tag</span>
                    </span>
                    {!creatingQuickTracker && (
                      <button
                        type="button"
                        onClick={() => setCreatingQuickTracker(true)}
                        className="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        + New
                      </button>
                    )}
                  </div>

                  {creatingQuickTracker && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        placeholder="e.g., Goa Trip, Home Repair"
                        value={quickTrackerName}
                        onChange={(e) => setQuickTrackerName(e.target.value)}
                        className="flex-1 px-3 py-1.5 text-xs bg-[#ede9df] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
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
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => setExpTrackerId(null)}
                        className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
                          expTrackerId === null
                            ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 border-transparent'
                            : 'bg-[#ede9df]/60 dark:bg-slate-800/60 border-[#d9d2c5] dark:border-slate-700 text-slate-600 dark:text-slate-300'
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
                            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-all ${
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
              )}

              {/* Optional Split Builder */}
              {(showSplitBuilder || expSplitMode !== 'NONE') && (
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
              )}

              {/* Optional Subcategory & Notes */}
              {showExpAdvanced && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Subcategory (e.g., Dinner, Fuel)"
                    value={expSubcategory}
                    onChange={(e) => setExpSubcategory(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#fcfbf8] dark:bg-slate-800/60 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                  />
                  <input
                    type="text"
                    placeholder="Optional notes"
                    value={expNotes}
                    onChange={(e) => setExpNotes(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#fcfbf8] dark:bg-slate-800/60 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                  />
                </div>
              )}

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
              <div className="pt-1 pb-2 text-center space-y-2 border-b border-[#d9d2c5]/60 dark:border-slate-800">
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
                {renderDateSelector(incDate, setIncDate)}
              </div>

              {/* Income Source Chips */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Source</span>
                  {!addingCustomSource && (
                    <button
                      type="button"
                      onClick={() => setAddingCustomSource(true)}
                      className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                    >
                      + Custom
                    </button>
                  )}
                </div>

                {addingCustomSource && (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      placeholder="Custom source name..."
                      value={customSourceName}
                      onChange={(e) => setCustomSourceName(e.target.value)}
                      className="flex-1 px-3 py-1.5 text-xs bg-[#fcfbf8] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = customSourceName.trim();
                        if (v) setIncSource(v);
                        setCustomSourceName('');
                        setAddingCustomSource(false);
                      }}
                      className="px-3 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-xl"
                    >
                      Use
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAddingCustomSource(false);
                        setCustomSourceName('');
                      }}
                      className="px-2 py-1.5 text-xs text-slate-500"
                    >
                      Cancel
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap gap-1.5">
                  {Array.from(new Set([...availableIncomeSources, ...(incSource ? [incSource] : [])])).map(
                    (src) => (
                      <button
                        key={src}
                        type="button"
                        onClick={() => setIncSource(src)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all active:scale-95 ${
                          incSource === src
                            ? 'bg-emerald-600 border-emerald-600 text-white font-bold shadow-xs'
                            : 'border-[#d9d2c5] dark:border-slate-700/80 bg-[#fcfbf8] dark:bg-slate-800/60 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {src}
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Deposit Into Account Chips */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                  <span>Deposit Into</span>
                  {selectedIncBank && (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num font-normal">
                      Bal: {formatINR(selectedIncBank.current_balance)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {bankAccounts.map((b) => {
                    const isSelected = incBankId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setIncBankId(b.id)}
                        className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all active:scale-95 flex items-center gap-1.5 border ${
                          isSelected
                            ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                            : 'bg-[#fcfbf8] dark:bg-slate-800/60 border-[#d9d2c5] dark:border-slate-700/80 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        <Building2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isSelected ? 'text-white' : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        />
                        <span>{b.bank_name}</span>
                        <span
                          className={`text-[10px] font-mono-num ${
                            isSelected ? 'text-emerald-100' : 'text-slate-400'
                          }`}
                        >
                          {formatINR(b.current_balance)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Optional Notes */}
              <div>
                <input
                  type="text"
                  placeholder="Notes (e.g., Monthly salary or client payout)"
                  value={incNotes}
                  onChange={(e) => setIncNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-[#fcfbf8] dark:bg-slate-800/60 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-emerald-500/40"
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
              <div className="pt-1 pb-2 text-center space-y-2 border-b border-[#d9d2c5]/60 dark:border-slate-800">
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
                {renderDateSelector(transferDate, setTransferDate)}
              </div>

              {/* Compact From <-> To Pair */}
              <div className="p-3.5 rounded-2xl bg-[#fcfbf8] dark:bg-slate-800/50 border border-[#d9d2c5] dark:border-slate-700/80 space-y-2.5">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    From Account
                  </label>
                  <AppSelect
                    title="Transfer From"
                    value={String(transferFromId)}
                    onChange={(val) => {
                      const nextFrom = Number(val);
                      setTransferFromId(nextFrom);
                      if (nextFrom === transferToId) {
                        const fallback = bankAccounts.find((b) => b.id !== nextFrom);
                        if (fallback) setTransferToId(fallback.id);
                      }
                    }}
                    options={bankAccounts.map((b) => ({
                      value: String(b.id),
                      label: `${b.bank_name}${b.nickname ? ` (${b.nickname})` : ''}`,
                      hint: formatINR(b.current_balance),
                    }))}
                  />
                </div>

                <div className="flex items-center justify-center -my-1">
                  <button
                    type="button"
                    disabled={bankAccounts.length < 2}
                    onClick={() => {
                      const prevFrom = transferFromId;
                      setTransferFromId(transferToId);
                      setTransferToId(prevFrom);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#ede9df] dark:bg-slate-700 border border-[#d9d2c5] dark:border-slate-600 text-[11px] font-bold text-slate-700 dark:text-slate-200 hover:bg-blue-50 dark:hover:bg-blue-950/40 active:scale-95 transition-all disabled:opacity-40"
                    title="Swap From and To accounts"
                  >
                    <ArrowDownUp className="w-3 h-3 text-blue-600 dark:text-blue-400" />
                    <span>Swap</span>
                  </button>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1">
                    To Account
                  </label>
                  <AppSelect
                    title="Transfer To"
                    value={String(transferToId)}
                    onChange={(val) => setTransferToId(Number(val))}
                    options={bankAccounts
                      .filter((b) => b.id !== transferFromId)
                      .map((b) => ({
                        value: String(b.id),
                        label: `${b.bank_name}${b.nickname ? ` (${b.nickname})` : ''}`,
                        hint: formatINR(b.current_balance),
                      }))}
                  />
                </div>
              </div>

              {/* Optional Notes */}
              <div>
                <input
                  type="text"
                  placeholder="Notes (e.g., ATM withdrawal or self transfer)"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-[#fcfbf8] dark:bg-slate-800/60 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-blue-500/40"
                />
              </div>

              {/* Submit CTA */}
              <button
                type="submit"
                disabled={submitting || parsedTransferAmount <= 0 || transferFromId === transferToId}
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
              <textarea
                rows={parsedAiItems.length === 0 ? 4 : 2}
                placeholder="Type naturally: tea 20, dinner 900 split 3 with Rahul, petrol 500 yesterday via HDFC..."
                value={aiText}
                onChange={(e) => setAiText(e.target.value)}
                className="w-full p-3.5 text-xs sm:text-sm bg-[#fcfbf8] dark:bg-slate-800/70 border border-[#d9d2c5] dark:border-slate-700 rounded-2xl text-slate-900 dark:text-white placeholder-slate-400 outline-none focus:ring-2 focus:ring-indigo-500 font-mono-num"
              />

              {parsedAiItems.length === 0 ? (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {AI_SAMPLE_PROMPTS.map((sample) => (
                      <button
                        key={sample}
                        type="button"
                        onClick={() => setAiText(sample)}
                        className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-[#ede9df]/80 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:border-indigo-400 transition-colors"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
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
                </>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span>
                      Review {parsedAiItems.length} {parsedAiItems.length === 1 ? 'item' : 'items'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setParsedAiItems([]);
                        setEditingAiIdx(null);
                      }}
                      className="text-slate-500 hover:text-rose-600 text-[11px]"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                    {parsedAiItems.map((item, idx) => {
                      const isSettlement = item.type === 'settlement';
                      const isIncome = !isSettlement && (item.type === 'income' || Boolean(item.source));
                      const isEditing = editingAiIdx === idx;
                      const friendName = item.splits?.[0]?.person_name || 'Friend';
                      const accountKey = item.credit_card_id
                        ? `card:${item.credit_card_id}`
                        : `bank:${item.bank_account_id}`;
                      return (
                        <div
                          key={idx}
                          className={`p-3 rounded-2xl border text-xs space-y-2 ${
                            isSettlement
                              ? 'bg-indigo-50/60 dark:bg-indigo-950/30 border-indigo-200 dark:border-indigo-800/60'
                              : isIncome
                              ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
                              : 'bg-[#fcfbf8] dark:bg-slate-800/70 border-[#d9d2c5] dark:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                              <div className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                                <span
                                  className={`text-[10px] uppercase font-bold px-1.5 py-0.5 rounded-md shrink-0 ${
                                    isSettlement
                                      ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/60 dark:text-indigo-300'
                                      : isIncome
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/60 dark:text-emerald-300'
                                      : 'bg-rose-100 text-rose-800 dark:bg-rose-900/60 dark:text-rose-300'
                                  }`}
                                >
                                  {isSettlement ? 'Settle' : isIncome ? 'Income' : 'Expense'}
                                </span>
                                <span className="truncate">
                                  {item.description || (isSettlement ? `Settle with ${friendName}` : isIncome ? item.source : 'Expense')}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-1 flex items-center gap-1.5 flex-wrap">
                                <span>
                                  {isSettlement
                                    ? `${
                                        item.split_direction === 'PAYABLE'
                                          ? `Paid ${friendName}`
                                          : `${friendName} settled`
                                      } • ${item.credit_card_id ? item.card_name || 'Card' : item.bank_name}`
                                    : `${isIncome ? item.source || 'Income' : `${item.category_name}${item.subcategory ? ` (${item.subcategory})` : ''}`} • ${
                                        !isIncome && item.payment_method === 'FRIEND_PAID'
                                          ? `${friendName} paid`
                                          : !isIncome && item.credit_card_id
                                          ? item.card_name || 'Card'
                                          : item.bank_name
                                      }`}
                                </span>
                                {!isIncome && !isSettlement && item.tracker_name && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 font-semibold text-[10px]">
                                    {item.tracker_name}
                                  </span>
                                )}
                                {!isIncome && !isSettlement && item.split_mode && item.split_mode !== 'NONE' && (
                                  <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-semibold text-[10px]">
                                    {item.split_mode === 'FRIEND_PAID'
                                      ? `Owe ${friendName}`
                                      : `Yours ${formatINR(item.personal_amount ?? item.amount)} • ${
                                          item.splits?.map((sp) => sp.person_name).join(', ') || 'Split'
                                        }`}
                                  </span>
                                )}
                                <span className="text-slate-600 dark:text-slate-300 font-mono-num">
                                  • {formatDateShort(item.expense_date || todayISO())}
                                </span>
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <span
                                className={`font-bold font-mono-num mr-1 ${
                                  isSettlement
                                    ? item.split_direction === 'PAYABLE'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-emerald-600 dark:text-emerald-400'
                                    : isIncome
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                {isSettlement
                                  ? item.split_direction === 'PAYABLE'
                                    ? '-'
                                    : '+'
                                  : isIncome
                                  ? '+'
                                  : '-'}
                                {formatINR(item.amount)}
                              </span>
                              <button
                                type="button"
                                onClick={() => setEditingAiIdx(isEditing ? null : idx)}
                                className={`p-1.5 rounded-lg transition-colors ${
                                  isEditing
                                    ? 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-600 dark:text-indigo-300'
                                    : 'text-slate-400 hover:text-indigo-600'
                                }`}
                                aria-label="Edit parsed item"
                                title="Edit item"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setParsedAiItems((prev) => prev.filter((_, i) => i !== idx));
                                  setEditingAiIdx((cur) => (cur === idx ? null : cur));
                                }}
                                className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                                aria-label="Remove parsed item"
                                title="Remove item"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          {isEditing && (
                            <div className="pt-2 border-t border-[#d9d2c5]/70 dark:border-slate-700/70 grid grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={item.description || ''}
                                onChange={(e) => handleUpdateAiItem(idx, { description: e.target.value })}
                                placeholder="Description"
                                className="col-span-2 sm:col-span-1 px-2.5 py-1.5 text-xs bg-[#ede9df]/70 dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                              />
                              <input
                                type="number"
                                step="any"
                                min="0.01"
                                value={item.amount || ''}
                                onChange={(e) =>
                                  handleUpdateAiItem(idx, { amount: roundMoney(Number(e.target.value) || 0) })
                                }
                                placeholder="Amount ₹"
                                className="px-2.5 py-1.5 text-xs font-mono-num font-bold bg-[#ede9df]/70 dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                              />
                              <input
                                type="date"
                                value={item.expense_date || todayISO()}
                                onChange={(e) => handleUpdateAiItem(idx, { expense_date: e.target.value })}
                                className="px-2.5 py-1.5 text-xs font-mono-num bg-[#ede9df]/70 dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                              />
                              {isSettlement ? (
                                <input
                                  type="text"
                                  value={item.splits?.[0]?.person_name || ''}
                                  onChange={(e) =>
                                    handleUpdateAiItem(idx, {
                                      splits: [{ person_name: e.target.value, split_amount: item.amount }],
                                    })
                                  }
                                  placeholder="Friend name"
                                  className="px-2.5 py-1.5 text-xs bg-[#ede9df]/70 dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                                />
                              ) : isIncome ? (
                                <AppSelect
                                  title="Source"
                                  value={item.source || availableIncomeSources[0] || 'Salary'}
                                  onChange={(val) => handleUpdateAiItem(idx, { source: val })}
                                  options={availableIncomeSources.map((s) => ({ value: s, label: s }))}
                                />
                              ) : (
                                <>
                                  <AppSelect
                                    title="Category"
                                    value={String(item.category_id || categories[0]?.id || 1)}
                                    onChange={(val) => handleUpdateAiItem(idx, { category_id: Number(val) })}
                                    options={categories.map((c) => ({ value: String(c.id), label: c.name }))}
                                  />
                                  <input
                                    type="text"
                                    value={item.subcategory || ''}
                                    onChange={(e) => handleUpdateAiItem(idx, { subcategory: e.target.value })}
                                    placeholder="Subcategory"
                                    className="px-2.5 py-1.5 text-xs bg-[#ede9df]/70 dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                                  />
                                </>
                              )}
                              {item.payment_method !== 'FRIEND_PAID' && (
                                <AppSelect
                                  title="Account"
                                  value={accountKey}
                                  onChange={(val) => handleAiPaymentChange(idx, val)}
                                  groups={
                                    [
                                      {
                                        label: 'Bank Accounts',
                                        options: bankAccounts.map((b) => ({
                                          value: `bank:${b.id}`,
                                          label: b.bank_name,
                                        })),
                                      },
                                      ...(!isIncome && creditCards.length > 0
                                        ? [
                                            {
                                              label: 'Credit Cards',
                                              options: creditCards.map((c) => ({
                                                value: `card:${c.id}`,
                                                label: c.card_name,
                                              })),
                                            },
                                          ]
                                        : []),
                                    ] satisfies AppSelectGroup[]
                                  }
                                />
                              )}
                              {!isIncome && !isSettlement && activeTrackers.length > 0 && (
                                <AppSelect
                                  title="Tag"
                                  value={item.tracker_id ? String(item.tracker_id) : ''}
                                  onChange={(val) =>
                                    handleUpdateAiItem(idx, { tracker_id: val ? Number(val) : null })
                                  }
                                  options={[
                                    { value: '', label: 'No Tag' },
                                    ...activeTrackers.map((t) => ({ value: String(t.id), label: t.name })),
                                  ]}
                                />
                              )}
                              {!isIncome && !isSettlement && item.splits && item.splits.length > 0 && (
                                <div className="col-span-2 flex flex-wrap items-center gap-1.5 pt-1">
                                  <span className="text-[11px] font-semibold text-slate-500">Friends:</span>
                                  {item.splits.map((sp, spIdx) => (
                                    <input
                                      key={spIdx}
                                      type="text"
                                      value={sp.person_name}
                                      onChange={(e) => {
                                        const nextSplits = (item.splits || []).map((row, rIdx) =>
                                          rIdx === spIdx ? { ...row, person_name: e.target.value } : row
                                        );
                                        handleUpdateAiItem(idx, { splits: nextSplits });
                                      }}
                                      placeholder="Friend"
                                      className="w-24 px-2 py-1 text-[11px] font-medium bg-[#ede9df]/70 dark:bg-slate-900 border border-[#d9d2c5] dark:border-slate-700 rounded-lg text-slate-900 dark:text-white outline-none"
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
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
