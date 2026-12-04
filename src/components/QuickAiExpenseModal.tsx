import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  X,
  Loader2,
  Trash2,
  AlertCircle,
  CheckCircle2,
  Key,
  Calendar,
  Building2,
  Tag,
  ArrowRight,
  RefreshCw,
} from 'lucide-react';
import { AppSelect, type AppSelectGroup } from './AppSelect';
import type {
  BankAccount,
  CategorySummary,
  CreditCard,
  AiParsedExpenseItem,
  BatchExpensePayloadItem,
} from '../types';
import { apiFetch, formatINR, roundMoney, todayISO } from '../lib/format';
import { BottomSheetModal } from './BottomSheetModal';
import { useBackHandler } from '../lib/backNav';

interface QuickAiExpenseModalProps {
  isOpen: boolean;
  onClose: () => void;
  bankAccounts: BankAccount[];
  creditCards?: CreditCard[];
  categories: CategorySummary[];
  onSuccess: () => Promise<void>;
}

const EXAMPLE_PROMPTS = [
  'train ticket 2500\npetrol 500 last week\nmarriage gift 4000\npg rent 7500\neb 6000 last month',
  'tea 20\nmovie 200\npetrol 500',
  'yesterday dinner with friends 450\nchai 15',
  'last wednesday cab to airport 650 from hdfc',
  'groceries 1200\nelectricity bill 850',
];

