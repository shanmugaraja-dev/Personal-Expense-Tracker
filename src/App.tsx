import React, { useCallback, useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  History,
  BarChart3,
  Menu,
  X,
  Plus,
  LogOut,
  KeyRound,
  User,
  AlertCircle,
  CheckCircle2,
  Sparkles,
  Sun,
  Moon,
  Laptop,
  ArrowLeftRight,
} from 'lucide-react';
import type { AuthUser, BootstrapData, NavPage } from './types';
import {
  apiFetch,
  formatINR,
  setAuthToken,
  setUnauthorizedHandler,
} from './lib/format';
import { useTheme } from './lib/theme';
import { AuthScreen } from './components/AuthScreen';
import { InitialBankSetup } from './components/InitialBankSetup';
import { DashboardView } from './components/DashboardView';
import { VaultView } from './components/VaultView';
import { TransactionHistoryView } from './components/TransactionHistoryView';
import { MonthlyReportsView } from './components/MonthlyReportsView';
import { QuickAddModal } from './components/QuickAddModal';
import { BankAccountsView } from './components/BankAccountsView';
import { CategoriesView } from './components/CategoriesView';

const PRIMARY_NAV_ITEMS: Array<{
  id: NavPage;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Home', icon: LayoutDashboard },
  { id: 'history', label: 'Activity', icon: History },
  { id: 'vault', label: 'Vault', icon: Building2 },
  { id: 'reports', label: 'Analytics', icon: BarChart3 },
];

