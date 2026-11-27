import React, { useState, useEffect } from 'react';
import {
  X,
  User,
  Sun,
  Moon,
  Bell,
  Smartphone,
  Download,
  Send,
  Loader2,
  LogOut,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import type { AuthUser } from '../types';
import { useTheme } from '../lib/theme';
import {
  getSubscriptionStatus,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
  sendTestPushNotification,
} from '../lib/push';

interface UserSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: AuthUser | null;
  onSignOut: () => Promise<void>;
}

export const UserSettingsModal: React.FC<UserSettingsModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onSignOut,
}) => {
  const { resolvedTheme, toggleTheme } = useTheme();

  const [pushActive, setPushActive] = useState<boolean>(false);
  const [pushLoading, setPushLoading] = useState<boolean>(false);
  const [testPushLoading, setTestPushLoading] = useState<boolean>(false);
  const [installPrompt, setInstallPrompt] = useState<any>(null);
  const [isStandalone, setIsStandalone] = useState<boolean>(false);

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) {
      setFeedback(null);
      return;
    }

    // Check standalone mode
    const isPwa =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    setIsStandalone(isPwa);

    // Listen for install prompt
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstall);

    // Check notification status
    void getSubscriptionStatus().then(setPushActive);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleTogglePush = async () => {
    setFeedback(null);
    setPushLoading(true);
    try {
      if (pushActive) {
        await unsubscribeFromPushNotifications();
        setPushActive(false);
        setFeedback({ type: 'success', message: 'Daily 9:00 PM reminder disabled.' });
      } else {
        await subscribeToPushNotifications();
        setPushActive(true);
        setFeedback({
          type: 'success',
          message: 'Daily 9:00 PM reminder enabled! You will be reminded if no expense is logged today.',
        });
      }
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to update reminder settings.',
      });
    } finally {
      setPushLoading(false);
    }
  };

  const handleSendTestPush = async () => {
    setFeedback(null);
    setTestPushLoading(true);
    try {
      await sendTestPushNotification();
      setFeedback({ type: 'success', message: 'Test notification sent! Check your notification tray.' });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to send test notification.',
      });
    } finally {
      setTestPushLoading(false);
    }
  };

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsStandalone(true);
      setInstallPrompt(null);
      setFeedback({ type: 'success', message: 'Money Manager installed to Home Screen!' });
    }
  };

  const userDisplay = currentUser?.display_name || currentUser?.username || 'User';

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 transition-all">
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />

      <div className="relative w-full sm:max-w-md bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 rounded-t-[28px] sm:rounded-3xl p-5 sm:p-6 space-y-5 shadow-2xl max-h-[92dvh] overflow-y-auto pb-safe z-10 animate-in slide-in-from-bottom duration-200">
        {/* Mobile drag handle */}
        <div className="w-12 h-1.5 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto -mt-1 mb-2 sm:hidden shrink-0" />

        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <User className="w-4 h-4 text-blue-600 dark:text-blue-400" />
            <h3 className="text-base font-bold text-slate-900 dark:text-white">User Settings</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all touch-target flex items-center justify-center"
            aria-label="Close Settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {feedback && (
          <div
            className={`p-3 rounded-2xl text-xs flex items-start gap-2 border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Profile Card */}
        <div className="p-4 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800 flex items-center gap-3">
          {currentUser?.avatar_url ? (
            <img
              src={currentUser.avatar_url}
              alt={userDisplay}
              className="w-12 h-12 rounded-full object-cover border-2 border-white dark:border-slate-700 shadow-xs shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-blue-600 text-white flex items-center justify-center font-bold text-lg shrink-0">
              {userDisplay.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {userDisplay}
              </span>
              <span title="Google Verified">
                <ShieldCheck className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              </span>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {currentUser?.email || `@${currentUser?.username}`}
            </div>
          </div>
        </div>

        {/* Section 1: Appearance / Theme */}
        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Appearance
          </div>
          <div className="flex items-center justify-between p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-white dark:bg-slate-700 text-slate-700 dark:text-slate-200 shadow-xs">
                {resolvedTheme === 'dark' ? (
                  <Moon className="w-4 h-4 text-indigo-400" />
                ) : (
                  <Sun className="w-4 h-4 text-amber-500" />
                )}
              </div>
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  {resolvedTheme === 'dark' ? 'Dark Theme' : 'Light Theme'}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Switch between light and dark modes
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition-colors shadow-xs ${
                resolvedTheme === 'dark'
                  ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                  : 'bg-amber-500 text-white hover:bg-amber-600'
              }`}
            >
              Toggle to {resolvedTheme === 'dark' ? 'Light' : 'Dark'}
            </button>
          </div>
        </div>

        {/* Section 2: Notifications (9 PM Daily Reminder) */}
        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Daily 9:00 PM Reminder
          </div>
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div
                  className={`p-2 rounded-xl shrink-0 ${
                    pushActive
                      ? 'bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400'
                      : 'bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Push Notifications
                    </span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${
                        pushActive
                          ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                          : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {pushActive ? 'Enabled' : 'Disabled'}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                    Sends an alert at 9:00 PM IST if no expenses or income were logged today.
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200 dark:border-slate-700/60">
              <button
                type="button"
                disabled={pushLoading}
                onClick={handleTogglePush}
                className={`px-3.5 py-1.5 text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-xs ${
                  pushActive
                    ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-800'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {pushLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>{pushActive ? 'Turn Off Reminder' : 'Enable 9 PM Reminder'}</span>
              </button>

              {pushActive && (
                <button
                  type="button"
                  disabled={testPushLoading}
                  onClick={handleSendTestPush}
                  className="px-3.5 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-slate-600 rounded-xl flex items-center gap-1.5 shadow-xs transition-colors"
                >
                  {testPushLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  ) : (
                    <Send className="w-3.5 h-3.5 text-blue-600" />
                  )}
                  <span>Send Test Push</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Section 3: App Install / PWA */}
        <div className="space-y-2">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 dark:text-slate-500">
            Mobile App & Home Screen
          </div>
          <div className="p-3.5 bg-slate-50 dark:bg-slate-800/60 rounded-2xl border border-slate-100 dark:border-slate-800 space-y-2">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-xl bg-blue-100 dark:bg-blue-950 text-blue-600 dark:text-blue-400">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    Add to Home Screen
                  </span>
                  {isStandalone && (
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                      Installed
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Launch Money Manager as a full-screen app.
                </div>
              </div>
            </div>

            {installPrompt && !isStandalone && (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="w-full mt-2 py-2 px-3 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs flex items-center justify-center gap-2"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Install App on Device</span>
              </button>
            )}

            {!installPrompt && !isStandalone && (
              <div className="text-[11px] text-slate-500 dark:text-slate-400 pt-1 space-y-1">
                <div>• <strong>iPhone:</strong> In Safari, tap <span className="font-semibold">Share (⎋)</span> → <span className="font-semibold">Add to Home Screen</span>.</div>
                <div>• <strong>Android:</strong> In Chrome, tap <span className="font-semibold">three dots (⋮)</span> → <span className="font-semibold">Install App</span>.</div>
              </div>
            )}
          </div>
        </div>

        {/* Section 4: Sign Out */}
        <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
          <button
            type="button"
            onClick={async () => {
              onClose();
              await onSignOut();
            }}
            className="w-full py-2.5 px-4 text-xs font-bold text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-900/60 rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out of Money Manager</span>
          </button>
        </div>
      </div>
    </div>
  );
};
