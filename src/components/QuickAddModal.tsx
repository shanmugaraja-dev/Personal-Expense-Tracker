import React, { useState, useEffect, useMemo } from 'react';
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
  Tag,
  FileText,
  Trash2,
  Check,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import type {
  BankAccount,
  CategorySummary,
  AiParsedExpenseItem,
  BatchExpensePayloadItem,
} from '../types';
import {
  apiFetch,
  currentMonthISO,
  formatINR,
  roundMoney,
  todayISO,
} from '../lib/format';

interface QuickAddModalProps {
  isOpen: boolean;
  onClose: () => void;
  bankAccounts: BankAccount[];
  categories: CategorySummary[];
  preselectedCategoryId?: number;
  initialTab?: 'expense' | 'income' | 'ai' | 'transfer';
  onSuccess: () => Promise<void>;
}

export const QuickAddModal: React.FC<QuickAddModalProps> = ({
  isOpen,
  onClose,
  bankAccounts,
  categories,
  preselectedCategoryId,
  initialTab = 'expense',
  onSuccess,
}) => {
  const [activeTab, setActiveTab] = useState<'expense' | 'income' | 'ai' | 'transfer'>(initialTab);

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

  // ================= EXPENSE FORM =================
  const [expAmount, setExpAmount] = useState('');
  const [expCategoryId, setExpCategoryId] = useState<number>(() => {
    if (preselectedCategoryId) return preselectedCategoryId;
    const funded = categories.find((c) => c.remaining_balance > 0);
    return funded?.id ?? categories[0]?.id ?? 0;
  });
  const [expBankId, setExpBankId] = useState<number>(bankAccounts[0]?.id ?? 0);
  const [expDate, setExpDate] = useState(todayISO());
  const [expSubcategory, setExpSubcategory] = useState('');
  const [expDescription, setExpDescription] = useState('');
  const [expNotes, setExpNotes] = useState('');
  const [showExpAdvanced, setShowExpAdvanced] = useState(false);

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

  const selectedExpCategory = useMemo(
    () => categories.find((c) => c.id === expCategoryId) ?? null,
    [categories, expCategoryId]
  );
  const selectedExpBank = useMemo(
    () => bankAccounts.find((b) => b.id === expBankId) ?? null,
    [bankAccounts, expBankId]
  );

  const parsedExpAmount = useMemo(() => {
    const n = Number(expAmount);
    return Number.isFinite(n) && n > 0 ? roundMoney(n) : 0;
  }, [expAmount]);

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
    if (!expBankId) {
      setError('Please choose a bank account.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          expense_date: expDate,
          month: expDate.slice(0, 7),
          amount: parsedExpAmount,
          category_id: expCategoryId,
          subcategory: expSubcategory.trim(),
          bank_account_id: expBankId,
          description: expDescription.trim(),
          notes: expNotes.trim(),
        }),
      });

      setSuccess(`Expense of ${formatINR(parsedExpAmount)} recorded.`);
      setExpAmount('');
      setExpDescription('');
      setExpNotes('');
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to record expense.');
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

    setSubmitting(true);
    try {
      await apiFetch('/api/incomes', {
        method: 'POST',
        body: JSON.stringify({
          income_date: incDate,
          month: incDate.slice(0, 7),
          source: incSource.trim() || 'Salary',
          total_amount: parsedIncAmount,
          bank_account_id: incBankId,
          notes: incNotes.trim(),
          allocations: [], // Auto-assigned or manual
        }),
      });

      setSuccess(`Income of ${formatINR(parsedIncAmount)} credited.`);
      setIncAmount('');
      setIncNotes('');
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add income.');
    } finally {
      setSubmitting(false);
    }
  };

  // ================= AI PARSE FORM =================
  const [aiText, setAiText] = useState('');
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('user_gemini_api_key') || '');
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [aiParsing, setAiParsing] = useState(false);
  const [parsedAiItems, setParsedAiItems] = useState<AiParsedExpenseItem[]>([]);

  const handleParseAi = async () => {
    if (!aiText.trim()) return;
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
            text: aiText.trim(),
            clientDate: todayISO(),
            clientDay,
            apiKey: apiKey.trim() || undefined,
          }),
        }
      );

      if (res.items && res.items.length > 0) {
        setParsedAiItems(res.items);
      } else {
        setError('Could not detect any expenses. Try e.g. "dinner 450, petrol 500".');
      }
    } catch (err: any) {
      const msg = err?.message || err?.error || '';
      if (
        err?.error === 'GEMINI_API_KEY_REQUIRED' ||
        msg.includes('GEMINI_API_KEY_REQUIRED') ||
        msg.includes('prepayment credits') ||
        msg.includes('invalid')
      ) {
        setShowApiKeyInput(true);
      }
      setError(msg || 'Failed to parse AI prompt.');
    } finally {
      setAiParsing(false);
    }
  };

  const handleSaveAiItems = async () => {
    if (parsedAiItems.length === 0) return;
    setSubmitting(true);
    setError(null);
    setSuccess(null);

    try {
      const payload: BatchExpensePayloadItem[] = parsedAiItems.map((item) => ({
        expense_date: item.expense_date,
        month: item.month,
        amount: item.amount,
        category_id: item.category_id,
        subcategory: item.subcategory || '',
        bank_account_id: item.bank_account_id,
        description: item.description,
        notes: (item as any).notes || '',
      }));

      const res = await apiFetch<{
        success: boolean;
        createdCount: number;
        totalAmount: number;
        transactions: any[];
      }>('/api/ai/batch-expenses', {
        method: 'POST',
        body: JSON.stringify({ items: payload }),
      });

      setSuccess(`Saved ${res.createdCount} expense(s) totaling ${formatINR(res.totalAmount)}.`);
      setParsedAiItems([]);
      setAiText('');
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 900);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save parsed expenses.');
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

    setSubmitting(true);
    try {
      await apiFetch('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          from_bank_id: transferFromId,
          to_bank_id: transferToId,
          amount: parsedTransferAmount,
          transfer_date: transferDate,
          notes: transferNotes.trim(),
        }),
      });

      setSuccess(`Transferred ${formatINR(parsedTransferAmount)} successfully.`);
      setTransferAmount('');
      setTransferNotes('');
      await onSuccess();
      setTimeout(() => {
        onClose();
      }, 700);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to execute transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4 transition-all">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative w-full sm:max-w-xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-t-[28px] sm:rounded-2xl shadow-2xl flex flex-col max-h-[92dvh] sm:max-h-[85vh] z-10 overflow-hidden pb-safe transition-all animate-in slide-in-from-bottom duration-200">
        {/* Mobile bottom sheet drag handle */}
        <div className="w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-3 mb-1 sm:hidden shrink-0" />

        {/* Header with Segmented Tabs */}
        <div className="p-3.5 sm:p-5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
          {/* Segmented Control */}
          <div className="flex-1 flex items-center p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl overflow-x-auto scrollbar-none text-xs font-semibold gap-0.5">
            <button
              type="button"
              onClick={() => { setActiveTab('expense'); setError(null); }}
              className={`flex-1 min-w-[70px] min-h-[36px] flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg transition-all active:scale-95 touch-target ${
                activeTab === 'expense'
                  ? 'bg-rose-500 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <MinusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Expense</span>
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('income'); setError(null); }}
              className={`flex-1 min-w-[70px] min-h-[36px] flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg transition-all active:scale-95 touch-target ${
                activeTab === 'income'
                  ? 'bg-emerald-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <PlusCircle className="w-3.5 h-3.5 shrink-0" />
              <span>Income</span>
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('ai'); setError(null); }}
              className={`flex-1 min-w-[70px] min-h-[36px] flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg transition-all active:scale-95 touch-target ${
                activeTab === 'ai'
                  ? 'bg-indigo-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
              <span>AI Quick</span>
            </button>
            <button
              type="button"
              onClick={() => { setActiveTab('transfer'); setError(null); }}
              className={`flex-1 min-w-[70px] min-h-[36px] flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg transition-all active:scale-95 touch-target ${
                activeTab === 'transfer'
                  ? 'bg-sky-600 text-white shadow-xs font-bold'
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
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all shrink-0"
            aria-label="Close Modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-4">
          {error && (
            <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 flex items-start gap-2.5 text-xs text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {success && (
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2.5 text-xs text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{success}</span>
            </div>
          )}

          {/* ================= TAB 1: EXPENSE ================= */}
          {activeTab === 'expense' && (
            <form onSubmit={handleCreateExpense} className="space-y-4">
              {/* Big Prominent Amount Field */}
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-center">
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Expense Amount
                </label>
                <div className="flex items-center justify-center">
                  <span className="text-2xl sm:text-3xl font-bold text-rose-500 mr-1.5">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    autoFocus
                    placeholder="0"
                    value={expAmount}
                    onChange={(e) => setExpAmount(e.target.value)}
                    className="w-48 text-center text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white bg-transparent outline-none font-mono-num placeholder-slate-300 dark:placeholder-slate-700"
                  />
                </div>

                {/* Quick Amount Suggestion Chips */}
                <div className="flex items-center justify-center gap-2 mt-3">
                  {[50, 100, 200, 500, 1000].map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => setExpAmount(String((Number(expAmount) || 0) + chip))}
                      className="px-2.5 py-1 text-xs font-semibold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-lg hover:border-rose-400 active:scale-95 transition-all"
                    >
                      +{chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Category Selection */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                  <span>Category</span>
                  {selectedExpCategory && (
                    <span className="text-[11px] text-slate-500 font-mono-num">
                      Remaining: {formatINR(selectedExpCategory.remaining_balance)}
                    </span>
                  )}
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-44 overflow-y-auto pr-1">
                  {categories.map((c) => {
                    const isSelected = expCategoryId === c.id;
                    const isLow = c.remaining_balance <= 0;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setExpCategoryId(c.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all min-h-[46px] flex flex-col justify-between active:scale-95 touch-target ${
                          isSelected
                            ? 'border-rose-500 bg-rose-50/70 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 ring-2 ring-rose-500/50'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold truncate">{c.name}</div>
                        <div className={`text-[10px] font-mono-num ${isLow ? 'text-amber-600 dark:text-amber-400 font-bold' : 'text-slate-500 dark:text-slate-400'}`}>
                          {formatINR(c.remaining_balance)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Paid From Account */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5 flex items-center justify-between">
                  <span>Paid From Account</span>
                  {selectedExpBank && (
                    <span className="text-[11px] text-slate-500 font-mono-num">
                      Balance: {formatINR(selectedExpBank.current_balance)}
                    </span>
                  )}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {bankAccounts.map((b) => {
                    const isSelected = expBankId === b.id;
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setExpBankId(b.id)}
                        className={`p-2.5 rounded-xl border text-left transition-all min-h-[46px] active:scale-95 touch-target ${
                          isSelected
                            ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200 ring-2 ring-blue-500/50'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800/60 text-slate-700 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-semibold truncate">
                          {b.nickname ? `${b.bank_name} (${b.nickname})` : b.bank_name}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono-num">
                          {formatINR(b.current_balance)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quick Description */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Description / Merchant (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Swiggy, Fuel, Coffee with friends"
                  value={expDescription}
                  onChange={(e) => setExpDescription(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>

              {/* Advanced Options Toggle (Date, Notes, Subcategory) */}
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowExpAdvanced(!showExpAdvanced)}
                  className="flex items-center gap-1 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200"
                >
                  <span>{showExpAdvanced ? 'Hide additional fields' : '+ Add date, subcategory or notes'}</span>
                  {showExpAdvanced ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {showExpAdvanced && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3 p-3 bg-slate-50 dark:bg-slate-800/40 rounded-xl border border-slate-200 dark:border-slate-800">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Date</label>
                      <input
                        type="date"
                        value={expDate}
                        onChange={(e) => setExpDate(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Subcategory</label>
                      <input
                        type="text"
                        placeholder="e.g. Snacks, Breakfast"
                        value={expSubcategory}
                        onChange={(e) => setExpSubcategory(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Submit Button */}
              <button
                type="submit"
                disabled={submitting || parsedExpAmount <= 0}
                className="w-full min-h-[48px] py-3 px-4 text-sm font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 active:scale-98"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving Expense...</span>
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
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-center">
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Income Amount
                </label>
                <div className="flex items-center justify-center">
                  <span className="text-2xl sm:text-3xl font-bold text-emerald-600 dark:text-emerald-400 mr-1.5">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    autoFocus
                    placeholder="0"
                    value={incAmount}
                    onChange={(e) => setIncAmount(e.target.value)}
                    className="w-56 text-center text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white bg-transparent outline-none font-mono-num placeholder-slate-300 dark:placeholder-slate-700"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Income Source
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {['Salary', 'Freelance', 'Bonus', 'Investment', 'Refund', 'Gift'].map((src) => (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setIncSource(src)}
                      className={`p-2 rounded-xl text-xs font-semibold border transition-all ${
                        incSource === src
                          ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 ring-1 ring-emerald-500'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:border-slate-300'
                      }`}
                    >
                      {src}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                  Deposit Into Account
                </label>
                <select
                  value={incBankId}
                  onChange={(e) => setIncBankId(Number(e.target.value))}
                  className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500"
                >
                  {bankAccounts.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.bank_name} {b.nickname ? `(${b.nickname})` : ''} — Current: {formatINR(b.current_balance)}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Monthly paycheck or client project payout"
                  value={incNotes}
                  onChange={(e) => setIncNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || parsedIncAmount <= 0}
                className="w-full min-h-[48px] py-3 px-4 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 active:scale-98"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Crediting Income...</span>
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

          {/* ================= TAB 3: AI QUICK ================= */}
          {activeTab === 'ai' && (
            <div className="space-y-4">
              <div className="p-3 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/80 rounded-2xl space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-indigo-900 dark:text-indigo-200">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  <span>Gemini Natural Language Entry</span>
                </div>
                <p className="text-xs text-indigo-700 dark:text-indigo-300">
                  Type or paste one or more expenses naturally, e.g.:
                  <br />
                  <span className="italic font-medium">"chai 20, dinner 450 with team from hdfc, petrol 500"</span>
                </p>
              </div>

              <textarea
                rows={3}
                placeholder="petrol 500&#10;groceries 1200&#10;dinner with friends 450"
                value={aiText}
                onChange={(e) => setAiText(e.target.value)}
                className="w-full p-3 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 font-mono-num"
              />

              {parsedAiItems.length === 0 ? (
                <button
                  type="button"
                  onClick={handleParseAi}
                  disabled={aiParsing || !aiText.trim()}
                  className="w-full min-h-[46px] py-2.5 px-4 text-sm font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-xl shadow-md transition-all flex items-center justify-center gap-2"
                >
                  {aiParsing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Parsing with Gemini...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4 text-amber-300" />
                      <span>Parse Expenses</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 dark:text-slate-300">
                    <span>Parsed {parsedAiItems.length} Expense(s):</span>
                    <button
                      type="button"
                      onClick={() => setParsedAiItems([])}
                      className="text-slate-500 hover:text-red-500 text-[11px]"
                    >
                      Clear
                    </button>
                  </div>

                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {parsedAiItems.map((item, idx) => (
                      <div
                        key={idx}
                        className="p-2.5 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded-xl flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {item.description || 'Expense'}
                          </div>
                          <div className="text-[10px] text-slate-500 dark:text-slate-400">
                            {item.category_name} • {item.bank_name}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-bold text-rose-600 dark:text-rose-400 font-mono-num">
                            {formatINR(item.amount)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={handleSaveAiItems}
                    disabled={submitting}
                    className="w-full min-h-[46px] py-2.5 px-4 text-sm font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-xl shadow-md transition-all flex items-center justify-center gap-2"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Saving Batch...</span>
                      </>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Confirm & Save All</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* ================= TAB 4: TRANSFER ================= */}
          {activeTab === 'transfer' && (
            <form onSubmit={handleCreateTransfer} className="space-y-4">
              <div className="bg-slate-50 dark:bg-slate-800/50 p-4 rounded-2xl border border-slate-200 dark:border-slate-800 text-center">
                <label className="block text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
                  Transfer Amount
                </label>
                <div className="flex items-center justify-center">
                  <span className="text-2xl sm:text-3xl font-bold text-sky-600 dark:text-sky-400 mr-1.5">₹</span>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    autoFocus
                    placeholder="0"
                    value={transferAmount}
                    onChange={(e) => setTransferAmount(e.target.value)}
                    className="w-48 text-center text-3xl sm:text-4xl font-extrabold text-slate-900 dark:text-white bg-transparent outline-none font-mono-num placeholder-slate-300 dark:placeholder-slate-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    From Account
                  </label>
                  <select
                    value={transferFromId}
                    onChange={(e) => setTransferFromId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  >
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bank_name} ({formatINR(b.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    To Account
                  </label>
                  <select
                    value={transferToId}
                    onChange={(e) => setTransferToId(Number(e.target.value))}
                    className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  >
                    {bankAccounts.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.bank_name} ({formatINR(b.current_balance)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. ATM withdrawal or self-transfer"
                  value={transferNotes}
                  onChange={(e) => setTransferNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder-slate-400"
                />
              </div>

              <button
                type="submit"
                disabled={submitting || parsedTransferAmount <= 0}
                className="w-full min-h-[48px] py-3 px-4 text-sm font-bold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 active:scale-98"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Transferring...</span>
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
        </div>
      </div>
    </div>
  );
};
