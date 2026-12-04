import React, { useState, useEffect } from 'react';
import {
  X,
  User,
  Sun,
  Moon,
  Bell,
  Smartphone,
  Send,
  Loader2,
  LogOut,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Download,
  Sparkles,
  RefreshCw,
} from 'lucide-react';
import type { AuthUser } from '../types';
import { useTheme } from '../lib/theme';
import { applyAppUpdateAndReload, checkForAppUpdate } from '../lib/pwaUpdate';
import { BottomSheetModal } from './BottomSheetModal';
import {
  getSubscriptionStatus,
  isPushNotificationSupported,
  subscribeToPushNotifications,
  unsubscribeFromPushNotifications,
  sendTestPushNotification,
} from '../lib/push';
import {
  clearDeferredInstallPrompt,
  getDeferredInstallPrompt,
  subscribePwaInstallPrompt,
} from '../lib/pwaInstall';

interface UserSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: AuthUser | null;
  onSignOut: () => Promise<void>;
  onLaunchWidget?: () => void;
}

export const UserSettingsModal: React.FC<UserSettingsModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onSignOut,
  onLaunchWidget,
}) => {
  const { resolvedTheme, resolvedDarkVariant, setTheme } = useTheme();

  const [pushActive, setPushActive] = useState<boolean>(false);
  const [pushSupported, setPushSupported] = useState<boolean>(true);
  const [pushBlocked, setPushBlocked] = useState<boolean>(false);
  const [pushLoading, setPushLoading] = useState<boolean>(false);
  const [testPushLoading, setTestPushLoading] = useState<boolean>(false);
  const [checkingUpdate, setCheckingUpdate] = useState<boolean>(false);
  const [installPrompt, setInstallPrompt] = useState<any>(() => getDeferredInstallPrompt());
  const [isStandalone, setIsStandalone] = useState<boolean>(false);

  const isIOS =
    typeof navigator !== 'undefined' &&
    /iPad|iPhone|iPod/.test(navigator.userAgent) &&
    !(window as any).MSStream;

  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  useEffect(() => {
    if (!isOpen) {
      setFeedback(null);
      return;
    }

    const isPwa =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    setIsStandalone(isPwa);

    const unsubscribeInstall = subscribePwaInstallPrompt((promptEvt) => {
      setInstallPrompt(promptEvt);
    });

    void isPushNotificationSupported().then((supported) => {
      setPushSupported(supported);
      if (supported && 'Notification' in window) {
        setPushBlocked(Notification.permission === 'denied');
      }
    });
    void getSubscriptionStatus().then(setPushActive);

    return () => {
      unsubscribeInstall();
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
        setFeedback({ type: 'success', message: 'Daily 9:00 PM reminder turned off.' });
      } else {
        await subscribeToPushNotifications();
        setPushBlocked(false);
        setPushActive(true);
        setFeedback({
          type: 'success',
          message: 'Daily 9:00 PM reminder enabled.',
        });
      }
    } catch (err: any) {
      if ('Notification' in window) {
        setPushBlocked(Notification.permission === 'denied');
      }
      setFeedback({
        type: 'error',
        message: err?.message || 'Failed to update reminder.',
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
      setFeedback({ type: 'success', message: 'Test notification sent.' });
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
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsStandalone(true);
      clearDeferredInstallPrompt();
      setInstallPrompt(null);
      setFeedback({ type: 'success', message: 'App installed to Home Screen.' });
    }
  };

  const handleCheckAppUpdate = async () => {
    setFeedback(null);
    setCheckingUpdate(true);
    try {
      const res = await checkForAppUpdate();
      if (res.updateAvailable) {
        setFeedback({ type: 'success', message: 'New version found! Updating app...' });
        await applyAppUpdateAndReload();
      } else {
        setFeedback({ type: 'success', message: 'You are already on the latest version.' });
      }
    } catch {
      setFeedback({ type: 'error', message: 'Unable to check for updates right now.' });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const userDisplay = currentUser?.display_name || currentUser?.username || 'User';

  return (
    <BottomSheetModal
      onClose={onClose}
      maxWidthClass="sm:max-w-md"
      panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
      ariaLabel="Settings"
    >
        {/* Header */}
        <div className="flex items-center justify-between pb-2">
          <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Settings</h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 active:scale-95 transition-all"
            aria-label="Close Settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {feedback && (
          <div
            className={`px-3 py-2 rounded-xl text-xs flex items-center gap-2 border ${
              feedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
            }`}
          >
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-red-600" />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        {/* Profile Card */}
        <div className="p-3.5 bg-[#ede9df] dark:bg-slate-800/60 rounded-2xl border border-[#d9d2c5] dark:border-slate-800 flex items-center gap-3">
          {currentUser?.avatar_url ? (
            <img
              src={currentUser.avatar_url}
              alt={userDisplay}
              className="w-11 h-11 rounded-full object-cover border-2 border-[#fcfbf8] dark:border-slate-700 shadow-xs shrink-0"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="w-11 h-11 rounded-full bg-blue-600 text-white flex items-center justify-center font-bold text-base shrink-0">
              {userDisplay.charAt(0).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {userDisplay}
              </span>
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            </div>
            <div className="text-xs text-slate-600 dark:text-slate-400 truncate mt-0.5">
              {currentUser?.email || `@${currentUser?.username}`}
            </div>
          </div>
        </div>

        {/* Settings Group */}
        <div className="space-y-2">
          {/* Theme Row (Light | Midnight Navy | Nordic Slate Blue) */}
          <div className="p-3 rounded-2xl bg-[#ede9df] dark:bg-slate-800/50 border border-[#d9d2c5] dark:border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-xl bg-[#fcfbf8] dark:bg-slate-700/80 text-slate-700 dark:text-slate-200 shadow-xs">
                  {resolvedTheme === 'dark' ? (
                    <Moon className={`w-4 h-4 ${resolvedDarkVariant === 'nordic' ? 'text-sky-400' : 'text-indigo-400'}`} />
                  ) : (
                    <Sun className="w-4 h-4 text-amber-500" />
                  )}
                </div>
                <div>
                  <span className="text-xs font-semibold text-slate-900 dark:text-white block">Theme</span>
                  <span className="text-[10px] text-slate-600 dark:text-slate-400">
                    {resolvedTheme === 'light'
                      ? 'Warm Stone Light'
                      : resolvedDarkVariant === 'nordic'
                      ? 'Nordic Slate Blue'
                      : 'Midnight Navy'}
                  </span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-1 p-1 bg-[#e4dfd3] dark:bg-slate-700/60 rounded-xl text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setTheme('light')}
                className={`py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                  resolvedTheme !== 'dark'
                    ? 'bg-[#fcfbf8] text-slate-900 shadow-xs font-bold'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#f3f0e8] border border-stone-400 shrink-0" />
                <span>Light</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark-navy')}
                className={`py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                  resolvedTheme === 'dark' && resolvedDarkVariant === 'navy'
                    ? 'bg-slate-900 text-white shadow-xs font-bold'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#090d16] border border-slate-500 shrink-0" />
                <span>Midnight</span>
              </button>
              <button
                type="button"
                onClick={() => setTheme('dark-nordic')}
                className={`py-1.5 px-2 rounded-lg flex items-center justify-center gap-1.5 transition-all ${
                  resolvedTheme === 'dark' && resolvedDarkVariant === 'nordic'
                    ? 'bg-[#2f4063] text-white shadow-xs font-bold ring-1 ring-sky-400/40'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                <span className="w-2.5 h-2.5 rounded-full bg-[#1b253b] border border-sky-400/70 shrink-0" />
                <span>Nordic</span>
              </button>
            </div>
          </div>

          {/* 9 PM Daily Reminder Row */}
          <div className="flex items-center justify-between p-3 rounded-2xl bg-[#ede9df] dark:bg-slate-800/50 border border-[#d9d2c5] dark:border-slate-800">
            <div className="flex items-center gap-2.5 min-w-0 pr-2">
              <div
                className={`p-2 rounded-xl shrink-0 ${
                  pushActive
                    ? 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-700 dark:text-emerald-400'
                    : 'bg-[#fcfbf8] dark:bg-slate-700/80 text-slate-600 dark:text-slate-400'
                }`}
              >
                <Bell className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Daily 9:00 PM Reminder
                </div>
                <div className="text-[10px] text-slate-600 dark:text-slate-400 truncate">
                  {!pushSupported
                    ? 'Not supported in this browser'
                    : pushBlocked
                    ? 'Blocked in browser settings'
                    : pushActive
                    ? 'Active • Reminds if no logs today'
                    : 'Off • Reminds if no logs today'}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {pushActive && (
                <button
                  type="button"
                  disabled={testPushLoading}
                  onClick={handleSendTestPush}
                  className="px-2.5 py-1 text-[11px] font-semibold text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40 rounded-lg transition-colors"
                  title="Send Test Notification"
                >
                  {testPushLoading ? <Loader2 className="w-3 h-3 animate-spin" /> : 'Test'}
                </button>
              )}

              <button
                type="button"
                role="switch"
                aria-checked={pushActive}
                aria-label="Toggle Daily 9:00 PM Reminder"
                disabled={pushLoading || !pushSupported}
                onClick={handleTogglePush}
                className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none disabled:opacity-50 ${
                  pushActive ? 'bg-blue-600' : 'bg-slate-300 dark:bg-slate-700'
                }`}
              >
                <span
                  className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-sm ring-0 transition duration-200 ease-in-out ${
                    pushActive ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Home Screen App Row */}
          <div className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-[#ede9df] dark:bg-slate-800/50 border border-[#d9d2c5] dark:border-slate-800">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-[#fcfbf8] dark:bg-slate-700/80 text-blue-700 dark:text-blue-400 shadow-xs shrink-0">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  Home Screen App
                </div>
                {!isStandalone && !installPrompt && (
                  <div className="text-[10px] text-slate-600 dark:text-slate-400 truncate">
                    {isIOS
                      ? 'Tap Share → Add to Home Screen'
                      : 'Chrome menu (⋮) → Add to Home screen → Install'}
                  </div>
                )}
              </div>
            </div>

            {isStandalone ? (
              <span className="px-2.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-950/60 rounded-full shrink-0">
                Installed
              </span>
            ) : installPrompt ? (
              <button
                type="button"
                onClick={handleInstallPwa}
                className="px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs flex items-center gap-1 active:scale-95 transition-all shrink-0"
              >
                <Download className="w-3 h-3" />
                <span>Install</span>
              </button>
            ) : (
              <span className="text-[11px] font-medium text-slate-400 shrink-0">
                {isIOS ? 'Share → Add' : 'Menu (⋮)'}
              </span>
            )}
          </div>

          {/* Check for App Update Row */}
          <div className="flex items-center justify-between gap-2 p-3 rounded-2xl bg-[#ede9df] dark:bg-slate-800/50 border border-[#d9d2c5] dark:border-slate-800">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="p-2 rounded-xl bg-[#fcfbf8] dark:bg-slate-700/80 text-sky-700 dark:text-sky-400 shadow-xs shrink-0">
                <RefreshCw className={`w-4 h-4 ${checkingUpdate ? 'animate-spin' : ''}`} />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-white">
                  App Version &amp; Updates
                </div>
                <div className="text-[10px] text-slate-600 dark:text-slate-400 truncate">
                  Pull down anytime or tap to fetch latest build
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleCheckAppUpdate()}
              disabled={checkingUpdate}
              className="px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 bg-[#fcfbf8] dark:bg-slate-700 border border-[#d9d2c5] dark:border-slate-600 hover:bg-[#e8e3d8] dark:hover:bg-slate-600 rounded-xl shadow-2xs active:scale-95 transition-all shrink-0 disabled:opacity-50"
            >
              {checkingUpdate ? 'Checking...' : 'Check'}
            </button>
          </div>

          {/* AI Note Widget Quick Launcher Row */}
          <div className="flex items-center justify-between p-3 rounded-2xl bg-indigo-50/60 dark:bg-indigo-950/30 border border-indigo-100 dark:border-indigo-900/50">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-indigo-500 text-white shadow-xs">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-indigo-950 dark:text-indigo-200">
                  AI Note Widget
                </div>
                <div className="text-[10px] text-indigo-600 dark:text-indigo-400">
                  Long-press app icon to pin widget
                </div>
              </div>
            </div>

            {onLaunchWidget && (
              <button
                type="button"
                onClick={onLaunchWidget}
                className="px-3 py-1 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl shadow-xs active:scale-95 transition-all"
              >
                Launch
              </button>
            )}
          </div>
        </div>

        {/* Sign Out Action */}
        <div className="pt-2">
          <button
            type="button"
            onClick={async () => {
              onClose();
              await onSignOut();
            }}
            className="w-full py-2.5 px-4 text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl flex items-center justify-center gap-2 transition-all active:scale-98"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
    </BottomSheetModal>
  );
};
