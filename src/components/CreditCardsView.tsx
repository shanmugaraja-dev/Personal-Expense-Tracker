import React, { useMemo, useState } from 'react';
import {
  CreditCard as CreditCardIcon,
  Plus,
  Pencil,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Calendar,
  Target,
  ShieldCheck,
  AlertTriangle,
  X,
  Loader2,
  RotateCcw,
  ArrowUpRight,
  History,
} from 'lucide-react';
import { AppSelect } from './AppSelect';
import type {
  BankAccount,
  CreditCard,
  CreditCardPayment,
  CreditCardSummary,
} from '../types';
import {
  apiFetch,
  currentMonthISO,
  formatDateShort,
  formatINR,
  formatMonthLabel,
  isNetworkError,
  roundMoney,
  todayISO,
} from '../lib/format';
import { applyOptimisticOfflineUpdate, enqueueSyncItem } from '../lib/offlineDb';
import { syncManager } from '../lib/syncWorker';
import { useBackHandler } from '../lib/backNav';
import { hapticSuccess } from '../lib/haptics';
import { BottomSheetModal } from './BottomSheetModal';
import { CardTransactionsSheet } from './CardTransactionsSheet';

interface CreditCardsViewProps {
  userId: number;
  bankAccounts: BankAccount[];
  creditCards: CreditCard[];
  summary: CreditCardSummary;
  payments: CreditCardPayment[];
  totalBankBalance: number;
  onRefresh: () => Promise<void>;
  onViewCardActivity?: (cardId: number | 'all', month?: string) => void;
}

const NETWORKS = ['Visa', 'Mastercard', 'RuPay', 'Amex', 'Diners'];

