import React, { useEffect, useState } from 'react';
import {
  Building2,
  Tags,
  ArrowLeftRight,
  Plus,
  Pencil,
  Trash2,
  Wallet,
  AlertCircle,
  CheckCircle2,
  Loader2,
  X,
  RotateCcw,
  History,
  Target,
  ArrowUpRight,
  ArrowDownRight,
} from 'lucide-react';
import type { BankAccount, CategorySummary, IncomeCategory, AccountTransfer } from '../types';
import { apiFetch, formatDateShort, formatINR, todayISO, roundMoney } from '../lib/format';
import { getCachedTransfers, setCachedTransfers } from '../lib/cache';

interface VaultViewProps {
  userId: number;
  bankAccounts: BankAccount[];
  categories: CategorySummary[];
  incomeCategories?: IncomeCategory[];
  totalBankBalance: number;
  onRefresh: () => Promise<void>;
  onOpenTransfer: () => void;
}

export const VaultView: React.FC<VaultViewProps> = ({
  userId,
  bankAccounts,
  categories,
  incomeCategories = [],
  totalBankBalance,
  onRefresh,
  onOpenTransfer,
}) => {
  const [subTab, setSubTab] = useState<'accounts' | 'categories' | 'budgets' | 'transfers'>('accounts');
  const [catSection, setCatSection] = useState<'expense' | 'income'>('expense');

  // Account Add / Edit State
  const [showAddBank, setShowAddBank] = useState(false);
  const [bankName, setBankName] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [nickname, setNickname] = useState('');

  const [editingBank, setEditingBank] = useState<BankAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editNickname, setEditNickname] = useState('');
  const [editOpening, setEditOpening] = useState('');

  // Category Add / Edit / Budget State
  const [showAddCat, setShowAddCat] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatNotes, setNewCatNotes] = useState('');

  // Income Category Add State
  const [showAddIncomeCat, setShowAddIncomeCat] = useState(false);
  const [newIncomeCatName, setNewIncomeCatName] = useState('');

  // Category Edit State
  const [editingCat, setEditingCat] = useState<CategorySummary | null>(null);
  const [editCatName, setEditCatName] = useState('');
  const [editCatNotes, setEditCatNotes] = useState('');

  // Income Category Edit State
  const [editingIncomeCat, setEditingIncomeCat] = useState<IncomeCategory | null>(null);
  const [editIncomeCatName, setEditIncomeCatName] = useState('');

  const [budgetModalCat, setBudgetModalCat] = useState<CategorySummary | null>(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  // Transfers List State
  const [transfers, setTransfers] = useState<AccountTransfer[]>(() => getCachedTransfers(userId) || []);
  const [loadingTransfers, setLoadingTransfers] = useState(() => !getCachedTransfers(userId));
  const [reversingId, setReversingId] = useState<number | null>(null);

  // Common UI State
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const hasCashAccount = bankAccounts.some(
    (b) =>
      b.bank_name.toLowerCase().includes('cash') ||
      (b.nickname && b.nickname.toLowerCase().includes('cash'))
  );

  const fetchTransfers = async (forceRefresh = false) => {
    const cached = getCachedTransfers(userId);
    if (cached && !forceRefresh) {
      setTransfers(cached);
      setLoadingTransfers(false);
      return;
    }
    if (!cached) {
      setLoadingTransfers(true);
    }
    try {
      const res = await apiFetch<{ transfers: AccountTransfer[] }>('/api/transfers');
      const list = res.transfers || [];
      setCachedTransfers(userId, list);
      setTransfers(list);
    } catch {
      // ignore
    } finally {
      setLoadingTransfers(false);
    }
  };

  useEffect(() => {
    if (subTab === 'transfers') {
      void fetchTransfers(false);
    }
  }, [subTab]);

  const handleAddBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!bankName.trim()) {
      setError('Account name is required.');
      return;
    }
    const bal = openingBalance === '' ? 0 : Number(openingBalance);
    if (!Number.isFinite(bal) || bal < 0) {
      setError('Opening balance must be zero or positive.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch('/api/banks', {
        method: 'POST',
        body: JSON.stringify({
          bank_name: bankName.trim(),
          opening_balance: bal,
          nickname: nickname.trim(),
        }),
      });
      setBankName('');
      setOpeningBalance('');
      setNickname('');
      setShowAddBank(false);
      setSuccess('Account added successfully.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add bank account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEditBank = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBank) return;
    setError(null);
    setSuccess(null);
    if (!editName.trim()) {
      setError('Account name is required.');
      return;
    }
    const bal = Number(editOpening);
    if (!Number.isFinite(bal) || bal < 0) {
      setError('Opening balance must be valid.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch(`/api/banks/${editingBank.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          bank_name: editName.trim(),
          nickname: editNickname.trim(),
          opening_balance: bal,
        }),
      });
      setEditingBank(null);
      setSuccess('Account updated successfully.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBank = async (bank: BankAccount) => {
    if (!confirm(`Are you sure you want to delete ${bank.bank_name}?`)) return;
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/banks/${bank.id}`, { method: 'DELETE' });
      setSuccess(`Removed "${bank.bank_name}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete bank account.');
    }
  };

  const handleAddCashWallet = async () => {
    setError(null);
    setSuccess(null);
    try {
      await apiFetch('/api/banks/seed-cash', { method: 'POST' });
      setSuccess('Cash in Hand wallet added.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create cash wallet.');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!newCatName.trim()) {
      setError('Category name is required.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/categories', {
        method: 'POST',
        body: JSON.stringify({ name: newCatName.trim(), notes: newCatNotes.trim() }),
      });
      setNewCatName('');
      setNewCatNotes('');
      setShowAddCat(false);
      setSuccess('Custom category created.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create category.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddIncomeCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (!newIncomeCatName.trim()) {
      setError('Income category name is required.');
      return;
    }
    setSubmitting(true);
    try {
      await apiFetch('/api/income-categories', {
        method: 'POST',
        body: JSON.stringify({ name: newIncomeCatName.trim() }),
      });
      setNewIncomeCatName('');
      setShowAddIncomeCat(false);
      setSuccess('Income category created.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create income category.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteIncomeCategory = async (id: number, name: string) => {
    if (!confirm(`Delete income category "${name}"?`)) return;
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/income-categories/${id}`, { method: 'DELETE' });
      setSuccess(`Deleted income category "${name}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete income category.');
    }
  };

  const handleDeleteCategory = async (cat: CategorySummary) => {
    if (!confirm(`Delete expense category "${cat.name}"? If there are transactions linked to it, delete or reassign them first.`)) {
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/categories/${cat.id}`, { method: 'DELETE' });
      setSuccess(`Deleted expense category "${cat.name}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete category.');
    }
  };

  const handleSaveEditCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCat || !editCatName.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/categories/${editingCat.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editCatName.trim(),
          notes: editCatNotes.trim(),
        }),
      });
      setSuccess(`Updated category "${editCatName}".`);
      setEditingCat(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update category.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveEditIncomeCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingIncomeCat || !editIncomeCatName.trim()) return;
    setError(null);
    setSubmitting(true);
    try {
      await apiFetch(`/api/income-categories/${editingIncomeCat.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editIncomeCatName.trim(),
        }),
      });
      setSuccess(`Updated income category "${editIncomeCatName}".`);
      setEditingIncomeCat(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update income category.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveBudget = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!budgetModalCat) return;
    const num = Number(budgetInput);
    if (!Number.isFinite(num) || num < 0) {
      setError('Budget must be positive or 0.');
      return;
    }

    setSavingBudget(true);
    setError(null);
    try {
      await apiFetch(`/api/categories/${budgetModalCat.id}/budget`, {
        method: 'PUT',
        body: JSON.stringify({ monthly_budget: roundMoney(num) }),
      });
      setSuccess(`Updated monthly budget target for ${budgetModalCat.name}.`);
      setBudgetModalCat(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update budget.');
    } finally {
      setSavingBudget(false);
    }
  };

  const handleReverseTransfer = async (transferId: number) => {
    if (!confirm('Reverse this transfer? This will restore balances in both accounts.')) return;
    setReversingId(transferId);
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/transfers/${transferId}/reverse`, { method: 'POST' });
      setSuccess('Transfer reversed.');
      await onRefresh();
      await fetchTransfers(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse transfer.');
    } finally {
      setReversingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub Tabs Segmented Control: Accounts | Categories | Budgets | Transfers */}
      <div className="p-1 bg-slate-100 dark:bg-slate-800/80 rounded-2xl grid grid-cols-4 gap-1">
        <button
          type="button"
          onClick={() => setSubTab('accounts')}
          className={`min-h-[44px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all active:scale-95 touch-target ${
            subTab === 'accounts'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Building2 className="w-4 h-4 shrink-0" />
          <span className="truncate">Accounts</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('categories')}
          className={`min-h-[44px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all active:scale-95 touch-target ${
            subTab === 'categories'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Tags className="w-4 h-4 shrink-0" />
          <span className="truncate">Categories</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('budgets')}
          className={`min-h-[44px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all active:scale-95 touch-target ${
            subTab === 'budgets'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Target className="w-4 h-4 shrink-0" />
          <span className="truncate">Budgets</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('transfers')}
          className={`min-h-[44px] flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-1.5 px-1 sm:px-3 py-1.5 sm:py-2 rounded-xl text-[11px] sm:text-xs font-bold transition-all active:scale-95 touch-target ${
            subTab === 'transfers'
              ? 'bg-white dark:bg-slate-900 text-blue-600 dark:text-blue-400 shadow-xs'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <History className="w-4 h-4 shrink-0" />
          <span className="truncate">Transfers</span>
        </button>
      </div>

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

      {/* ================= SUBTAB: ACCOUNTS ================= */}
      {subTab === 'accounts' && (
        <div className="space-y-4">
          {/* Mobile-First Total Available Balance Hero Card */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-3xl p-4 sm:p-6 shadow-xs space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                  Total Available Balance
                </div>
                <div className="mt-1 text-3xl sm:text-4xl font-black text-slate-900 dark:text-white font-mono-num tracking-tight tabular-nums">
                  {formatINR(totalBankBalance)}
                </div>
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                  Across {bankAccounts.length} active account{bankAccounts.length === 1 ? '' : 's'}
                </p>
              </div>
              <div className="w-10 h-10 rounded-2xl bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800/80">
              <button
                type="button"
                onClick={onOpenTransfer}
                className="flex-1 sm:flex-none min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl shadow-2xs transition-all active:scale-95"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span>Transfer Funds</span>
              </button>
              {!hasCashAccount && (
                <button
                  type="button"
                  onClick={handleAddCashWallet}
                  className="flex-1 sm:flex-none min-h-[40px] inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 rounded-xl transition-all active:scale-95"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>+ Cash Wallet</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAddBank(!showAddBank)}
                className="w-full sm:w-auto sm:ml-auto min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-all shadow-xs active:scale-95"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Account</span>
              </button>
            </div>
          </div>

          {showAddBank && (
            <form onSubmit={handleAddBank} className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-xs font-bold text-slate-900 dark:text-white">New Account</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Bank Name (e.g. HDFC, SBI)"
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  placeholder="Nickname (e.g. Salary, Savings)"
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="Opening Balance (₹)"
                  value={openingBalance}
                  onChange={(e) => setOpeningBalance(e.target.value)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white font-mono-num"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddBank(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                >
                  Save Account
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {bankAccounts.map((b) => {
              const isCash = b.bank_name.toLowerCase().includes('cash') || (b.nickname && b.nickname.toLowerCase().includes('cash'));
              return (
                <div
                  key={b.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${isCash ? 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300' : 'bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-300'}`}>
                          {isCash ? <Wallet className="w-4 h-4" /> : <Building2 className="w-4 h-4" />}
                        </div>
                        <div>
                          <div className="text-xs font-bold text-slate-900 dark:text-white truncate max-w-[140px]">
                            {b.bank_name}
                          </div>
                          {b.nickname && (
                            <div className="text-[10px] text-slate-500 dark:text-slate-400">
                              {b.nickname}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingBank(b);
                            setEditName(b.bank_name);
                            setEditNickname(b.nickname || '');
                            setEditOpening(String(b.opening_balance));
                          }}
                          className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
                          title="Edit"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteBank(b)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-md"
                          title="Delete"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-4">
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">Current Balance</div>
                      <div className="text-xl font-extrabold text-blue-600 dark:text-blue-400 font-mono-num mt-0.5">
                        {formatINR(b.current_balance)}
                      </div>
                    </div>
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-700/60 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                    <span>Opening: {formatINR(b.opening_balance)}</span>
                    <button
                      type="button"
                      onClick={onOpenTransfer}
                      className="text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Transfer
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================= SUBTAB: CATEGORIES (EXPENSE & INCOME) ================= */}
      {subTab === 'categories' && (
        <div className="space-y-4">
          {/* Sub-toggle: Full-width segmented control on mobile, compact on desktop */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="p-1 bg-slate-100 dark:bg-slate-800/80 rounded-2xl flex items-center w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setCatSection('expense')}
                className={`flex-1 sm:flex-initial px-3.5 py-2 text-xs font-bold rounded-xl transition-all active:scale-95 flex items-center justify-center gap-1.5 ${
                  catSection === 'expense'
                    ? 'bg-rose-500 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ArrowDownRight className="w-3.5 h-3.5" />
                <span>Expense ({categories.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCatSection('income')}
                className={`flex-1 sm:flex-initial px-3.5 py-2 text-xs font-bold rounded-xl transition-all active:scale-95 flex items-center justify-center gap-1.5 ${
                  catSection === 'income'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>Income ({incomeCategories.length})</span>
              </button>
            </div>

            {/* Mobile-friendly Add Button (cleanly positioned) */}
            <div className="w-full sm:w-auto flex justify-end">
              {catSection === 'expense' ? (
                <button
                  type="button"
                  onClick={() => setShowAddCat(!showAddCat)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 dark:hover:bg-rose-900/40 rounded-xl transition-colors active:scale-95"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Expense Category</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowAddIncomeCat(!showAddIncomeCat)}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/40 rounded-xl transition-colors active:scale-95"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Income Category</span>
                </button>
              )}
            </div>
          </div>

          {/* Form to add Expense Category */}
          {catSection === 'expense' && showAddCat && (
            <form onSubmit={handleAddCategory} className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-xs font-bold text-slate-900 dark:text-white">Create Expense Category</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Category Name (e.g. Travel, Gym, Books)"
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
                <input
                  type="text"
                  placeholder="Notes / Description"
                  value={newCatNotes}
                  onChange={(e) => setNewCatNotes(e.target.value)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddCat(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                >
                  Create Category
                </button>
              </div>
            </form>
          )}

          {/* Form to add Income Category */}
          {catSection === 'income' && showAddIncomeCat && (
            <form onSubmit={handleAddIncomeCategory} className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-xs font-bold text-slate-900 dark:text-white">Create Income Category / Source</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Category Name (e.g. Consulting, Rental, Dividends)"
                  value={newIncomeCatName}
                  onChange={(e) => setNewIncomeCatName(e.target.value)}
                  className="px-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowAddIncomeCat(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                >
                  Create Income Category
                </button>
              </div>
            </form>
          )}

          {/* Expense Categories List (Without remaining budget badge; with edit & delete buttons) */}
          {catSection === 'expense' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {categories.map((c) => (
                <div
                  key={c.id}
                  className="p-3.5 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs flex items-center justify-between gap-3 hover:border-slate-300 dark:hover:border-slate-600 transition-all"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{c.name}</div>
                    {c.notes ? (
                      <div className="text-[10px] text-slate-400 truncate mt-0.5">{c.notes}</div>
                    ) : (
                      <div className="text-[10px] text-slate-400 mt-0.5">{c.is_default ? 'Default Category' : 'Custom Category'}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingCat(c);
                        setEditCatName(c.name);
                        setEditCatNotes(c.notes || '');
                      }}
                      className="p-1.5 text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700/60 transition-colors"
                      title="Edit Category"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {!c.is_default && (
                      <button
                        type="button"
                        onClick={() => handleDeleteCategory(c)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                        title="Delete Category"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Income Categories List (With edit & delete buttons) */}
          {catSection === 'income' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {incomeCategories.map((inc) => (
                <div
                  key={inc.id}
                  className="p-3.5 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs flex items-center justify-between gap-3 hover:border-slate-300 dark:hover:border-slate-600 transition-all"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-xs shrink-0">
                      {inc.name.charAt(0).toUpperCase()}
                    </div>
                    <div className="min-w-0 truncate">
                      <div className="text-xs font-bold text-slate-900 dark:text-white truncate">{inc.name}</div>
                      <span className="text-[10px] text-slate-400 block truncate">
                        {inc.is_default ? 'Standard Source' : 'Custom Source'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingIncomeCat(inc);
                        setEditIncomeCatName(inc.name);
                      }}
                      className="p-1.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-700/60 transition-colors"
                      title="Edit Income Category"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {!inc.is_default && (
                      <button
                        type="button"
                        onClick={() => handleDeleteIncomeCategory(inc.id, inc.name)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                        title="Delete category"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ================= SUBTAB: BUDGETS (WITHOUT ADD CATEGORY BUTTON) ================= */}
      {subTab === 'budgets' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Monthly Category Budgets
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Set monthly spending caps for each category
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {categories.map((c) => {
              const allocated = c.allocated_amount || 0;
              const spent = c.spent_in_period ?? c.spent_amount ?? 0;
              const remaining = c.remaining_balance || 0;
              const target = c.monthly_budget || 0;
              const progressCap = target > 0 ? target : allocated;
              const pct = progressCap > 0 ? Math.min(Math.round((spent / progressCap) * 100), 100) : 0;
              const isOver = target > 0 ? spent > target : remaining < 0;

              return (
                <div
                  key={c.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">{c.name}</div>
                      {c.notes && (
                        <div className="text-[10px] text-slate-400 truncate max-w-[180px]">{c.notes}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setBudgetModalCat(c);
                        setBudgetInput(String(c.monthly_budget || ''));
                      }}
                      className="px-2 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/40 rounded-lg hover:bg-blue-100"
                    >
                      {target > 0 ? `Cap: ${formatINR(target)}` : 'Set Budget'}
                    </button>
                  </div>

                  <div>
                    <div className="flex justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono-num mb-1">
                      <span>Spent: {formatINR(spent)}</span>
                      <span>Rem: {formatINR(remaining)}</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 dark:bg-slate-700 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          isOver
                            ? 'bg-rose-500'
                            : pct > 80
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ================= SUBTAB: TRANSFERS ================= */}
      {subTab === 'transfers' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Inter-Account Transfer History
            </h3>
            <button
              type="button"
              onClick={onOpenTransfer}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 rounded-lg transition-colors"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>New Transfer</span>
            </button>
          </div>

          {loadingTransfers ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading transfers...</div>
          ) : transfers.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500 bg-white dark:bg-slate-800/40 rounded-2xl border border-slate-200 dark:border-slate-800">
              No transfers recorded yet.
            </div>
          ) : (
            <div className="space-y-2.5">
              {transfers.map((t) => (
                <div
                  key={t.id}
                  className="p-3.5 bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 rounded-2xl flex items-center justify-between gap-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <span>{t.from_bank_name}</span>
                      <span className="text-slate-400">→</span>
                      <span>{t.to_bank_name}</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {formatDateShort(t.transfer_date)} {t.notes ? `• ${t.notes}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-bold text-blue-600 dark:text-blue-400 font-mono-num text-sm">
                      {formatINR(t.amount)}
                    </span>
                    <button
                      type="button"
                      disabled={reversingId === t.id}
                      onClick={() => handleReverseTransfer(t.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg"
                      title="Reverse Transfer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}



      {/* Target Budget Modal (With Already Spent Clarity - Item 3) */}
      {budgetModalCat && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Set Budget Cap
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">{budgetModalCat.name}</p>
              </div>
              <button
                type="button"
                onClick={() => setBudgetModalCat(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Already Spent this Month Banner */}
            <div className="p-3 bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200/80 dark:border-amber-800/60 rounded-xl space-y-1">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-amber-800 dark:text-amber-300">Already Spent this Month:</span>
                <span className="font-extrabold font-mono-num text-amber-900 dark:text-amber-200">
                  {formatINR(budgetModalCat.spent_in_period ?? budgetModalCat.spent_amount)}
                </span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-amber-700/80 dark:text-amber-400/80">
                <span>Envelope Allocation:</span>
                <span className="font-mono-num">{formatINR(budgetModalCat.allocated_amount)}</span>
              </div>
            </div>

            <form onSubmit={handleSaveBudget} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Monthly Cap (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  placeholder="e.g. 5000 (0 for no cap)"
                  value={budgetInput}
                  onChange={(e) => setBudgetInput(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono-num"
                  autoFocus
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Spending limit automatically resets to ₹0 on the 1st of every month.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBudgetModalCat(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBudget}
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl"
                >
                  {savingBudget ? 'Saving...' : 'Set Cap'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Category Modal */}
      {editingCat && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Edit Expense Category
              </h4>
              <button
                type="button"
                onClick={() => setEditingCat(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditCategory} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Category Name
                </label>
                <input
                  type="text"
                  required
                  value={editCatName}
                  onChange={(e) => setEditCatName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  autoFocus
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Notes / Description (Optional)
                </label>
                <input
                  type="text"
                  value={editCatNotes}
                  onChange={(e) => setEditCatNotes(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingCat(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl"
                >
                  {submitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Income Category Modal */}
      {editingIncomeCat && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Edit Income Category
              </h4>
              <button
                type="button"
                onClick={() => setEditingIncomeCat(null)}
                className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditIncomeCategory} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Source / Category Name
                </label>
                <input
                  type="text"
                  required
                  value={editIncomeCatName}
                  onChange={(e) => setEditIncomeCatName(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  autoFocus
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingIncomeCat(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl"
                >
                  {submitting ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Bank Modal */}
      {editingBank && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Edit Account
              </h4>
              <button
                type="button"
                onClick={() => setEditingBank(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditBank} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Bank Name
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nickname
                </label>
                <input
                  type="text"
                  value={editNickname}
                  onChange={(e) => setEditNickname(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Opening Balance (₹)
                </label>
                <input
                  type="number"
                  step="any"
                  value={editOpening}
                  onChange={(e) => setEditOpening(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white font-mono-num"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingBank(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl"
                >
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