export const QuickAiExpenseModal: React.FC<QuickAiExpenseModalProps> = ({
  isOpen,
  onClose,
  bankAccounts,
  creditCards = [],
  categories,
  onSuccess,
}) => {
  const [inputText, setInputText] = useState('');
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('user_gemini_api_key') || '');
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);

  const [parsedItems, setParsedItems] = useState<AiParsedExpenseItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const lastParseRef = useRef<{ sig: string; items: AiParsedExpenseItem[] } | null>(null);

  useEffect(() => {
    if (apiKey) {
      localStorage.setItem('user_gemini_api_key', apiKey.trim());
    }
  }, [apiKey]);

  useBackHandler(isOpen, onClose);

  if (!isOpen) return null;

  const handleParse = async () => {
    const trimmed = inputText.trim();
    if (!trimmed) return;
    const todayStr = todayISO();
    const sig = `${trimmed}|${todayStr}`;
    if (lastParseRef.current && lastParseRef.current.sig === sig && lastParseRef.current.items.length > 0) {
      setParseError(null);
      setSaveSuccess(null);
      setParsedItems(lastParseRef.current.items);
      return;
    }

    setParsing(true);
    setParseError(null);
    setSaveSuccess(null);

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
            includeBalances: true,
            apiKey: apiKey.trim() || undefined,
          }),
        }
      );

      if (res.items && res.items.length > 0) {
        lastParseRef.current = { sig, items: res.items };
        setParsedItems(res.items);
      } else {
        setParseError('No expenses could be detected in the text. Try writing like "tea 20" or "groceries 500".');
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
      setParseError(msg || 'Failed to parse expenses. Please try again.');
    } finally {
      setParsing(false);
    }
  };

  const handleItemChange = (
    index: number,
    field: keyof AiParsedExpenseItem,
    value: string | number
  ) => {
    setParsedItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index], [field]: value };

      // Update derived fields if category or bank changes
      if (field === 'category_id') {
        const cat = categories.find((c) => c.id === Number(value));
        if (cat) {
          item.category_name = cat.name;
          item.category_remaining = cat.remaining_balance;
          item.is_over_budget = cat.remaining_balance < item.amount;
        }
      }
      if (field === 'bank_account_id') {
        const bank = bankAccounts.find((b) => b.id === Number(value));
        if (bank) {
          item.bank_name = bank.bank_name;
          item.bank_balance = bank.current_balance;
          item.is_over_bank = bank.current_balance < item.amount;
        }
      }
      if (field === 'amount') {
        const amt = roundMoney(Number(value) || 0);
        item.amount = amt;
        item.is_over_budget = (item.category_remaining ?? 0) < amt;
        if (item.credit_card_id) {
          item.is_over_bank = (item.card_available ?? 0) < amt;
        } else {
          item.is_over_bank = item.bank_balance < amt;
        }
      }

      updated[index] = item;
      return updated;
    });
  };

  const handlePaymentSelectChange = (index: number, rawKey: string) => {
    setParsedItems((prev) => {
      const updated = [...prev];
      const item = { ...updated[index] };
      const isCard = rawKey.startsWith('card:');
      const parsedId = Number(rawKey.split(':')[1] || 0);
      if (isCard) {
        const card = creditCards.find((c) => c.id === parsedId);
        if (card) {
          item.payment_method = 'CREDIT_CARD';
          item.credit_card_id = card.id;
          item.card_name = card.card_name;
          item.card_available = card.available_credit;
          item.is_over_bank = card.credit_limit > 0 && card.available_credit < item.amount;
        }
      } else {
        const bank = bankAccounts.find((b) => b.id === parsedId);
        if (bank) {
          item.payment_method = 'BANK';
          item.credit_card_id = null;
          item.card_name = undefined;
          item.bank_account_id = bank.id;
          item.bank_name = bank.bank_name;
          item.bank_balance = bank.current_balance;
          item.is_over_bank = bank.current_balance < item.amount;
        }
      }
      updated[index] = item;
      return updated;
    });
  };

  const handleRemoveItem = (index: number) => {
    setParsedItems((prev) => prev.filter((_, i) => i !== index));
  };

  const totalParsedAmount = parsedItems.reduce((acc, it) => acc + (it.amount || 0), 0);

  const handleSaveAll = async () => {
    if (parsedItems.length === 0) return;

    setSaving(true);
    setParseError(null);

    try {
      const payload: BatchExpensePayloadItem[] = parsedItems.map((it) => ({
        expense_date: it.expense_date,
        month: it.month || it.expense_date.slice(0, 7),
        category_id: it.category_id,
        subcategory: it.subcategory,
        amount: it.amount,
        payment_method: it.credit_card_id ? 'CREDIT_CARD' : 'BANK',
        bank_account_id: it.bank_account_id,
        credit_card_id: it.credit_card_id ?? null,
        description: it.description,
        notes: 'Added via AI Quick Entry',
      }));

      await apiFetch('/api/expenses/batch', {
        method: 'POST',
        body: JSON.stringify({ items: payload }),
      });

      setSaveSuccess(`Successfully recorded ${parsedItems.length} expenses totaling ${formatINR(totalParsedAmount)}!`);
      lastParseRef.current = null;
      void onSuccess();

      setTimeout(() => {
        setParsedItems([]);
        setInputText('');
        setSaveSuccess(null);
        onClose();
      }, 450);
    } catch (err: any) {
      setParseError(err?.message || 'Failed to save batch expenses.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheetModal
      onClose={onClose}
      maxWidthClass="sm:max-w-3xl"
      maxHeightClass="max-h-[90dvh]"
      scrollableBody={false}
      ariaLabel="AI Quick Expense Entry"
    >
        {/* Header */}
        <div className="px-6 py-5 bg-gradient-to-r from-blue-600 to-indigo-600 text-white flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-white/20 rounded-xl backdrop-blur-xs">
              <Sparkles className="w-5 h-5 text-amber-300" />
            </div>
            <div>
              <h2 className="text-lg font-bold leading-tight flex items-center gap-2">
                AI Quick Expense Entry
                <span className="text-xs px-2 py-0.5 font-medium rounded-full bg-amber-400 text-amber-950">
                  Smart AI
                </span>
              </h2>
              <p className="text-xs text-blue-100 mt-0.5">
                Type in shorthand or plain text — Gemini parses dates, categories, and amounts automatically.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-white/80 hover:text-white hover:bg-white/10 rounded-lg transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto space-y-5 flex-1">
          {/* Error Banner */}
          {parseError && (
            <div className="flex items-start gap-3 p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-sm">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
              <div className="flex-1">{parseError}</div>
              <button
                type="button"
                onClick={() => setParseError(null)}
                className="text-rose-500 hover:text-rose-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Success Banner */}
          {saveSuccess && (
            <div className="flex items-center gap-3 p-4 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-sm font-medium">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>{saveSuccess}</div>
            </div>
          )}

          {/* Step 1: Input text if no items parsed yet */}
          {parsedItems.length === 0 ? (
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-slate-800 mb-1.5">
                  Type or Paste Expenses
                </label>
                <textarea
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder={`tea 20\nmovie 200\npetrol 500\nyesterday dinner 450\nlast wednesday cab 300 from sbi`}
                  rows={6}
                  className="w-full px-4 py-3 text-sm bg-slate-50 border border-slate-300 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent font-mono placeholder:font-sans transition"
                />
              </div>

              {/* Example Prompts */}
              <div>
                <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block mb-1.5">
                  Click an example to test:
                </span>
                <div className="flex flex-wrap gap-2">
                  {EXAMPLE_PROMPTS.map((ex, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setInputText(ex)}
                      className="text-xs bg-slate-100 hover:bg-slate-200 text-slate-700 py-1 px-2.5 rounded-lg border border-slate-200 text-left transition"
                    >
                      {ex.replace(/\n/g, ' • ')}
                    </button>
                  ))}
                </div>
              </div>

              {/* API Key Dropdown / Input toggle */}
              <div className="pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowApiKeyInput((prev) => !prev)}
                  className="text-xs text-slate-500 hover:text-blue-600 inline-flex items-center gap-1.5"
                >
                  <Key className="w-3.5 h-3.5" />
                  <span>
                    {showApiKeyInput ? 'Hide Gemini API Key' : apiKey ? 'Custom Gemini API Key active (click to view/edit)' : 'Configure Gemini API Key'}
                  </span>
                </button>

                {showApiKeyInput && (
                  <div className="mt-2 p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2 text-xs">
                    <p className="text-slate-600">
                      You can set <code className="bg-slate-200 px-1 py-0.5 rounded text-slate-800">GEMINI_API_KEY</code> in your <code className="bg-slate-200 px-1 py-0.5 rounded text-slate-800">.env</code> file, or paste it directly below:
                    </p>
                    <div className="flex gap-2">
                      <input
                        type="password"
                        placeholder="AIzaSy..."
                        value={apiKey}
                        onChange={(e) => setApiKey(e.target.value)}
                        className="flex-1 px-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-blue-600 outline-none"
                      />
                      {apiKey && (
                        <button
                          type="button"
                          onClick={() => {
                            setApiKey('');
                            localStorage.removeItem('user_gemini_api_key');
                          }}
                          className="px-2 py-1 text-rose-600 hover:bg-rose-50 rounded-lg border border-rose-200"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Step 2: Review & Edit Parsed Items Table */
            <div className="space-y-4">
              <div className="flex items-center justify-between pb-2 border-b border-slate-200">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Review Detected Expenses ({parsedItems.length})
                  </h3>
                  <p className="text-xs text-slate-500">
                    Verify categories and bank accounts before recording.
                  </p>
                </div>
                <div className="text-right">
                  <span className="text-xs text-slate-500 block">Total Amount</span>
                  <span className="text-base font-bold text-blue-600 font-mono-num">
                    {formatINR(totalParsedAmount)}
                  </span>
                </div>
              </div>

              {/* Items List */}
              <div className="space-y-3 max-h-[50vh] overflow-y-auto pr-1">
                {parsedItems.map((item, idx) => (
                  <div
                    key={item.id}
                    className={`p-3.5 rounded-xl border transition ${
                      item.is_over_bank
                        ? 'border-red-300 bg-red-50/50'
                        : item.is_over_budget
                        ? 'border-amber-300 bg-amber-50/30'
                        : 'border-slate-200 bg-slate-50/70 hover:bg-white hover:shadow-xs'
                    }`}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-center">
                      {/* Description & Amount */}
                      <div className="sm:col-span-5">
                        <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                          Description
                        </label>
                        <input
                          type="text"
                          value={item.description}
                          onChange={(e) => handleItemChange(idx, 'description', e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none"
                        />
                      </div>

                      <div className="sm:col-span-2">
                        <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                          Amount (₹)
                        </label>
                        <input
                          type="number"
                          min="0"
                          step="any"
                          value={item.amount || ''}
                          onChange={(e) => handleItemChange(idx, 'amount', e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-bold text-blue-600 font-mono-num bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none"
                        />
                      </div>

                      {/* Date */}
                      <div className="sm:col-span-4">
                        <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                          Date
                        </label>
                        <input
                          type="date"
                          value={item.expense_date}
                          onChange={(e) => handleItemChange(idx, 'expense_date', e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-600 outline-none"
                        />
                      </div>

                      {/* Delete Action */}
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => handleRemoveItem(idx)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition"
                          title="Remove this expense"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Category & Bank Selector Row */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-2.5 pt-2 border-t border-slate-200/60">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                            <Tag className="w-3 h-3 text-slate-400" />
                            Category
                          </label>
                          <span
                            className={`text-[10px] font-medium ${
                              item.is_over_budget ? 'text-amber-700' : 'text-slate-500'
                            }`}
                          >
                            Rem: {formatINR(item.category_remaining ?? 0)}
                          </span>
                        </div>
                        <AppSelect
                          title="Select Category"
                          value={String(item.category_id)}
                          onChange={(val) => handleItemChange(idx, 'category_id', Number(val))}
                          options={categories.map((c) => ({
                            value: String(c.id),
                            label: c.name,
                            hint: `${formatINR(c.remaining_balance)} left`,
                          }))}
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[10px] font-semibold text-slate-500 uppercase tracking-wider flex items-center gap-1">
                            <Building2 className="w-3 h-3 text-slate-400" />
                            Paid Via
                          </label>
                          <span
                            className={`text-[10px] font-medium ${
                              item.is_over_bank ? 'text-amber-700' : 'text-slate-500'
                            }`}
                          >
                            {item.credit_card_id
                              ? `Avail: ${formatINR(item.card_available ?? 0)}`
                              : `Bal: ${formatINR(item.bank_balance)}`}
                          </span>
                        </div>
                        <AppSelect
                          title="Paid Via"
                          value={
                            item.credit_card_id
                              ? `card:${item.credit_card_id}`
                              : `bank:${item.bank_account_id}`
                          }
                          onChange={(val) => handlePaymentSelectChange(idx, val)}
                          groups={
                            [
                              {
                                label: 'Bank & Cash',
                                options: bankAccounts.map((b) => ({
                                  value: `bank:${b.id}`,
                                  label: `${b.bank_name}${b.nickname ? ` (${b.nickname})` : ''}`,
                                  hint: formatINR(b.current_balance),
                                })),
                              },
                              ...(creditCards.length > 0
                                ? [
                                    {
                                      label: 'Credit Cards',
                                      options: creditCards.map((c) => ({
                                        value: `card:${c.id}`,
                                        label: c.card_name,
                                        hint: `Avail ${formatINR(c.available_credit)}`,
                                      })),
                                    },
                                  ]
                                : []),
                            ] satisfies AppSelectGroup[]
                          }
                        />
                      </div>
                    </div>

                    {/* Overbudget warning */}
                    {item.is_over_bank ? (
                      <p className="mt-2 text-[11px] text-red-700 font-medium flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-600" />
                        {item.credit_card_id
                          ? `Exceeds credit limit on ${item.card_name} (${formatINR(item.card_available ?? 0)} available).`
                          : `Insufficient bank balance in ${item.bank_name} (${formatINR(item.bank_balance)} available vs ${formatINR(item.amount)} required).`}
                      </p>
                    ) : item.is_over_budget ? (
                      <p className="mt-2 text-[11px] text-amber-700 font-medium flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
                        Notice: Category will be in deficit ({formatINR((item.category_remaining ?? 0) - item.amount)}).
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3">
          {parsedItems.length === 0 ? (
            <>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleParse}
                disabled={parsing || !inputText.trim()}
                className="px-5 py-2.5 text-sm font-semibold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-xs transition flex items-center gap-2"
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Parsing in ~1-2s with Flash-Lite...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4 text-amber-300" />
                    <span>Parse Expenses</span>
                  </>
                )}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={() => setParsedItems([])}
                className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 rounded-xl transition flex items-center gap-1.5"
              >
                <RefreshCw className="w-4 h-4" />
                <span>Re-type Text</span>
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-200 rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleSaveAll}
                  disabled={saving || parsedItems.length === 0}
                  className="px-5 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed rounded-xl shadow-xs transition flex items-center gap-2"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Saving Expenses...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        Save All {parsedItems.length} Expenses ({formatINR(totalParsedAmount)})
                      </span>
                    </>
                  )}
                </button>
              </div>
            </>
          )}
        </div>
    </BottomSheetModal>
  );
};
