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
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { BankAccount, CategorySummary, AccountTransfer } from '../types';
import { apiFetch, formatDateShort, formatINR, todayISO, roundMoney } from '../lib/format';

interface VaultViewProps {
  bankAccounts: BankAccount[];
  categories: CategorySummary[];
  totalBankBalance: number;
  onRefresh: () => Promise<void>;
  onOpenTransfer: () => void;
}

export const VaultView: React.FC<VaultViewProps> = ({
  bankAccounts,
  categories,
  totalBankBalance,
  onRefresh,
  onOpenTransfer,
}) => {
  const [subTab, setSubTab] = useState<'accounts' | 'categories' | 'transfers'>('accounts');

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

  const [budgetModalCat, setBudgetModalCat] = useState<CategorySummary | null>(null);
  const [budgetInput, setBudgetInput] = useState('');
  const [savingBudget, setSavingBudget] = useState(false);

  // Transfers List State
  const [transfers, setTransfers] = useState<AccountTransfer[]>([]);
  const [loadingTransfers, setLoadingTransfers] = useState(false);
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
    setLoadingTransfers(true);
    try {
      const res = await apiFetch<{ transfers: AccountTransfer[] }>('/api/transfers');
      setTransfers(res.transfers || []);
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
      {/* Vault Header Card */}
      <div className="bg-gradient-to-br from-blue-600 via-indigo-600 to-indigo-800 dark:from-slate-900 dark:via-indigo-950 dark:to-slate-900 rounded-3xl p-5 sm:p-7 text-white shadow-lg">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <div className="text-xs uppercase tracking-wider text-blue-100 dark:text-indigo-300 font-semibold">
              Financial Vault
            </div>
            <div className="text-2xl sm:text-3xl font-extrabold mt-1 font-mono-num">
              {formatINR(totalBankBalance)}
            </div>
            <div className="text-xs text-blue-100/80 dark:text-slate-400 mt-1">
              Combined balance across {bankAccounts.length} account{bankAccounts.length === 1 ? '' : 's'}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onOpenTransfer}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-indigo-900 bg-white hover:bg-blue-50 rounded-xl shadow-xs transition-colors"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>Transfer Funds</span>
            </button>
            {!hasCashAccount && (
              <button
                type="button"
                onClick={handleAddCashWallet}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-white/20 hover:bg-white/30 rounded-xl backdrop-blur-xs transition-colors"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>+ Cash Wallet</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Sub Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
        <button
          type="button"
          onClick={() => setSubTab('accounts')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            subTab === 'accounts'
              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Accounts & Wallets ({bankAccounts.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('categories')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            subTab === 'categories'
              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <Tags className="w-4 h-4" />
          <span>Category Budgets ({categories.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('transfers')}
          className={`flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-all ${
            subTab === 'transfers'
              ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
          }`}
        >
          <History className="w-4 h-4" />
          <span>Transfer Ledger</span>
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
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Active Bank Accounts & Cash
            </h3>
            <button
              type="button"
              onClick={() => setShowAddBank(!showAddBank)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Account</span>
            </button>
          </div>

          {/* Add Account Inline Form */}
          {showAddBank && (
            <form onSubmit={handleAddBank} className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-xs font-bold text-slate-900 dark:text-white">New Bank or Wallet Account</div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Bank Name (e.g. HDFC Bank, SBI)"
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

          {/* Accounts Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {bankAccounts.map((b) => {
              const isCash = b.bank_name.toLowerCase().includes('cash') || (b.nickname && b.nickname.toLowerCase().includes('cash'));
              return (
                <div
                  key={b.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs hover:shadow-md transition-all flex flex-col justify-between"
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
                      className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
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

      {/* ================= SUBTAB: CATEGORIES ================= */}
      {subTab === 'categories' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-200">
              Monthly Category Budgets & Caps
            </h3>
            <button
              type="button"
              onClick={() => setShowAddCat(!showAddCat)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Category</span>
            </button>
          </div>

          {/* Add Category Inline Form */}
          {showAddCat && (
            <form onSubmit={handleAddCategory} className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-200 dark:border-slate-700 space-y-3">
              <div className="text-xs font-bold text-slate-900 dark:text-white">Create Custom Category</div>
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
                  className="px-4 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-lg"
                >
                  Create Category
                </button>
              </div>
            </form>
          )}

          {/* Categories Grid */}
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
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 shadow-xs hover:shadow-md transition-all space-y-3"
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
                      className="px-2 py-1 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/40 rounded-lg hover:bg-indigo-100"
                    >
                      {target > 0 ? `Cap: ${formatINR(target)}` : 'Set Budget'}
                    </button>
                  </div>

                  {/* Progress Bar */}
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
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 hover:bg-indigo-100 rounded-lg transition-colors"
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
                    <span className="font-bold text-sky-600 dark:text-sky-400 font-mono-num text-sm">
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
                  className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl"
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
                Edit Bank Account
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
