import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, AlertTriangle, X } from 'lucide-react';
import { BottomSheetModal } from './BottomSheetModal';
import { useBackHandler } from '../lib/backNav';

export type ToastTone = 'success' | 'error' | 'info';

export interface ConfirmOptions {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'amber' | 'primary';
}

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface FeedbackContextValue {
  showToast: (message: string, tone?: ToastTone, durationMs?: number) => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
}

const FeedbackContext = createContext<FeedbackContextValue | null>(null);

export function useFeedback(): FeedbackContextValue {
  const ctx = useContext(FeedbackContext);
  if (!ctx) {
    return {
      showToast: () => {},
      confirm: async (opts) => window.confirm(opts.message),
    };
  }
  return ctx;
}

export const AppFeedbackProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const timerRef = useRef<number | null>(null);

  const [confirmState, setConfirmState] = useState<{
    options: ConfirmOptions;
    resolve: (ok: boolean) => void;
  } | null>(null);

  const dismissToast = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setToast(null);
  }, []);

  const showToast = useCallback((message: string, tone: ToastTone = 'success', durationMs = 2800) => {
    if (!message.trim()) return;
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
    }
    const id = Date.now();
    setToast({ id, message, tone });
    timerRef.current = window.setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
      timerRef.current = null;
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearTimeout(timerRef.current);
    };
  }, []);

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmState((prev) => {
        if (prev) prev.resolve(false);
        return { options, resolve };
      });
    });
  }, []);

  const closeConfirm = useCallback((accepted: boolean) => {
    setConfirmState((prev) => {
      if (prev) prev.resolve(accepted);
      return null;
    });
  }, []);

  useBackHandler(Boolean(confirmState), () => closeConfirm(false));

  const confirmTone = confirmState?.options.tone || 'danger';

  return (
    <FeedbackContext.Provider value={{ showToast, confirm }}>
      {children}

      {/* Sleek Floating Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed z-[80] top-4 left-1/2 -translate-x-1/2 w-[calc(100%-2rem)] max-w-md pointer-events-none"
        >
          <div
            className={`pointer-events-auto flex items-center gap-2.5 px-3.5 py-2.5 rounded-2xl shadow-lg border backdrop-blur-md text-xs font-semibold animate-in fade-in slide-in-from-top-2 duration-200 ${
              toast.tone === 'error'
                ? 'bg-rose-50/95 dark:bg-rose-950/95 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
                : toast.tone === 'info'
                ? 'bg-[#fcfbf8]/95 dark:bg-slate-900/95 border-[#d9d2c5] dark:border-slate-700 text-slate-800 dark:text-slate-100'
                : 'bg-[#fcfbf8]/95 dark:bg-slate-900/95 border-emerald-300/80 dark:border-emerald-700/70 text-slate-900 dark:text-slate-100'
            }`}
          >
            {toast.tone === 'error' ? (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            ) : toast.tone === 'info' ? (
              <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <span className="flex-1 leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={dismissToast}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white shrink-0"
              aria-label="Dismiss notification"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* App-Styled Confirmation Bottom Sheet */}
      {confirmState && (
        <BottomSheetModal
          onClose={() => closeConfirm(false)}
          maxWidthClass="sm:max-w-sm"
          zIndexClass="z-[70]"
          panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
          ariaLabel={confirmState.options.title}
        >
          <div className="flex items-start gap-3">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                confirmTone === 'danger'
                  ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
                  : confirmTone === 'amber'
                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-600 dark:text-amber-400'
                  : 'bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400'
              }`}
            >
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                {confirmState.options.title}
              </h4>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {confirmState.options.message}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => closeConfirm(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-[#ede9df] dark:bg-slate-800 hover:bg-[#e4dfd3] dark:hover:bg-slate-700 rounded-xl transition-colors"
            >
              {confirmState.options.cancelLabel || 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => closeConfirm(true)}
              className={`px-4 py-2 text-xs font-bold text-white rounded-xl shadow-xs active:scale-95 transition-all ${
                confirmTone === 'danger'
                  ? 'bg-rose-600 hover:bg-rose-700'
                  : confirmTone === 'amber'
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-indigo-600 hover:bg-indigo-700'
              }`}
            >
              {confirmState.options.confirmLabel || 'Confirm'}
            </button>
          </div>
        </BottomSheetModal>
      )}
    </FeedbackContext.Provider>
  );
};
