import React, { useEffect, useState } from 'react';
import {
  Building2,
  Plus,
  Pencil,
  Trash2,
  AlertCircle,
  CheckCircle2,
  X,
  ArrowLeftRight,
  Wallet,
  Loader2,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import { AppSelect } from './AppSelect';
import type { BankAccount, AccountTransfer } from '../types';
import { apiFetch, formatDateShort, formatINR, todayISO } from '../lib/format';
import { useBackHandler } from '../lib/backNav';
import { useFeedback } from './AppFeedback';

interface BankAccountsViewProps {
  bankAccounts: BankAccount[];
  totalBankBalance: number;
  onRefresh: () => Promise<void>;
}

export const BankAccountsView: React.FC<BankAccountsViewProps> = ({
  bankAccounts,
  totalBankBalance,
  onRefresh,
}) => {
  const { confirm } = useFeedback();
  const [showAddForm, setShowAddForm] = useState(false);
  const [bankName, setBankName] = useState('');
  const [openingBalance, setOpeningBalance] = useState('');
  const [nickname, setNickname] = useState('');

  const [editingBank, setEditingBank] = useState<BankAccount | null>(null);
  const [editName, setEditName] = useState('');
  const [editNickname, setEditNickname] = useState('');
  const [editOpening, setEditOpening] = useState('');

  // Transfer State
  const [showTransferModal, setShowTransferModal] = useState(false);
  useBackHandler(Boolean(editingBank), () => setEditingBank(null));
  useBackHandler(showTransferModal, () => setShowTransferModal(false));
  const [fromBankId, setFromBankId] = useState<number>(0);
  const [toBankId, setToBankId] = useState<number>(0);
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDate, setTransferDate] = useState(todayISO());
  const [transferNotes, setTransferNotes] = useState('');
  const [transferring, setTransferring] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);

  // Transfers History State
  const [transfers, setTransfers] = useState<AccountTransfer[]>([]);
  const [loadingTransfers, setLoadingTransfers] = useState(false);
  const [reversingId, setReversingId] = useState<number | null>(null);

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
      // Ignore background fetch error
    } finally {
      setLoadingTransfers(false);
    }
  };

  useEffect(() => {
    void fetchTransfers();
  }, []);

  const handleAddBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    if (!bankName.trim()) {
      setError('Bank name is required.');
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
      setShowAddForm(false);
      setSuccess('Bank account added successfully.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add bank account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddCashWallet = async () => {
    setError(null);
    setSuccess(null);
    try {
      await apiFetch('/api/banks/seed-cash', { method: 'POST' });
      setSuccess('Cash in Hand (Cash Wallet) added.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create Cash Wallet.');
    }
  };

  const openEdit = (bank: BankAccount) => {
    setError(null);
    setSuccess(null);
    setEditingBank(bank);
    setEditName(bank.bank_name);
    setEditNickname(bank.nickname || '');
    setEditOpening(String(bank.opening_balance));
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBank) return;
    setError(null);
    setSuccess(null);

    if (!editName.trim()) {
      setError('Bank name is required.');
      return;
    }
    const opBal = Number(editOpening);
    if (!Number.isFinite(opBal) || opBal < 0) {
      setError('Opening balance must be zero or positive.');
      return;
    }

    setSubmitting(true);
    try {
      await apiFetch(`/api/banks/${editingBank.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          bank_name: editName.trim(),
          nickname: editNickname.trim(),
          opening_balance: opBal,
        }),
      });
      setEditingBank(null);
      setSuccess('Bank account updated successfully.');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update bank account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteBank = async (bank: BankAccount) => {
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/banks/${bank.id}`, { method: 'DELETE' });
      setSuccess(`Removed bank account "${bank.bank_name}".`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete bank account.');
    }
  };

  const openTransfer = () => {
    setTransferError(null);
    if (bankAccounts.length < 2) {
      setError('You need at least two accounts to transfer money.');
      return;
    }
    setFromBankId(bankAccounts[0].id);
    setToBankId(bankAccounts[1]?.id ?? bankAccounts[0].id);
    setTransferAmount('');
    setTransferNotes('');
    setTransferDate(todayISO());
    setShowTransferModal(true);
  };

  const handleExecuteTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    setTransferError(null);

    const amt = Number(transferAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setTransferError('Please enter a valid transfer amount.');
      return;
    }
    if (fromBankId === toBankId) {
      setTransferError('Source and destination accounts must be different.');
      return;
    }

    setTransferring(true);
    try {
      await apiFetch('/api/transfers', {
        method: 'POST',
        body: JSON.stringify({
          from_bank_id: fromBankId,
          to_bank_id: toBankId,
          amount: amt,
          transfer_date: transferDate,
          notes: transferNotes.trim(),
        }),
      });
      setShowTransferModal(false);
      setSuccess('Transfer executed successfully.');
      await Promise.all([onRefresh(), fetchTransfers()]);
    } catch (err: any) {
      setTransferError(err?.message || 'Transfer failed.');
    } finally {
      setTransferring(false);
    }
  };

  const handleReverseTransfer = async (t: AccountTransfer) => {
    const ok = await confirm({
      title: 'Reverse transfer?',
      message: `Reverse ${formatINR(t.amount)} from ${t.to_bank_name} back to ${t.from_bank_name}?`,
      confirmLabel: 'Reverse Transfer',
      tone: 'danger',
    });
    if (!ok) return;
    setReversingId(t.id);
    setError(null);
    setSuccess(null);
    try {
      await apiFetch(`/api/transfers/${t.id}`, { method: 'DELETE' });
      setSuccess('Transfer reversed and balances restored.');
      await Promise.all([onRefresh(), fetchTransfers()]);
    } catch (err: any) {
      setError(err?.message || 'Failed to reverse transfer.');
    } finally {
      setReversingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            Bank Accounts & Wallets
          </h2>
          <p className="text-sm text-slate-500">
            Total Holdings:{' '}
            <span className="font-semibold text-blue-600 font-mono-num">
              {formatINR(totalBankBalance)}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!hasCashAccount && (
            <button
              type="button"
              onClick={handleAddCashWallet}
              className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition"
              title="Add a Cash in Hand account to track physical cash spending"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>+ Add Cash Wallet</span>
            </button>
          )}

          <button
            type="button"
            onClick={openTransfer}
            disabled={bankAccounts.length < 2}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition disabled:opacity-50"
            title="Transfer money between accounts (e.g. ATM cash withdrawal or bank to bank)"
          >
            <ArrowLeftRight className="w-4 h-4 text-slate-600" />
            <span>Transfer Money</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setError(null);
              setSuccess(null);
              setShowAddForm((prev) => !prev);
            }}
            className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>Add Account</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-700">
          <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {success && (
        <div className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-start gap-2.5 text-sm text-emerald-700">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{success}</span>
        </div>
      )}

      {showAddForm && (
        <form
          onSubmit={handleAddBank}
          className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 shadow-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900">New Account</h3>
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="text-slate-400 hover:text-slate-600 p-1"
              aria-label="Close form"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Account / Bank Name <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g., HDFC, SBI, Cash in Hand"
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Opening Balance (₹) <span className="text-red-600">*</span>
              </label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0"
                required
                placeholder="0"
                value={openingBalance}
                onChange={(e) => setOpeningBalance(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">
                Nickname (Optional)
              </label>
              <input
                type="text"
                placeholder="e.g., Salary Account, Cash Wallet"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
            >
              {submitting ? 'Adding...' : 'Save Account'}
            </button>
          </div>
        </form>
      )}

      {/* Account Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {bankAccounts.map((bank) => {
          const isCash =
            bank.bank_name.toLowerCase().includes('cash') ||
            (bank.nickname && bank.nickname.toLowerCase().includes('cash'));
          return (
            <div
              key={bank.id}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 hover:border-slate-300 transition"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center shrink-0 ${
                      isCash
                        ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                        : 'bg-blue-50 text-blue-600 border border-blue-200'
                    }`}
                  >
                    {isCash ? <Wallet className="w-5 h-5" /> : <Building2 className="w-5 h-5" />}
                  </div>
                  <div>
                    <h3 className="text-base font-semibold text-slate-900 leading-tight">
                      {bank.bank_name}
                    </h3>
                    {bank.nickname && (
                      <p className="text-xs text-slate-500 mt-0.5">{bank.nickname}</p>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEdit(bank)}
                    className="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-50 rounded-md transition"
                    title="Edit account details"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {bankAccounts.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleDeleteBank(bank)}
                      className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition"
                      title="Delete account"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-baseline justify-between">
                <span className="text-xs text-slate-500">Current Balance</span>
                <span
                  className={`text-xl font-bold font-mono-num ${
                    bank.current_balance < 0 ? 'text-red-600' : 'text-slate-900'
                  }`}
                >
                  {formatINR(bank.current_balance)}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Opening: {formatINR(bank.opening_balance)}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Transfer History Section */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="w-4 h-4 text-slate-500" />
            <h3 className="text-sm font-bold text-slate-900">Inter-Account Transfers</h3>
          </div>
          <span className="text-xs text-slate-500">{transfers.length} records</span>
        </div>

        {transfers.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">
            No transfers recorded yet. Use "Transfer Money" to move funds between bank accounts or record cash withdrawals.
          </div>
        ) : (
          <div className="divide-y divide-slate-100 max-h-64 overflow-y-auto pr-1">
            {transfers.map((t) => (
              <div key={t.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-medium text-slate-800">
                    <span className="font-semibold text-slate-900">{t.from_bank_name}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="font-semibold text-emerald-700">{t.to_bank_name}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2">
                    <span>{formatDateShort(t.transfer_date)}</span>
                    {t.notes && <span>• {t.notes}</span>}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span className="font-bold text-slate-900 font-mono-num text-sm">
                    {formatINR(t.amount)}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleReverseTransfer(t)}
                    disabled={reversingId === t.id}
                    className="p-1 text-slate-400 hover:text-red-600 rounded transition"
                    title="Reverse this transfer"
                  >
                    {reversingId === t.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Transfer Money Modal */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                  <ArrowLeftRight className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Transfer Money</h3>
                  <p className="text-xs text-slate-500">Between your own accounts / cash</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {transferError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{transferError}</span>
              </div>
            )}

            <form onSubmit={handleExecuteTransfer} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    From (Deduct)
                  </label>
                  <AppSelect
                    title="Transfer From"
                    value={String(fromBankId)}
                    onChange={(val) => setFromBankId(Number(val))}
                    options={bankAccounts.map((b) => ({
                      value: String(b.id),
                      label: b.bank_name,
                      hint: formatINR(b.current_balance),
                    }))}
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    To (Credit)
                  </label>
                  <AppSelect
                    title="Transfer To"
                    value={String(toBankId)}
                    onChange={(val) => setToBankId(Number(val))}
                    options={bankAccounts.map((b) => ({
                      value: String(b.id),
                      label: b.bank_name,
                      hint: formatINR(b.current_balance),
                    }))}
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Transfer Amount (₹) <span className="text-red-600">*</span>
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="1"
                  required
                  placeholder="e.g., 5000"
                  value={transferAmount}
                  onChange={(e) => setTransferAmount(e.target.value)}
                  className="w-full px-3.5 py-2 text-sm font-mono-num font-semibold border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Date</label>
                  <input
                    type="date"
                    value={transferDate}
                    onChange={(e) => setTransferDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    placeholder="e.g., ATM withdrawal, HDFC bill"
                    value={transferNotes}
                    onChange={(e) => setTransferNotes(e.target.value)}
                    className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <p className="text-[11px] text-slate-500 bg-slate-50 p-2.5 rounded-lg border border-slate-200">
                💡 Account transfers update your bank balances without affecting your monthly expense or income reports.
              </p>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowTransferModal(false)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 rounded-lg transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={transferring}
                  className="px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition flex items-center gap-1.5"
                >
                  {transferring ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Transferring...</span>
                    </>
                  ) : (
                    <span>Execute Transfer</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Bank Modal */}
      {editingBank && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-end sm:items-center justify-center sm:p-4">
          <div className="w-full sm:max-w-md bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl p-5 sm:p-6 pb-safe">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-slate-900">Edit Account</h3>
              <button
                type="button"
                onClick={() => setEditingBank(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Account Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nickname
                </label>
                <input
                  type="text"
                  value={editNickname}
                  onChange={(e) => setEditNickname(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Opening Balance (₹)
                </label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  required
                  value={editOpening}
                  onChange={(e) => setEditOpening(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-sm font-mono-num border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingBank(null)}
                  className="min-h-[44px] px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg"
                >
                  {submitting ? 'Updating...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
