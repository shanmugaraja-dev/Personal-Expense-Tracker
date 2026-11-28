import React, { useState, useEffect, useRef } from 'react';
import {
  Sparkles,
  Mic,
  MicOff,
  Send,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Trash2,
  ArrowRight,
  Building2,
  Tag,
  ArrowUpRight,
  ArrowDownRight,
  ExternalLink,
  Calendar,
} from 'lucide-react';
import { apiFetch, formatINR, todayISO, formatDateShort, roundMoney } from '../lib/format';
import { enqueueSyncItem } from '../lib/offlineDb';
import { syncManager } from '../lib/syncWorker';
import type { AiParsedExpenseItem } from '../types';

interface WidgetQuickAiViewProps {
  onOpenFullApp: () => void;
  initialText?: string;
  autoParse?: boolean;
}

export const WidgetQuickAiView: React.FC<WidgetQuickAiViewProps> = ({
  onOpenFullApp,
  initialText = '',
  autoParse = false,
}) => {
  const [inputText, setInputText] = useState(initialText);
  const [isListening, setIsListening] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);
  const [parsedItems, setParsedItems] = useState<AiParsedExpenseItem[]>([]);
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('gemini_api_key') || '');
  const [showApiKeyInput, setShowApiKeyInput] = useState(false);

  const recognitionRef = useRef<any>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Setup Web Speech Recognition
  useEffect(() => {
    const SpeechRecognition =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (SpeechRecognition) {
      setSpeechSupported(true);
      const recognition = new SpeechRecognition();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-IN';

      recognition.onresult = (event: any) => {
        let transcript = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        setInputText((prev) => (prev ? `${prev} ${transcript}` : transcript));
      };

      recognition.onerror = () => {
        setIsListening(false);
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
    }
  }, []);

  // Auto-focus input & handle initial shared text
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.focus();
    }
    if (initialText && autoParse) {
      void handleParse(initialText);
    }
  }, [initialText, autoParse]);

  const toggleListening = () => {
    if (!recognitionRef.current) return;
    if (isListening) {
      recognitionRef.current.stop();
      setIsListening(false);
    } else {
      try {
        recognitionRef.current.start();
        setIsListening(true);
        if ('vibrate' in navigator) navigator.vibrate(50);
      } catch {
        setIsListening(false);
      }
    }
  };

  const handleParse = async (textToParse?: string) => {
    const text = (textToParse ?? inputText).trim();
    if (!text) return;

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
            text,
            clientDate: todayISO(),
            clientDay,
            apiKey: apiKey.trim() || undefined,
          }),
        }
      );

      if (res.items && res.items.length > 0) {
        setParsedItems(res.items);
        if ('vibrate' in navigator) navigator.vibrate([40, 60, 40]);
      } else {
        setParseError('No expenses or income detected. Try "coffee 60" or "salary 50000".');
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
      setParseError(msg || 'Failed to parse text. Please try again.');
    } finally {
      setParsing(false);
    }
  };

  const handleRemoveItem = (index: number) => {
    setParsedItems((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSaveAll = async () => {
    if (parsedItems.length === 0) return;

    setSaving(true);
    setParseError(null);

    try {
      const payload = parsedItems.map((it) => ({
        type: it.type || 'expense',
        expense_date: it.expense_date,
        month: it.month || it.expense_date.slice(0, 7),
        category_id: it.category_id,
        subcategory: it.subcategory,
        amount: it.amount,
        bank_account_id: it.bank_account_id,
        description: it.description,
        source: it.source,
        notes: 'Recorded via Mobile AI Widget',
      }));

      const expCount = parsedItems.filter((i) => i.type !== 'income').length;
      const incCount = parsedItems.filter((i) => i.type === 'income').length;
      const summaryMsg = [
        expCount > 0 ? `${expCount} expense${expCount > 1 ? 's' : ''}` : '',
        incCount > 0 ? `${incCount} income` : '',
      ]
        .filter(Boolean)
        .join(' & ');

      if (!navigator.onLine) {
        await enqueueSyncItem({
          endpoint: '/api/expenses/batch',
          method: 'POST',
          body: { items: payload },
          label: `Batch: ${summaryMsg}`,
        });
        await syncManager.updatePendingCount();
        setSaveSuccess(`Recorded ${summaryMsg} (Saved offline, will sync automatically!)`);
      } else {
        await apiFetch('/api/expenses/batch', {
          method: 'POST',
          body: JSON.stringify({ items: payload }),
        });
        setSaveSuccess(`Recorded ${summaryMsg} to Vault!`);
      }

      if ('vibrate' in navigator) navigator.vibrate([100, 50, 100]);
      setParsedItems([]);
      setInputText('');
    } catch (err: any) {
      if (!navigator.onLine || err?.message?.includes('fetch') || err instanceof TypeError) {
        const payload = parsedItems.map((it) => ({
          type: it.type || 'expense',
          expense_date: it.expense_date,
          month: it.month || it.expense_date.slice(0, 7),
          category_id: it.category_id,
          subcategory: it.subcategory,
          amount: it.amount,
          bank_account_id: it.bank_account_id,
          description: it.description,
          source: it.source,
          notes: 'Recorded via Mobile AI Widget',
        }));
        await enqueueSyncItem({
          endpoint: '/api/expenses/batch',
          method: 'POST',
          body: { items: payload },
          label: `Batch transactions`,
        });
        await syncManager.updatePendingCount();
        setSaveSuccess(`Saved offline! Will sync automatically when connection restores.`);
        setParsedItems([]);
        setInputText('');
      } else {
        setParseError(err?.message || 'Failed to save transactions.');
      }
    } finally {
      setSaving(false);
    }
  };

  const totalExpense = parsedItems
    .filter((i) => i.type !== 'income')
    .reduce((acc, it) => acc + (it.amount || 0), 0);
  const totalIncome = parsedItems
    .filter((i) => i.type === 'income')
    .reduce((acc, it) => acc + (it.amount || 0), 0);

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 flex flex-col justify-between p-4 sm:p-6 transition-colors font-sans">
      {/* Top Bar / Widget Header */}
      <div className="w-full max-w-md mx-auto flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white shadow-sm">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold tracking-tight">AI Quick Widget</h1>
            <p className="text-[10px] text-slate-500 dark:text-slate-400">Natural Language Entry</p>
          </div>
        </div>

        <button
          onClick={onOpenFullApp}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-slate-200 dark:bg-slate-800 hover:bg-slate-300 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors"
        >
          <span>Open Full App</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Main Content Area */}
      <div className="w-full max-w-md mx-auto my-auto space-y-4 py-4">
        {saveSuccess ? (
          <div className="p-6 rounded-3xl bg-white dark:bg-slate-900 border border-emerald-500/30 text-center space-y-4 shadow-xl">
            <div className="w-14 h-14 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-950/60 flex items-center justify-center text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">Transactions Saved!</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{saveSuccess}</p>
            </div>
            <div className="flex gap-2 pt-2">
              <button
                onClick={() => setSaveSuccess(null)}
                className="flex-1 py-2.5 px-4 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
              >
                Add Another
              </button>
              <button
                onClick={onOpenFullApp}
                className="flex-1 py-2.5 px-4 rounded-2xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 transition-colors flex items-center justify-center gap-1.5 shadow-md shadow-blue-600/20"
              >
                <span>View Dashboard</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Input Card */}
            <div className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl space-y-3">
              <div className="relative">
                <textarea
                  ref={textareaRef}
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  placeholder="e.g. coffee 60, lunch 220 from SBI, salary 80000"
                  rows={3}
                  className="w-full p-3.5 text-sm rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none"
                />

                {speechSupported && (
                  <button
                    type="button"
                    onClick={toggleListening}
                    className={`absolute bottom-3 right-3 p-2 rounded-xl transition-all shadow-sm ${
                      isListening
                        ? 'bg-rose-500 text-white animate-pulse ring-4 ring-rose-500/20'
                        : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-600'
                    }`}
                    title={isListening ? 'Stop listening' : 'Speak to record'}
                  >
                    {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                  </button>
                )}
              </div>

              {isListening && (
                <p className="text-[11px] text-rose-500 font-semibold flex items-center gap-1.5 animate-pulse">
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                  Listening... Speak your expenses or income now
                </p>
              )}

              {parseError && (
                <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span className="flex-1">{parseError}</span>
                </div>
              )}

              {showApiKeyInput && (
                <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800 space-y-2">
                  <div className="text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                    Gemini API Key Required:
                  </div>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => {
                      setApiKey(e.target.value);
                      localStorage.setItem('gemini_api_key', e.target.value.trim());
                    }}
                    placeholder="Paste AI Studio API key here"
                    className="w-full px-3 py-1.5 text-xs rounded-xl bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 text-slate-900 dark:text-white"
                  />
                </div>
              )}

              <button
                type="button"
                onClick={() => handleParse()}
                disabled={parsing || !inputText.trim()}
                className="w-full py-3 px-4 rounded-2xl bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-bold text-xs flex items-center justify-center gap-2 hover:opacity-95 active:scale-[0.99] transition-all disabled:opacity-50 shadow-md shadow-indigo-500/20"
              >
                {parsing ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Parsing with Gemini AI...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>Parse Note</span>
                  </>
                )}
              </button>
            </div>

            {/* Parsed Preview Items */}
            {parsedItems.length > 0 && (
              <div className="p-4 sm:p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl space-y-3">
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="text-slate-700 dark:text-slate-300">
                    Parsed Transactions ({parsedItems.length})
                  </span>
                  <div className="flex gap-2">
                    {totalExpense > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">-{formatINR(totalExpense)}</span>
                    )}
                    {totalIncome > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">+{formatINR(totalIncome)}</span>
                    )}
                  </div>
                </div>

                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {parsedItems.map((item, idx) => {
                    const isIncome = item.type === 'income';
                    return (
                      <div
                        key={item.id || idx}
                        className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                              isIncome
                                ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                                : 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
                            }`}
                          >
                            {isIncome ? (
                              <ArrowDownRight className="w-4 h-4" />
                            ) : (
                              <ArrowUpRight className="w-4 h-4" />
                            )}
                          </div>

                          <div className="min-w-0">
                            <div className="font-bold truncate text-slate-900 dark:text-slate-100">
                              {item.description}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-slate-400 flex items-center gap-1.5 truncate mt-0.5 flex-wrap">
                              <span className="flex items-center gap-0.5">
                                <Building2 className="w-2.5 h-2.5" />
                                {item.bank_name}
                              </span>
                              <span>•</span>
                              <span className="flex items-center gap-0.5">
                                <Tag className="w-2.5 h-2.5" />
                                {isIncome ? item.source || 'Income' : item.category_name}
                              </span>
                              <span>•</span>
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-slate-200/80 dark:bg-slate-700/80 text-slate-800 dark:text-slate-200 font-mono-num font-semibold text-[10px]">
                                <Calendar className="w-2.5 h-2.5 text-blue-500 shrink-0" />
                                <span>{formatDateShort(item.expense_date || todayISO())}</span>
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <span
                            className={`font-mono-num font-bold ${
                              isIncome
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-900 dark:text-white'
                            }`}
                          >
                            {isIncome ? '+' : '-'}
                            {formatINR(item.amount)}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(idx)}
                            className="p-1 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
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
                  onClick={handleSaveAll}
                  disabled={saving}
                  className="w-full py-3 px-4 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs flex items-center justify-center gap-2 active:scale-[0.99] transition-all disabled:opacity-50 shadow-md shadow-emerald-600/20"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Saving to Vault...</span>
                    </>
                  ) : (
                    <>
                      <Send className="w-4 h-4" />
                      <span>Confirm & Save to Vault</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Widget Footer */}
      <div className="w-full max-w-md mx-auto pt-3 text-center text-[10px] text-slate-400 dark:text-slate-500 border-t border-slate-200 dark:border-slate-800">
        Money Manager • Fast Mobile Note Widget
      </div>
    </div>
  );
};