export default function App() {
  const { theme, resolvedTheme, setTheme, toggleTheme } = useTheme();

  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    hasUsers: boolean;
    hasLegacyData: boolean;
  }>({ checked: false, hasUsers: false, hasLegacyData: false });

  const [token, setToken] = useState<string | null>(null);
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(null);

  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(null);
  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [preselectedCategoryId, setPreselectedCategoryId] = useState<number | undefined>(
    undefined
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Quick Add Modal state
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddTab, setQuickAddTab] = useState<'expense' | 'income' | 'ai' | 'transfer'>('expense');

  // Change Password modal state
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordSuccess, setPasswordSuccess] = useState<string | null>(null);
  const [updatingPassword, setUpdatingPassword] = useState(false);

  const refreshAuthStatus = useCallback(async () => {
    try {
      const status = await apiFetch<{ hasUsers: boolean; hasLegacyData: boolean }>(
        '/api/auth/status'
      );
      setAuthStatus({
        checked: true,
        hasUsers: status.hasUsers,
        hasLegacyData: status.hasLegacyData,
      });
    } catch {
      setAuthStatus((prev) => ({ ...prev, checked: true }));
    }
  }, []);

  const clearSession = useCallback(() => {
    setAuthToken(null);
    setToken(null);
    setCurrentUser(null);
    setBootstrap(null);
    setLoadError(null);
    setMobileMenuOpen(false);
    setPasswordModalOpen(false);
    setQuickAddOpen(false);
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  useEffect(() => {
    void refreshAuthStatus();
  }, [refreshAuthStatus]);

  const [selectedDashboardMonth, setSelectedDashboardMonth] = useState<string>('');

  const loadBootstrap = useCallback(async (monthParam?: string) => {
    setLoading(true);
    try {
      setLoadError(null);
      const m = monthParam !== undefined ? monthParam : selectedDashboardMonth;
      const qs = m ? `?month=${encodeURIComponent(m)}` : '';
      const data = await apiFetch<BootstrapData>(`/api/bootstrap${qs}`);
      setBootstrap(data);
      if (data.user) {
        setCurrentUser(data.user);
      }
      if (data.periodSummary) {
        setSelectedDashboardMonth(data.periodSummary.selectedMonth);
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to connect to local finance database.'
      );
    } finally {
      setLoading(false);
    }
  }, [selectedDashboardMonth]);

  const handleAuthenticated = (nextToken: string, user: AuthUser) => {
    setAuthToken(nextToken);
    setToken(nextToken);
    setCurrentUser(user);
    setActivePage('dashboard');
    void loadBootstrap();
  };

  const handleSignOut = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session regardless
    } finally {
      clearSession();
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordError(null);
    setPasswordSuccess(null);

    if (newPassword.length < 6) {
      setPasswordError('New password must be at least 6 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setPasswordError('New passwords do not match.');
      return;
    }

    setUpdatingPassword(true);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          current_password: currentPassword,
          new_password: newPassword,
        }),
      });
      setPasswordSuccess('Password updated successfully.');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleNavigate = (page: NavPage, categoryId?: number) => {
    if (page === 'add-expense') {
      setPreselectedCategoryId(categoryId);
      setQuickAddTab('expense');
      setQuickAddOpen(true);
      return;
    }
    if (page === 'add-money') {
      setQuickAddTab('income');
      setQuickAddOpen(true);
      return;
    }
    if (page === 'banks' || page === 'categories') {
      setActivePage('vault');
      setMobileMenuOpen(false);
      return;
    }
    setPreselectedCategoryId(categoryId);
    setActivePage(page);
    setMobileMenuOpen(false);
  };

  const openQuickAdd = (tab: 'expense' | 'income' | 'ai' | 'transfer' = 'expense') => {
    setQuickAddTab(tab);
    setQuickAddOpen(true);
  };

  if (!authStatus.checked) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6 text-slate-500">
        <div className="text-sm">Connecting to RupeeLedger...</div>
      </div>
    );
  }

  if (!token) {
    return (
      <AuthScreen
        hasUsers={authStatus.hasUsers}
        hasLegacyData={authStatus.hasLegacyData}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  if (loading && !bootstrap) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6 text-slate-500">
        <div className="text-sm">Loading your RupeeLedger vault...</div>
      </div>
    );
  }

  if (loadError || !bootstrap) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md w-full border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 rounded-2xl p-6 text-center space-y-3">
          <div className="text-base font-bold text-red-800 dark:text-red-300">
            Database Connection Error
          </div>
          <p className="text-sm text-red-700 dark:text-red-400">{loadError}</p>
          <div className="flex items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => void loadBootstrap()}
              className="px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (bootstrap.needsSetup) {
    return (
      <InitialBankSetup
        username={currentUser?.username}
        onSignOut={handleSignOut}
        onComplete={loadBootstrap}
      />
    );
  }

  const activeNavLabel =
    PRIMARY_NAV_ITEMS.find((n) => n.id === activePage)?.label ??
    (activePage === 'vault' ? 'Vault' : 'Dashboard');

  const userDisplay = currentUser?.display_name?.trim() || currentUser?.username || 'User';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#090d16] text-slate-900 dark:text-slate-100 flex transition-colors">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-slate-200 dark:border-slate-800/80 bg-white dark:bg-slate-900/60 backdrop-blur-md">
        {/* Brand header */}
        <div className="h-16 px-6 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white font-bold text-sm shadow-xs">
              ₹
            </div>
            <span className="text-lg font-extrabold tracking-tight text-slate-900 dark:text-white">
              RupeeLedger
            </span>
          </div>

          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Toggle Light / Dark mode"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-600" />
            )}
          </button>
        </div>

        {/* Quick Add Action Button */}
        <div className="p-4 pb-2">
          <button
            type="button"
            onClick={() => openQuickAdd('expense')}
            className="w-full py-2.5 px-4 text-xs font-bold text-white bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700 rounded-xl shadow-md transition-all flex items-center justify-center gap-2 active:scale-98"
          >
            <Plus className="w-4 h-4" />
            <span>Quick Record</span>
          </button>
        </div>

        {/* Navigation list */}
        <nav className="flex-1 p-4 space-y-1.5">
          {PRIMARY_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-xs font-semibold rounded-xl transition-all whitespace-nowrap ${
                  isActive
                    ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800/80 space-y-3">
          <div className="p-3 bg-slate-50 dark:bg-slate-800/60 rounded-xl border border-slate-100 dark:border-slate-800">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">Total Bank Balance</div>
            <div className="mt-0.5 text-base font-extrabold text-blue-600 dark:text-blue-400 font-mono-num">
              {formatINR(bootstrap.totals.totalBankBalance)}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-between">
            <div className="flex items-center gap-2 min-w-0">
              {currentUser?.avatar_url ? (
                <img
                  src={currentUser.avatar_url}
                  alt={userDisplay}
                  className="w-7 h-7 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-7 h-7 rounded-full bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 flex items-center justify-center shrink-0">
                  <User className="w-3.5 h-3.5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                  {userDisplay}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                  @{currentUser?.username}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPasswordModalOpen(true)}
                className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Change Password"
              >
                <KeyRound className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800"
                title="Sign Out"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main View Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Header Bar */}
        <header className="h-14 lg:h-16 px-4 sm:px-8 border-b border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/60 backdrop-blur-md flex items-center justify-between gap-3 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="lg:hidden w-7 h-7 rounded-lg bg-gradient-to-tr from-blue-600 to-indigo-600 flex items-center justify-center text-white font-bold text-xs shadow-xs shrink-0">
              ₹
            </div>
            <div className="flex items-center gap-2 text-sm truncate">
              <span className="font-extrabold text-slate-900 dark:text-white truncate">
                {activeNavLabel}
              </span>
            </div>
          </div>

          {/* Header Actions */}
          <div className="flex items-center gap-2 shrink-0">
            {/* Theme Toggle Button */}
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
              title="Toggle Theme"
            >
              {resolvedTheme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-slate-600" />
              )}
            </button>

            {/* Quick AI button in header */}
            <button
              type="button"
              onClick={() => openQuickAdd('ai')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/60 hover:bg-indigo-100 rounded-xl transition-colors border border-indigo-200 dark:border-indigo-800/60"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-500" />
              <span className="hidden sm:inline">AI Quick</span>
            </button>

            {/* Top Quick Add (Desktop) */}
            <button
              type="button"
              onClick={() => openQuickAdd('expense')}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl shadow-xs transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Record</span>
            </button>
          </div>
        </header>

        {/* Viewport Content */}
        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-8 max-w-7xl w-full mx-auto">
          {activePage === 'dashboard' && (
            <DashboardView
              data={bootstrap}
              onNavigate={handleNavigate}
              onOpenAiQuickExpense={() => openQuickAdd('ai')}
              onMonthChange={(m) => { void loadBootstrap(m); }}
              onRefresh={loadBootstrap}
            />
          )}
          {activePage === 'vault' && (
            <VaultView
              bankAccounts={bootstrap.bankAccounts}
              categories={bootstrap.categories}
              totalBankBalance={bootstrap.totals.totalBankBalance}
              onRefresh={loadBootstrap}
              onOpenTransfer={() => openQuickAdd('transfer')}
            />
          )}
          {activePage === 'history' && (
            <TransactionHistoryView
              bankAccounts={bootstrap.bankAccounts}
              categories={bootstrap.categories}
              onRefreshBootstrap={loadBootstrap}
            />
          )}
          {activePage === 'reports' && (
            <MonthlyReportsView onRefreshBootstrap={loadBootstrap} />
          )}
          {/* Backward compatibility for direct routes */}
          {activePage === 'banks' && (
            <BankAccountsView
              bankAccounts={bootstrap.bankAccounts}
              totalBankBalance={bootstrap.totals.totalBankBalance}
              onRefresh={loadBootstrap}
            />
          )}
          {activePage === 'categories' && (
            <CategoriesView
              categories={bootstrap.categories}
              onRefresh={loadBootstrap}
            />
          )}
        </main>
      </div>

      {/* Quick Add Bottom Sheet / Modal */}
      {bootstrap && (
        <QuickAddModal
          isOpen={quickAddOpen}
          onClose={() => setQuickAddOpen(false)}
          bankAccounts={bootstrap.bankAccounts}
          categories={bootstrap.categories}
          preselectedCategoryId={preselectedCategoryId}
          initialTab={quickAddTab}
          onSuccess={loadBootstrap}
        />
      )}

      {/* Change Password Modal */}
      {passwordModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 dark:bg-black/80 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">Change Password</h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">Account: @{currentUser?.username}</p>
              </div>
              <button
                type="button"
                onClick={() => setPasswordModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {passwordError && (
              <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 flex items-start gap-2 text-xs text-red-700 dark:text-red-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{passwordError}</span>
              </div>
            )}

            {passwordSuccess && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{passwordSuccess}</span>
              </div>
            )}

            <form onSubmit={handleChangePassword} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Current Password
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  New Password (min 6 characters)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Confirm New Password
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmNewPassword}
                  onChange={(e) => setConfirmNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setPasswordModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700 rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updatingPassword}
                  className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 rounded-xl disabled:opacity-60"
                >
                  {updatingPassword ? 'Updating...' : 'Update Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mobile-First Bottom Navigation Bar with Center Action (+) */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/90 dark:bg-slate-900/90 backdrop-blur-lg border-t border-slate-200 dark:border-slate-800/80 pb-safe transition-colors"
      >
        <div className="grid grid-cols-5 h-16 items-center px-2">
          {/* Tab 1: Home */}
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className={`flex flex-col items-center justify-center min-h-[44px] gap-1 transition-colors ${
              activePage === 'dashboard'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <LayoutDashboard className="w-5 h-5" />
            <span className="text-[10px]">Home</span>
          </button>

          {/* Tab 2: Activity */}
          <button
            type="button"
            onClick={() => handleNavigate('history')}
            className={`flex flex-col items-center justify-center min-h-[44px] gap-1 transition-colors ${
              activePage === 'history'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <History className="w-5 h-5" />
            <span className="text-[10px]">Activity</span>
          </button>

          {/* Center Action: Prominent (+) Quick Add Trigger */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => openQuickAdd('expense')}
              className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-lg hover:shadow-xl active:scale-95 transition-all -mt-4 border-2 border-white dark:border-slate-900"
              aria-label="Record Expense or Income"
            >
              <Plus className="w-6 h-6 stroke-[2.5]" />
            </button>
          </div>

          {/* Tab 4: Vault */}
          <button
            type="button"
            onClick={() => handleNavigate('vault')}
            className={`flex flex-col items-center justify-center min-h-[44px] gap-1 transition-colors ${
              activePage === 'vault'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-5 h-5" />
            <span className="text-[10px]">Vault</span>
          </button>

          {/* Tab 5: Analytics */}
          <button
            type="button"
            onClick={() => handleNavigate('reports')}
            className={`flex flex-col items-center justify-center min-h-[44px] gap-1 transition-colors ${
              activePage === 'reports'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-400 dark:text-slate-500 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            <BarChart3 className="w-5 h-5" />
            <span className="text-[10px]">Reports</span>
          </button>
        </div>
      </nav>
    </div>
  );
}
