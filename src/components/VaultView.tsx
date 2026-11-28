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

interface VaultViewProps {
  bankAccounts: BankAccount[];
  categories: CategorySummary[];
  incomeCategories?: IncomeCategory[];
  totalBankBalance: number;
  onRefresh: () => Promise<void>;
  onOpenTransfer: () => void;
}

// In-memory SWR cache for transfers
let cachedTransfers: AccountTransfer[] | null = null;

export const VaultView: React.FC<VaultViewProps> = ({
  bankAccounts,
  categories,
  incomeCategories = [],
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

  const [budgetModalCat, setBudgetModalCat] = useState<CategorySummary | null>(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  // Transfers List State
  const [transfers, setTransfers] = useState<AccountTransfer[]>(() => cachedTransfers || []);
  const [loadingTransfers, setLoadingTransfers] = useState(() => !cachedTransfers);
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

  const fetchTransfers = async () => {
    if (!cachedTransfers) {
      setLoadingTransfers(true);
    }
    try {
      const res = await apiFetch<{ transfers: AccountTransfer[] }>('/api/transfers');
      cachedTransfers = res.transfers || [];
      setTransfers(cachedTransfers);
    } catch {
      // ignore
    } finally {
      setLoadingTransfers(false);
    }
  };

  useEffect(() => {
    if (subTab === 'transfers') {
      void fetchTransfers();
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
      await fetchTransfers();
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
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
                Active Bank Accounts & Wallets
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {bankAccounts.length} account{bankAccounts.length === 1 ? '' : 's'} registered
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenTransfer}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-xl shadow-xs transition-colors"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-blue-600" />
                <span>Transfer Funds</span>
              </button>
              {!hasCashAccount && (
                <button
                  type="button"
                  onClick={handleAddCashWallet}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 rounded-xl transition-colors"
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>+ Cash Wallet</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowAddBank(!showAddBank)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors shadow-xs"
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
          {/* Sub-toggle: Expense vs Income Categories */}
          <div className="flex items-center justify-between gap-3">
            <div className="p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCatSection('expense')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all active:scale-95 flex items-center gap-1.5 ${
                  catSection === 'expense'
                    ? 'bg-rose-500 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ArrowDownRight className="w-3.5 h-3.5" />
                <span>Expense Categories ({categories.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setCatSection('income')}
                className={`px-3 py-1.5 text-xs font-bold rounded-lg transition-all active:scale-95 flex items-center gap-1.5 ${
                  catSection === 'income'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>Income Categories ({incomeCategories.length})</span>
              </button>
            </div>

            {catSection === 'expense' ? (
              <button
                type="button"
                onClick={() => setShowAddCat(!showAddCat)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/50 hover:bg-rose-100 rounded-lg transition-colors shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Expense Category</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowAddIncomeCat(!showAddIncomeCat)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 rounded-lg transition-colors shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Income Category</span>
              </button>
            )}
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

          {/* Expense Categories List */}
          {catSection === 'expense' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {categories.map((c) => (
                <div
                  key={c.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs flex items-center justify-between"
                >
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">{c.name}</div>
                    {c.notes && (
                      <div className="text-[10px] text-slate-400 truncate max-w-[180px] mt-0.5">{c.notes}</div>
                    )}
                  </div>
                  <span className="text-[11px] font-mono-num font-semibold px-2 py-0.5 rounded-md bg-rose-50 dark:bg-rose-950/40 text-rose-600 dark:text-rose-400">
                    Rem: {formatINR(c.remaining_balance)}
                  </span>
                </div>
              ))}
            </div>
          )}

          {/* Income Categories List */}
          {catSection === 'income' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {incomeCategories.map((inc) => (
                <div
                  key={inc.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs flex items-center justify-between"
                >
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center font-bold text-xs">
                      {inc.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="text-xs font-bold text-slate-900 dark:text-white">{inc.name}</div>
                      <span className="text-[10px] text-slate-400">
                        {inc.is_default ? 'Standard Source' : 'Custom Source'}
                      </span>
                    </div>
                  </div>

                  {!inc.is_default && (
                    <button
                      type="button"
                      onClick={() => handleDeleteIncomeCategory(inc.id, inc.name)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg transition-colors"
                      title="Delete category"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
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
              const spent = c.spent_amount || 0;
              const remaining = c.remaining_balance || 0;
              const target = c.monthly_budget || 0;
              const progressCap = target > 0 ? target : allocated;
              const pct = progressCap > 0 ? Math.min(Math.round((spent / progressCap) * 100), 100) : 0;
              const isOver = remaining < 0 || (target > 0 && spent > target);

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



      {/* Target Budget Modal */}
      {budgetModalCat && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Set Budget Cap for {budgetModalCat.name}
              </h4>
              <button
                type="button"
                onClick={() => setBudgetModalCat(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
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
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBudgetModalCat(null)}
                  className="px-3 py-1.5 text-xs text-slate-600 dark:text-slate-400"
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