export const CreditCardsView: React.FC<CreditCardsViewProps> = ({
  userId,
  bankAccounts,
  creditCards,
  summary,
  payments,
  totalBankBalance,
  onRefresh,
  onViewCardActivity,
}) => {
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Overall Monthly CC Cap Modal
  const [capModalOpen, setCapModalOpen] = useState(false);
  const [capInput, setCapInput] = useState(
    summary.overallMonthlyBudget > 0 ? String(summary.overallMonthlyBudget) : ''
  );

  // Add / Edit Card Form Modal
  const [cardModalOpen, setCardModalOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<CreditCard | null>(null);
  const [cardName, setCardName] = useState('');
  const [last4, setLast4] = useState('');
  const [network, setNetwork] = useState('Visa');
  const [creditLimit, setCreditLimit] = useState('');
  const [openingOutstanding, setOpeningOutstanding] = useState('0');
  const [billingDay, setBillingDay] = useState('15');
  const [dueDay, setDueDay] = useState('5');
  const [softCap, setSoftCap] = useState('');
  const [cardNotes, setCardNotes] = useState('');

  // Pay Bill Modal
  const [payCard, setPayCard] = useState<CreditCard | null>(null);
  const [payBankId, setPayBankId] = useState<number>(bankAccounts[0]?.id ?? 0);
  const [payAmount, setPayAmount] = useState('');
  const [payDate, setPayDate] = useState(todayISO());
  const [payNotes, setPayNotes] = useState('');
  const [reversingPayId, setReversingPayId] = useState<number | null>(null);
  const [showAllPayments, setShowAllPayments] = useState(false);
  const [ledgerCard, setLedgerCard] = useState<CreditCard | null>(null);

  useBackHandler(capModalOpen, () => setCapModalOpen(false));
  useBackHandler(cardModalOpen, () => setCardModalOpen(false));
  useBackHandler(Boolean(payCard), () => setPayCard(null));
  useBackHandler(Boolean(ledgerCard), () => setLedgerCard(null));

  const activeMonthLabel = useMemo(() => formatMonthLabel(currentMonthISO()), []);
  const cashCoversDebt = totalBankBalance >= summary.totalOutstanding;

  const openAddCard = () => {
    setEditingCard(null);
    setCardName('');
    setLast4('');
    setNetwork('Visa');
    setCreditLimit('');
    setOpeningOutstanding('0');
    setBillingDay('15');
    setDueDay('5');
    setSoftCap('');
    setCardNotes('');
    setError(null);
    setCardModalOpen(true);
  };

  const openEditCard = (card: CreditCard) => {
    setEditingCard(card);
    setCardName(card.card_name);
    setLast4(card.last4 || '');
    setNetwork(card.network || 'Visa');
    setCreditLimit(String(card.credit_limit));
    setOpeningOutstanding(String(card.opening_outstanding || 0));
    setBillingDay(String(card.billing_day || 15));
    setDueDay(String(card.due_day || 5));
    setSoftCap(card.monthly_soft_cap > 0 ? String(card.monthly_soft_cap) : '');
    setCardNotes(card.notes || '');
    setError(null);
    setCardModalOpen(true);
  };

  const openPayBill = (card: CreditCard) => {
    setPayCard(card);
    setPayBankId(bankAccounts[0]?.id ?? 0);
    const defaultAmt = card.statement_due > 0 ? card.statement_due : card.current_outstanding;
    setPayAmount(defaultAmt > 0 ? String(defaultAmt) : '');
    setPayDate(todayISO());
    setPayNotes('');
    setError(null);
  };

  const handleSaveCap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    const val = Number(capInput || 0);
    if (!Number.isFinite(val) || val < 0) {
      setError('Monthly credit card budget must be zero or positive.');
      return;
    }

    try {
      setSubmitting(true);
      await apiFetch('/api/credit-cards/overall-budget', {
        method: 'PUT',
        body: JSON.stringify({ monthly_budget: roundMoney(val) }),
      });
      setCapModalOpen(false);
      setSuccess(
        val > 0
          ? `Overall credit card monthly cap set to ${formatINR(val)}.`
          : 'Overall credit card monthly cap cleared.'
      );
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update overall credit card cap.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    const payload = {
      card_name: cardName.trim(),
      last4: last4.replace(/\D/g, '').slice(-4),
      network,
      credit_limit: Number(creditLimit),
      opening_outstanding: Number(openingOutstanding || 0),
      billing_day: Number(billingDay),
      due_day: Number(dueDay),
      monthly_soft_cap: softCap ? Number(softCap) : 0,
      notes: cardNotes.trim(),
    };

    try {
      setSubmitting(true);
      if (editingCard) {
        await apiFetch(`/api/credit-cards/${editingCard.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setSuccess(`Updated ${payload.card_name}.`);
      } else {
        await apiFetch('/api/credit-cards', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSuccess(`Added ${payload.card_name} credit card.`);
      }
      setCardModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save credit card.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteCard = async (card: CreditCard) => {
    if (!window.confirm(`Delete credit card "${card.card_name}"?`)) return;
    setError(null);
    setSuccess(null);
    try {
      setSubmitting(true);
      await apiFetch(`/api/credit-cards/${card.id}`, { method: 'DELETE' });
      setSuccess(`Deleted ${card.card_name}.`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete credit card.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payCard) return;
    setError(null);
    setSuccess(null);

    const amount = roundMoney(Number(payAmount));
    if (!Number.isFinite(amount) || amount <= 0) {
      setError('Please enter a valid payment amount.');
      return;
    }
    if (!payBankId) {
      setError('Please select a bank account.');
      return;
    }
    if (amount > payCard.current_outstanding) {
      setError(
        `Payment exceeds card outstanding balance (${formatINR(payCard.current_outstanding)}).`
      );
      return;
    }

    const selectedBank = bankAccounts.find((b) => b.id === payBankId);
    if (selectedBank && selectedBank.current_balance < amount) {
      setError(
        `Insufficient bank balance in ${selectedBank.bank_name}. Available: ${formatINR(selectedBank.current_balance)}.`
      );
      return;
    }

    const payload = {
      from_bank_id: payBankId,
      amount,
      payment_date: payDate,
      notes: payNotes.trim(),
    };

    const queueOfflinePayment = async () => {
      await enqueueSyncItem({
        endpoint: `/api/credit-cards/${payCard.id}/pay`,
        method: 'POST',
        body: payload,
        label: `Card Bill: ${payCard.card_name} (${formatINR(amount)})`,
      });
      await applyOptimisticOfflineUpdate({
        kind: 'cc_payment',
        card_id: payCard.id,
        from_bank_id: payBankId,
        amount,
        payment_date: payDate,
        month: payDate.slice(0, 7),
        notes: payNotes.trim(),
      });
      setPayCard(null);
      setSuccess(`Saved offline! Payment of ${formatINR(amount)} will sync when back online.`);
      await onRefresh();
      await syncManager.updatePendingCount();
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      try {
        setSubmitting(true);
        await queueOfflinePayment();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to queue offline payment.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    try {
      setSubmitting(true);
      await apiFetch(`/api/credit-cards/${payCard.id}/pay`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setPayCard(null);
      setSuccess(`Paid ${formatINR(amount)} towards ${payCard.card_name}.`);
      hapticSuccess();
      await onRefresh();
    } catch (err) {
      if (isNetworkError(err)) {
        try {
          await queueOfflinePayment();
          return;
        } catch (offErr) {
          setError(offErr instanceof Error ? offErr.message : 'Failed offline queue.');
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Failed to pay credit card bill.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleReversePayment = async (payment: CreditCardPayment) => {
    if (
      !window.confirm(
        `Reverse payment of ${formatINR(payment.amount)} for ${payment.card_name}? This restores the bank balance and card outstanding.`
      )
    ) {
      return;
    }
    setError(null);
    setSuccess(null);
    try {
      setReversingPayId(payment.id);
      await apiFetch(`/api/credit-cards/payments/${payment.id}/reverse`, {
        method: 'POST',
      });
      setSuccess(`Reversed payment ${payment.tx_code} (${formatINR(payment.amount)}).`);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse bill payment.');
    } finally {
      setReversingPayId(null);
    }
  };

  const overallCapPctClamped = Math.min(100, Math.max(0, summary.overallBudgetPct));
  const isOverallOver =
    summary.overallMonthlyBudget > 0 && summary.overallMonthSpent > summary.overallMonthlyBudget;

  return (
    <div className="space-y-4">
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

      {/* Hero Summary Card OR Focused Onboarding Empty State */}
      {creditCards.length === 0 ? (
        <div className="p-6 sm:p-8 text-center bg-gradient-to-br from-[#fcfbf8] via-[#f5f2ea] to-[#ebe6dc] dark:from-[#111827] dark:via-[#111827] dark:to-indigo-950/30 border border-[#d9d2c5] dark:border-white/[0.08] rounded-3xl space-y-4 shadow-sm shadow-stone-300/30 dark:shadow-none">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-indigo-100/80 dark:bg-indigo-500/15 border border-indigo-200/60 dark:border-indigo-400/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
            <CreditCardIcon className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h4 className="text-base font-bold text-slate-900 dark:text-white">
              Track Your Credit Cards
            </h4>
            <p className="text-xs text-slate-600 dark:text-slate-300 max-w-sm mx-auto leading-relaxed">
              Monitor card limits, statement cycles, due dates, and pay bills accurately without double-counting expenses.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={openAddCard}
              className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs active:scale-95 transition-all"
            >
              <Plus className="w-4 h-4" />
              <span>Add Credit Card</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setCapInput(
                  summary.overallMonthlyBudget > 0 ? String(summary.overallMonthlyBudget) : ''
                );
                setCapModalOpen(true);
              }}
              className="w-full sm:w-auto min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 rounded-xl transition-colors"
            >
              <Target className="w-3.5 h-3.5" />
              <span>
                {summary.overallMonthlyBudget > 0
                  ? `Monthly CC Cap: ${formatINR(summary.overallMonthlyBudget)}`
                  : 'Set Monthly CC Cap'}
              </span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="bg-gradient-to-br from-[#fcfbf8] via-[#f5f2ea] to-[#ebe6dc] dark:from-[#111827] dark:via-[#111827] dark:to-indigo-950/30 border border-[#d9d2c5] dark:border-white/[0.08] rounded-3xl p-4 sm:p-5 shadow-sm shadow-stone-300/30 dark:shadow-none space-y-3.5">
            {/* Top Zone: Total Debt + Available + Add Card */}
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Total Card Outstanding
                </div>
                <div className="mt-1 text-3xl sm:text-4xl font-black text-slate-900 dark:text-white font-mono-num tracking-tight tabular-nums">
                  {formatINR(summary.totalOutstanding)}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-600 dark:text-slate-300 font-mono-num">
                  <span>
                    Avail <strong className="text-slate-900 dark:text-white">{formatINR(summary.totalAvailable)}</strong>
                  </span>
                  <span className="text-slate-300 dark:text-slate-600">•</span>
                  <span>{creditCards.length} {creditCards.length === 1 ? 'card' : 'cards'}</span>
                  {summary.totalStatementDue > 0 && (
                    <>
                      <span className="text-slate-300 dark:text-slate-600">•</span>
                      <span className="text-rose-600 dark:text-rose-400 font-bold">
                        {formatINR(summary.totalStatementDue)} billed due
                      </span>
                    </>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={openAddCard}
                className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs active:scale-95 transition-all shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Card</span>
              </button>
            </div>

            {/* Bottom Zone: Borderless Monthly CC Cap Strip */}
            <div className="pt-3.5 border-t border-slate-200/70 dark:border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0">
                  <Target className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                  <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                    Monthly CC Cap • {activeMonthLabel}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCapInput(
                      summary.overallMonthlyBudget > 0 ? String(summary.overallMonthlyBudget) : ''
                    );
                    setCapModalOpen(true);
                  }}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-indigo-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-500/15 hover:bg-indigo-100 dark:hover:bg-indigo-500/25 shrink-0 transition-colors"
                >
                  {summary.overallMonthlyBudget > 0 ? 'Edit Cap' : 'Set Cap'}
                </button>
              </div>

              {summary.overallMonthlyBudget > 0 ? (
                <>
                  <div className="w-full h-2 bg-slate-200/80 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        isOverallOver
                          ? 'bg-rose-500'
                          : summary.overallBudgetPct >= 80
                          ? 'bg-amber-500'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${overallCapPctClamped}%` }}
                    />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-num">
                    <span className="text-slate-600 dark:text-slate-300">
                      {formatINR(summary.overallMonthSpent)} / {formatINR(summary.overallMonthlyBudget)} ({summary.overallBudgetPct}%)
                    </span>
                    <div className="flex items-center gap-2.5">
                      <span
                        className={
                          isOverallOver
                            ? 'text-rose-600 dark:text-rose-400 font-bold'
                            : summary.overallBudgetPct >= 80
                            ? 'text-amber-600 dark:text-amber-400 font-semibold'
                            : 'text-emerald-600 dark:text-emerald-400 font-semibold'
                        }
                      >
                        {isOverallOver
                          ? `Over ${formatINR(Math.abs(summary.overallBudgetRemaining))}`
                          : `${formatINR(summary.overallBudgetRemaining)} left`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 font-sans font-semibold ${
                          cashCoversDebt
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {cashCoversDebt ? (
                          <>
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Covered</span>
                          </>
                        ) : (
                          <>
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Exceeds cash</span>
                          </>
                        )}
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono-num">
                  {formatINR(summary.overallMonthSpent)} spent on cards this month • No monthly cap set
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {creditCards.map((c) => {
              const hasBillDue = c.statement_due > 0;
              const dueBadgeText = !hasBillDue
                ? 'Bill clear'
                : c.days_until_due < 0
                ? `Overdue ${Math.abs(c.days_until_due)}d`
                : c.days_until_due === 0
                ? 'Due today'
                : `Due in ${c.days_until_due}d`;
              const dueBadgeClass = !hasBillDue
                ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                : c.days_until_due <= 3
                ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300'
                : 'bg-amber-100 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300';
              const utilLabel =
                c.current_outstanding > 0 && c.utilization_pct === 0
                  ? '<1% used'
                  : `${c.utilization_pct}% used`;
              const utilWidth =
                c.current_outstanding > 0
                  ? `${Math.max(2, Math.min(100, c.utilization_pct))}%`
                  : '0%';

              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => setLedgerCard(c)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setLedgerCard(c);
                    }
                  }}
                  className="p-4 sm:p-5 rounded-2xl bg-[#fcfbf8] dark:bg-[#111827] border border-[#d9d2c5] dark:border-white/[0.08] shadow-xs flex flex-col justify-between space-y-4 hover:border-indigo-400/80 dark:hover:border-indigo-500/40 hover:bg-[#f3efe6] dark:hover:bg-[#161f33] active:scale-[0.99] transition-all cursor-pointer text-left"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-slate-800 to-indigo-900 dark:from-indigo-600/30 dark:to-slate-800 text-white flex items-center justify-center shrink-0 border border-white/10">
                          <CreditCardIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                              {c.card_name}
                            </span>
                            {c.last4 && (
                              <span className="text-[11px] font-mono-num text-slate-500 dark:text-slate-300">
                                ••{c.last4}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            <span className="text-[10px] font-semibold uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                              {c.network}
                            </span>
                            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${dueBadgeClass}`}>
                              {dueBadgeText}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openEditCard(c);
                          }}
                          className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                          title="Edit Card"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteCard(c);
                          }}
                          className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30"
                          title="Delete Card"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Outstanding + Limit Progress */}
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            Outstanding
                          </div>
                          <div className="text-xl font-extrabold text-slate-900 dark:text-white font-mono-num tabular-nums">
                            {formatINR(c.current_outstanding)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                            Available
                          </div>
                          <div className="text-sm font-bold text-emerald-600 dark:text-emerald-400 font-mono-num tabular-nums">
                            {formatINR(c.available_credit)}
                          </div>
                        </div>
                      </div>

                      <div className="mt-2.5 w-full h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full transition-all ${
                            c.utilization_pct >= 70
                              ? 'bg-rose-500'
                              : c.utilization_pct >= 30
                              ? 'bg-amber-500'
                              : 'bg-indigo-500'
                          }`}
                          style={{ width: utilWidth }}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-mono-num">
                        <span>{utilLabel}</span>
                        <span>Limit: {formatINR(c.credit_limit)}</span>
                      </div>
                    </div>

                    {/* 3-stat grid: Statement Due, Unbilled, Cycle Dates */}
                    <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 dark:border-white/[0.06] text-xs">
                      <div className="bg-slate-50 dark:bg-slate-900/60 rounded-xl p-2.5">
                        <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Statement Due
                        </div>
                        <div
                          className={`text-[13px] font-bold font-mono-num mt-0.5 ${
                            hasBillDue ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-200'
                          }`}
                        >
                          {formatINR(c.statement_due)}
                        </div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-900/60 rounded-xl p-2.5">
                        <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          Unbilled
                        </div>
                        <div className="text-[13px] font-bold font-mono-num text-slate-800 dark:text-slate-200 mt-0.5">
                          {formatINR(c.unbilled_amount)}
                        </div>
                      </div>
                      <div className="bg-slate-50 dark:bg-slate-900/60 rounded-xl p-2.5">
                        <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                          This Month
                        </div>
                        <div className="text-[13px] font-bold font-mono-num text-indigo-600 dark:text-indigo-400 mt-0.5">
                          {formatINR(c.month_spent)}
                        </div>
                        {c.monthly_soft_cap > 0 && (
                          <div className="text-[10px] font-mono-num text-slate-500 dark:text-slate-400">
                            Cap {formatINR(c.monthly_soft_cap)}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Card Footer: Billing & Due Dates + Pay Bill CTA */}
                  <div className="pt-2.5 border-t border-slate-100 dark:border-white/[0.06] flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                      <Calendar className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                      <span>
                        Bill: {c.billing_day}th • Due: {formatDateShort(c.due_date)}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 ml-auto">
                      <span className="text-xs font-semibold text-slate-700 dark:text-slate-300 inline-flex items-center gap-0.5">
                        <span>Statement</span>
                        <ArrowUpRight className="w-3.5 h-3.5" />
                      </span>
                      {c.current_outstanding > 0 ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openPayBill(c);
                          }}
                          className="min-h-[38px] px-4 py-1.5 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-all active:scale-95"
                        >
                          Pay Bill
                        </button>
                      ) : (
                        <span className="px-3 py-1.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/15 rounded-xl">
                          All Paid
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Separated Bill Payment History Section */}
      {payments.length > 0 && (() => {
        const displayedPayments = showAllPayments ? payments.slice(0, 20) : payments.slice(0, 4);
        return (
        <section className="pt-3 border-t border-slate-200/70 dark:border-white/[0.06] space-y-2.5">
          <div className="flex items-center justify-between px-1">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-slate-500 dark:text-slate-400" />
              <h4 className="text-[13px] font-bold text-slate-900 dark:text-white tracking-tight">
                Bill Payment History
              </h4>
            </div>
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num">
                {payments.length} total
              </span>
              {payments.length > 4 && (
                <button
                  type="button"
                  onClick={() => setShowAllPayments((prev) => !prev)}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  {showAllPayments ? 'Show less' : 'View all'}
                </button>
              )}
            </div>
          </div>

          <div className="bg-[#f6f3ec] dark:bg-[#0d1322] border border-[#d9d2c5] dark:border-white/[0.06] rounded-2xl px-4 divide-y divide-stone-200/80 dark:divide-white/[0.05]">
            {displayedPayments.map((p) => (
              <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                    <span className="px-1.5 py-0.5 rounded bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 text-[9px] font-bold uppercase shrink-0">
                      Bill Pay
                    </span>
                    <span className="truncate">
                      {p.from_bank_name} → {p.card_name}
                      {p.last4 ? ` ••${p.last4}` : ''}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                    {formatDateShort(p.payment_date)} • {p.tx_code}
                    {p.notes ? ` • ${p.notes}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-bold font-mono-num text-emerald-600 dark:text-emerald-400">
                    {formatINR(p.amount)}
                  </span>
                  <button
                    type="button"
                    disabled={reversingPayId === p.id}
                    onClick={() => void handleReversePayment(p)}
                    className="p-2 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/30"
                    title="Reverse Payment"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
        );
      })()}

      {/* Modal: Overall CC Monthly Cap */}
      {capModalOpen && (
        <BottomSheetModal
          onClose={() => setCapModalOpen(false)}
          maxWidthClass="sm:max-w-sm"
          panelClassName="p-5 pt-1 sm:pt-5"
          ariaLabel="Overall Credit Card Monthly Cap"
        >
          <form onSubmit={handleSaveCap} className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Overall Credit Card Monthly Cap
                </h4>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Keep total card spending comfortable to repay next month
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCapModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Monthly Spend Limit Across All Cards (₹)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                placeholder="e.g. 25000 (0 to remove)"
                value={capInput}
                onChange={(e) => setCapInput(e.target.value)}
                autoFocus
                className="w-full px-3.5 py-2.5 text-sm font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCapModalOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl inline-flex items-center gap-1.5"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Cap</span>
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}

      {/* Modal: Add / Edit Credit Card */}
      {cardModalOpen && (
        <BottomSheetModal
          onClose={() => setCardModalOpen(false)}
          maxWidthClass="sm:max-w-md"
          maxHeightClass="max-h-[90dvh]"
          panelClassName="p-5 pt-1 sm:pt-5"
          ariaLabel={editingCard ? 'Edit Credit Card' : 'Add Credit Card'}
        >
          <form onSubmit={handleSaveCard} className="space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                {editingCard ? 'Edit Credit Card' : 'Add Credit Card'}
              </h4>
              <button
                type="button"
                onClick={() => setCardModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Card Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. HDFC Millennia"
                  value={cardName}
                  onChange={(e) => setCardName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Last 4 Digits
                </label>
                <input
                  type="text"
                  maxLength={4}
                  inputMode="numeric"
                  placeholder="4821"
                  value={last4}
                  onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Credit Limit (₹) *
                </label>
                <input
                  type="number"
                  required
                  min="1"
                  step="any"
                  placeholder="150000"
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Current Due / Opening (₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={openingOutstanding}
                  onChange={(e) => setOpeningOutstanding(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Network
                </label>
                <AppSelect
                  title="Card Network"
                  value={network}
                  onChange={(val) => setNetwork(val)}
                  options={NETWORKS.map((n) => ({ value: n, label: n }))}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Bill Cycle Day
                </label>
                <input
                  type="number"
                  min="1"
                  max="31"
                  required
                  value={billingDay}
                  onChange={(e) => setBillingDay(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Due Day
                </label>
                <input
                  type="number"
                  min="1"
                  max="31"
                  required
                  value={dueDay}
                  onChange={(e) => setDueDay(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Card Monthly Cap (Optional ₹)
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="Optional soft cap"
                  value={softCap}
                  onChange={(e) => setSoftCap(e.target.value)}
                  className="w-full px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  placeholder="Rewards / UPI RuPay"
                  value={cardNotes}
                  onChange={(e) => setCardNotes(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCardModalOpen(false)}
                className="px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl inline-flex items-center gap-1.5"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{editingCard ? 'Update Card' : 'Save Card'}</span>
              </button>
            </div>
          </form>
        </BottomSheetModal>
      )}

      {/* Modal: Pay Credit Card Bill */}
      {payCard && (() => {
        const selectedPayBank = bankAccounts.find((b) => b.id === payBankId) ?? null;
        const enteredAmt = Math.max(0, roundMoney(Number(payAmount) || 0));
        const bankAfterPay = selectedPayBank
          ? roundMoney(selectedPayBank.current_balance - enteredAmt)
          : 0;
        const cardAfterPay = Math.max(0, roundMoney(payCard.current_outstanding - enteredAmt));

        return (
        <BottomSheetModal
          onClose={() => setPayCard(null)}
          maxWidthClass="sm:max-w-md"
          panelClassName="p-5 pt-1 sm:pt-5"
          ariaLabel="Pay Card Bill"
        >
          <form onSubmit={handlePaySubmit} className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-base font-bold text-slate-900 dark:text-white">
                  Pay Card Bill
                </h4>
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {payCard.card_name}
                  {payCard.last4 ? ` ••${payCard.last4}` : ''} • Outstanding:{' '}
                  <strong className="font-mono-num text-slate-900 dark:text-white">
                    {formatINR(payCard.current_outstanding)}
                  </strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayCard(null)}
                className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-white rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Quick Fill Chips */}
            <div className="flex flex-wrap gap-2">
              {payCard.statement_due > 0 && (
                <button
                  type="button"
                  onClick={() => setPayAmount(String(payCard.statement_due))}
                  className="min-h-[36px] px-3 py-1.5 rounded-xl text-[11px] font-bold bg-indigo-50 dark:bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border border-indigo-200/80 dark:border-indigo-400/20 active:scale-95 transition-transform"
                >
                  Statement Due: {formatINR(payCard.statement_due)}
                </button>
              )}
              <button
                type="button"
                onClick={() => setPayAmount(String(payCard.current_outstanding))}
                className="min-h-[36px] px-3 py-1.5 rounded-xl text-[11px] font-bold bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700 active:scale-95 transition-transform"
              >
                Full Outstanding: {formatINR(payCard.current_outstanding)}
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Pay From Bank Account
                </label>
                <AppSelect
                  title="Pay From Bank Account"
                  value={String(payBankId)}
                  onChange={(val) => setPayBankId(Number(val))}
                  options={bankAccounts.map((b) => ({
                    value: String(b.id),
                    label: b.bank_name,
                    hint: `${formatINR(b.current_balance)} avail`,
                  }))}
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Amount (₹)
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    max={payCard.current_outstanding}
                    step="any"
                    value={payAmount}
                    onChange={(e) => setPayAmount(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    required
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full min-h-[44px] px-3 py-2 text-xs font-mono-num bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Notes (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g. Paid via CRED / HDFC NetBanking"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white"
                />
              </div>
            </div>

            {/* Live Impact Preview */}
            {selectedPayBank && enteredAmt > 0 && (
              <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between text-[11px] font-mono-num">
                <span className="text-slate-600 dark:text-slate-300 font-sans font-semibold">
                  After pay:
                </span>
                <span className="text-slate-800 dark:text-slate-200">
                  {selectedPayBank.bank_name}:{' '}
                  <strong className={bankAfterPay < 0 ? 'text-rose-500' : 'text-emerald-600 dark:text-emerald-400'}>
                    {formatINR(bankAfterPay)}
                  </strong>{' '}
                  • {payCard.card_name}: <strong>{formatINR(cardAfterPay)}</strong>
                </span>
              </div>
            )}

            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Reduces bank balance & card debt — won&apos;t double-count as expense.
            </p>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayCard(null)}
                className="min-h-[44px] px-4 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="min-h-[44px] px-5 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl inline-flex items-center gap-1.5 active:scale-95 transition-transform"
              >
                {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Confirm Payment</span>
              </button>
            </div>
          </form>
        </BottomSheetModal>
        );
      })()}
      {/* Individual Credit Card Statement Sheet */}
      {ledgerCard && (
        <CardTransactionsSheet
          key={ledgerCard.id}
          userId={userId}
          card={ledgerCard}
          onClose={() => setLedgerCard(null)}
          onViewInActivity={onViewCardActivity}
        />
      )}
    </div>
  );
};
