import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Building2,
  History,
  BarChart3,
  Plus,
  LogOut,
  User,
  Sun,
  Moon,
  WifiOff,
  RefreshCw,
  CloudUpload,
  AlertCircle,
  Trash2,
  X,
} from 'lucide-react';
import type { AuthUser, BootstrapData, NavPage, RecurringBill, UnifiedTransaction } from './types';
import {
  apiFetch,
  formatINR,
  getAuthToken,
  roundMoney,
  setAuthToken,
  setUnauthorizedHandler,
} from './lib/format';
import { useTheme } from './lib/theme';
import {
  initRootRouteState,
  pushRouteState,
  subscribeRoutePop,
  useBackHandler,
  hasOpenOverlay,
  type VaultSubTab,
} from './lib/backNav';
import { hapticLight } from './lib/haptics';
import { applyAppUpdateAndReload, checkForAppUpdate } from './lib/pwaUpdate';
import { AppLogo } from './components/AppLogo';
import { BottomSheetModal } from './components/BottomSheetModal';
import { DashboardView } from './components/DashboardView';

const AuthScreen = lazy(() =>
  import('./components/AuthScreen').then((m) => ({ default: m.AuthScreen }))
);
const VaultView = lazy(() =>
  import('./components/VaultView').then((m) => ({ default: m.VaultView }))
);
const TransactionHistoryView = lazy(() =>
  import('./components/TransactionHistoryView').then((m) => ({ default: m.TransactionHistoryView }))
);
const MonthlyReportsView = lazy(() =>
  import('./components/MonthlyReportsView').then((m) => ({ default: m.MonthlyReportsView }))
);
const QuickAddModal = lazy(() =>
  import('./components/QuickAddModal').then((m) => ({ default: m.QuickAddModal }))
);
const UserSettingsModal = lazy(() =>
  import('./components/UserSettingsModal').then((m) => ({ default: m.UserSettingsModal }))
);
const InitialBankSetup = lazy(() =>
  import('./components/InitialBankSetup').then((m) => ({ default: m.InitialBankSetup }))
);
const BankAccountsView = lazy(() =>
  import('./components/BankAccountsView').then((m) => ({ default: m.BankAccountsView }))
);
const CategoriesView = lazy(() =>
  import('./components/CategoriesView').then((m) => ({ default: m.CategoriesView }))
);
import {
  clearAllOfflineData,
  saveOfflineBootstrap,
  getOfflineBootstrap,
  saveOfflineTransactions,
} from './lib/offlineDb';
import {
  clearAllAppCaches,
  getCachedBootstrapMonth,
  getCachedSplits,
  getCachedTransactions,
  getInFlightSplitsFetch,
  getInFlightTransactionsFetch,
  invalidateDataCaches,
  setCachedBootstrapMonth,
  setCachedSplits,
  setCachedTransactions,
  setCachedTransfers,
  setInFlightSplitsFetch,
  setInFlightTransactionsFetch,
  type SplitsCacheData,
} from './lib/cache';
import { syncManager, useNetworkSync } from './lib/syncWorker';

const WidgetQuickAiView = lazy(() =>
  import('./components/WidgetQuickAiView').then((m) => ({ default: m.WidgetQuickAiView }))
);
const ConfirmRecurringBillSheet = lazy(() =>
  import('./components/ConfirmRecurringBillSheet').then((m) => ({
    default: m.ConfirmRecurringBillSheet,
  }))
);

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
  const { theme, resolvedTheme, toggleTheme } = useTheme();

  const [authStatus, setAuthStatus] = useState<{
    checked: boolean;
    hasUsers: boolean;
    hasLegacyData: boolean;
  }>({ checked: true, hasUsers: false, hasLegacyData: false });

  const [token, setToken] = useState<string | null>(() => getAuthToken());
  const [bootstrap, setBootstrap] = useState<BootstrapData | null>(() => {
    try {
      const raw = localStorage.getItem('mm_bootstrap_cache');
      const parsed: BootstrapData | null = raw ? JSON.parse(raw) : null;
      if (parsed?.user?.id && parsed.transfers) {
        setCachedTransfers(parsed.user.id, parsed.transfers);
      }
      return parsed;
    } catch {
      return null;
    }
  });
  const [currentUser, setCurrentUser] = useState<AuthUser | null>(() => bootstrap?.user || null);
  // Only block UI if user has a token AND no cached bootstrap yet
  const [validatingSession, setValidatingSession] = useState<boolean>(
    () => Boolean(getAuthToken()) && !bootstrap
  );

  const [loading, setLoading] = useState<boolean>(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activePage, setActivePage] = useState<NavPage>('dashboard');
  const [preselectedCategoryId, setPreselectedCategoryId] = useState<number | undefined>(
    undefined
  );
  const [preselectedTrackerId, setPreselectedTrackerId] = useState<number | null>(null);
  const [vaultTrackerId, setVaultTrackerId] = useState<number | null>(null);
  const [vaultInitialTab, setVaultInitialTab] = useState<VaultSubTab>('accounts');
  const [confirmingRecurringBill, setConfirmingRecurringBill] = useState<RecurringBill | null>(null);
  const [pendingConfirmBillId, setPendingConfirmBillId] = useState<number | null>(() => {
    const raw = new URLSearchParams(window.location.search).get('confirmBillId');
    const parsed = raw ? Number(raw) : 0;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  });

  // Quick Add Modal state
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickAddTab, setQuickAddTab] = useState<'expense' | 'income' | 'ai' | 'transfer'>('expense');

  // User Settings & Sync Queue Modal state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  // Pull-to-Refresh & Edge-Safe Horizontal Tab Swipe state
  const [pullDist, setPullDist] = useState(0);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const mainGestureRef = useRef<{
    active: boolean;
    mode: 'none' | 'pull' | 'tab';
    startX: number;
    startY: number;
    startTime: number;
    lastX: number;
    lastY: number;
    edgeZone: boolean;
    insideHorizontalScroll: boolean;
  }>({
    active: false,
    mode: 'none',
    startX: 0,
    startY: 0,
    startTime: 0,
    lastX: 0,
    lastY: 0,
    edgeZone: false,
    insideHorizontalScroll: false,
  });

  // Android / browser hardware & gesture back-stack for App-level modals
  useBackHandler(Boolean(bootstrap && quickAddOpen), () => setQuickAddOpen(false));
  useBackHandler(Boolean(confirmingRecurringBill), () => setConfirmingRecurringBill(null));
  useBackHandler(syncModalOpen, () => setSyncModalOpen(false));
  useBackHandler(settingsOpen, () => setSettingsOpen(false));

  // Standalone Widget Mode for fast mobile quick notes
  const [widgetMode, setWidgetMode] = useState<boolean>(() => {
    const path = window.location.pathname;
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    if (action === 'expense' || action === 'income') return false;
    return path === '/widget' || params.get('widget') === 'true' || action === 'ai';
  });

  const [sharedText] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('text') || params.get('title') || '';
  });

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    if (action === 'expense') {
      setQuickAddTab('expense');
      setQuickAddOpen(true);
    } else if (action === 'income') {
      setQuickAddTab('income');
      setQuickAddOpen(true);
    }
  }, []);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'NOTIFICATION_NAVIGATE' || typeof event.data.url !== 'string') {
        return;
      }
      try {
        const parsedUrl = new URL(event.data.url, window.location.origin);
        const rawBillId = parsedUrl.searchParams.get('confirmBillId');
        const billId = rawBillId ? Number(rawBillId) : 0;
        if (Number.isInteger(billId) && billId > 0) {
          setActivePage('dashboard');
          setPendingConfirmBillId(billId);
        }
      } catch {
        // Ignore malformed notification URL
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, []);

  useEffect(() => {
    if (!pendingConfirmBillId || !bootstrap?.recurringBills) return;
    const match = bootstrap.recurringBills.find((b) => b.id === pendingConfirmBillId);
    if (match) {
      setConfirmingRecurringBill(match);
    }
    setPendingConfirmBillId(null);
    const url = new URL(window.location.href);
    if (url.searchParams.has('confirmBillId')) {
      url.searchParams.delete('confirmBillId');
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  }, [pendingConfirmBillId, bootstrap?.recurringBills]);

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

  const [selectedDashboardMonth, setSelectedDashboardMonth] = useState<string>(
    () => bootstrap?.periodSummary?.selectedMonth || ''
  );

  const bootstrapRef = useRef<BootstrapData | null>(bootstrap);
  bootstrapRef.current = bootstrap;
  const selectedDashboardMonthRef = useRef<string>(selectedDashboardMonth);
  selectedDashboardMonthRef.current = selectedDashboardMonth;

  const applyBootstrapData = useCallback((data: BootstrapData) => {
    setBootstrap(data);
    bootstrapRef.current = data;
    if (data.user) {
      setCurrentUser(data.user);
      if (data.periodSummary?.selectedMonth) {
        setCachedBootstrapMonth(data.user.id, data.periodSummary.selectedMonth, data);
      }
      if (data.transfers) {
        setCachedTransfers(data.user.id, data.transfers);
      }
    }
    if (data.periodSummary) {
      setSelectedDashboardMonth(data.periodSummary.selectedMonth);
      selectedDashboardMonthRef.current = data.periodSummary.selectedMonth;
    }
    try {
      localStorage.setItem('mm_bootstrap_cache', JSON.stringify(data));
    } catch {
      // ignore
    }
    void saveOfflineBootstrap(data);
  }, []);

  const clearSession = useCallback(() => {
    setAuthToken(null);
    setToken(null);
    setCurrentUser(null);
    setBootstrap(null);
    bootstrapRef.current = null;
    setSelectedDashboardMonth('');
    selectedDashboardMonthRef.current = '';
    clearAllAppCaches();
    void clearAllOfflineData().then(() => syncManager.updatePendingCount());
    setSyncModalOpen(false);
    setLoadError(null);
    setQuickAddOpen(false);
    setValidatingSession(false);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(clearSession);
    return () => setUnauthorizedHandler(null);
  }, [clearSession]);

  const loadBootstrap = useCallback(async (monthParam?: string, silent = false): Promise<void> => {
    const currentBootstrap = bootstrapRef.current;
    const m = monthParam !== undefined ? monthParam : selectedDashboardMonthRef.current;
    const userId = currentBootstrap?.user?.id;

    // If switching months and we already have a cached copy for that month, apply immediately
    if (monthParam !== undefined && userId) {
      const monthCached = getCachedBootstrapMonth(userId, monthParam);
      if (monthCached) {
        setBootstrap(monthCached);
        bootstrapRef.current = monthCached;
        if (monthCached.periodSummary) {
          setSelectedDashboardMonth(monthCached.periodSummary.selectedMonth);
          selectedDashboardMonthRef.current = monthCached.periodSummary.selectedMonth;
        }
      }
    } else if (monthParam === undefined && currentBootstrap) {
      // Mutation refresh: invalidate derived caches so Activity/Analytics stay fresh
      invalidateDataCaches();
    }

    if (!silent && !bootstrapRef.current) {
      setLoading(true);
    }
    try {
      setLoadError(null);
      const qs = m ? `?month=${encodeURIComponent(m)}` : '';
      const data = await apiFetch<BootstrapData>(`/api/bootstrap${qs}`);
      applyBootstrapData(data);
    } catch (err) {
      // If network fetch fails (e.g. offline), try to load from offline IndexedDB storage
      const cached = await getOfflineBootstrap();
      if (cached) {
        setBootstrap(cached);
        bootstrapRef.current = cached;
        if (cached.user) setCurrentUser((prev) => prev || cached.user);
        if (cached.periodSummary && !selectedDashboardMonthRef.current) {
          setSelectedDashboardMonth(cached.periodSummary.selectedMonth);
          selectedDashboardMonthRef.current = cached.periodSummary.selectedMonth;
        }
        setLoadError(null);
        return;
      }

      // If we don't have IndexedDB cache, check if we already have bootstrap in memory or localStorage
      if (bootstrapRef.current) {
        setLoadError(null);
        return;
      }

      // Only show fatal connection error if we truly have NO cached data to display
      setLoadError(
        err instanceof Error ? err.message : 'Unable to connect to database.'
      );
      throw err;
    } finally {
      setLoading(false);
    }
  }, [applyBootstrapData]);

  const handleMutationRefresh = useCallback(async (): Promise<void> => {
    invalidateDataCaches();
    setRefreshNonce((n) => n + 1);
    await loadBootstrap(undefined, true);
  }, [loadBootstrap]);

  // 0ms Cash Flow period switch using cached transactions (or lightweight /api/period-summary fallback)
  const switchDashboardMonth = useCallback(
    async (monthParam: string): Promise<void> => {
      const current = bootstrapRef.current;
      const userId = current?.user?.id;
      if (!current || !userId) {
        await loadBootstrap(monthParam);
        return;
      }

      setSelectedDashboardMonth(monthParam);
      selectedDashboardMonthRef.current = monthParam;

      const monthCached = getCachedBootstrapMonth(userId, monthParam);
      if (monthCached) {
        setBootstrap(monthCached);
        bootstrapRef.current = monthCached;
        return;
      }

      const fullTxCache = getCachedTransactions(userId);
      if (fullTxCache) {
        const isAll = monthParam === 'all';
        const periodTxs = fullTxCache.transactions.filter((tx) => isAll || tx.month === monthParam);
        let periodIncome = 0;
        let periodExpenses = 0;
        const catTotals = new Map<number, number>();
        let ccMonthSpent = 0;
        const targetCcMonth = isAll ? new Date().toISOString().slice(0, 7) : monthParam;

        for (const tx of fullTxCache.transactions) {
          if (isAll || tx.month === monthParam) {
            if (tx.tx_type === 'income') {
              periodIncome = roundMoney(periodIncome + Number(tx.amount || 0));
            } else if (tx.tx_type === 'expense') {
              const pers = Number(tx.personal_amount ?? tx.amount ?? 0);
              periodExpenses = roundMoney(periodExpenses + pers);
              if (tx.category_id) {
                catTotals.set(tx.category_id, roundMoney((catTotals.get(tx.category_id) || 0) + pers));
              }
            }
          }
          if (tx.tx_type === 'expense' && tx.credit_card_id && tx.month === targetCcMonth) {
            ccMonthSpent = roundMoney(ccMonthSpent + Number(tx.amount || 0));
          }
        }

        const periodNet = roundMoney(periodIncome - periodExpenses);
        const savingsRate =
          periodIncome > 0 ? Math.round(((periodIncome - periodExpenses) / periodIncome) * 100) : 0;

        const nextData: BootstrapData = {
          ...current,
          categories: current.categories.map((c) => ({
            ...c,
            spent_in_period: isAll ? c.spent_amount : catTotals.get(c.id) || 0,
          })),
          creditCardSummary: current.creditCardSummary
            ? {
                ...current.creditCardSummary,
                overallMonthSpent: ccMonthSpent,
                overallBudgetRemaining: roundMoney(
                  current.creditCardSummary.overallMonthlyBudget - ccMonthSpent
                ),
                overallBudgetPct:
                  current.creditCardSummary.overallMonthlyBudget > 0
                    ? Math.round((ccMonthSpent / current.creditCardSummary.overallMonthlyBudget) * 100)
                    : 0,
              }
            : undefined,
          periodSummary: {
            selectedMonth: monthParam,
            availableMonths: current.periodSummary?.availableMonths || fullTxCache.months || [],
            periodIncome,
            periodExpenses,
            periodNet,
            savingsRate,
          },
          recentTransactions: periodTxs.slice(0, 15),
        };
        setCachedBootstrapMonth(userId, monthParam, nextData);
        setBootstrap(nextData);
        bootstrapRef.current = nextData;
        return;
      }

      try {
        const res = await apiFetch<{
          selectedMonth: string;
          periodIncome: number;
          periodExpenses: number;
          periodNet: number;
          savingsRate: number;
          categoryTotals: Record<number, number>;
        }>(`/api/period-summary?month=${encodeURIComponent(monthParam)}`);
        const latest = bootstrapRef.current;
        if (!latest || selectedDashboardMonthRef.current !== monthParam) return;
        const isAll = res.selectedMonth === 'all';
        const nextData: BootstrapData = {
          ...latest,
          categories: latest.categories.map((c) => ({
            ...c,
            spent_in_period: isAll ? c.spent_amount : res.categoryTotals[c.id] || 0,
          })),
          periodSummary: {
            selectedMonth: res.selectedMonth,
            availableMonths: latest.periodSummary?.availableMonths || [],
            periodIncome: res.periodIncome,
            periodExpenses: res.periodExpenses,
            periodNet: res.periodNet,
            savingsRate: res.savingsRate,
          },
        };
        setCachedBootstrapMonth(userId, res.selectedMonth, nextData);
        setBootstrap(nextData);
        bootstrapRef.current = nextData;
      } catch {
        await loadBootstrap(monthParam, true);
      }
    },
    [loadBootstrap]
  );

  // Background Network Sync & Offline Status
  const {
    isOnline,
    isSyncing,
    pendingCount,
    pendingItems,
    lastError: syncError,
    syncNow,
    discardSyncItem,
    discardAllSyncItems,
  } = useNetworkSync(handleMutationRefresh);

  const handleSyncButtonClick = async () => {
    await syncNow();
    const status = syncManager.getStatus();
    if (status.pendingCount > 0) {
      setSyncModalOpen(true);
    }
  };

  useEffect(() => {
    let isMounted = true;
    const init = async () => {
      try {
        const savedToken = getAuthToken();
        if (savedToken) {
          if (!bootstrapRef.current) {
            const cached = await getOfflineBootstrap();
            if (cached && isMounted) {
              setBootstrap(cached);
              bootstrapRef.current = cached;
              if (cached.user) setCurrentUser(cached.user);
              if (cached.periodSummary) {
                setSelectedDashboardMonth(cached.periodSummary.selectedMonth);
                selectedDashboardMonthRef.current = cached.periodSummary.selectedMonth;
              }
              setValidatingSession(false);
            }
          }
          try {
            await loadBootstrap(undefined, Boolean(bootstrapRef.current));
          } catch (err) {
            console.warn('Initial bootstrap fetch failed (offline or network error):', err);
          }
        }
      } finally {
        if (isMounted) {
          setValidatingSession(false);
        }
      }
    };
    void init();
    return () => {
      isMounted = false;
    };
  }, [loadBootstrap]);

  // Idle prefetch of full transaction history & splits so Activity/Vault tabs are 0ms on first click
  useEffect(() => {
    const userId = bootstrap?.user?.id;
    if (!token || !userId || bootstrap?.needsSetup || widgetMode || !isOnline) return;
    const txReady = Boolean(getCachedTransactions(userId) || getInFlightTransactionsFetch(userId));
    const splitsReady = Boolean(getCachedSplits(userId) || getInFlightSplitsFetch(userId));
    if (txReady && splitsReady) return;

    const prefetch = () => {
      if (!getCachedTransactions(userId) && !getInFlightTransactionsFetch(userId)) {
        const p = apiFetch<{ transactions: UnifiedTransaction[]; months: string[] }>(
          '/api/transactions?type=all&month=all'
        )
          .then((res) => {
            setCachedTransactions(userId, res.transactions, res.months);
            void saveOfflineTransactions(res.transactions);
            return res;
          })
          .catch(() => ({ transactions: [], months: [] }))
          .finally(() => {
            setInFlightTransactionsFetch(userId, null);
          });
        setInFlightTransactionsFetch(userId, p);
      }

      if (!getCachedSplits(userId) && !getInFlightSplitsFetch(userId)) {
        const sp = apiFetch<SplitsCacheData>('/api/splits')
          .then((res) => {
            setCachedSplits(userId, res);
            return res;
          })
          .catch(
            (): SplitsCacheData => ({
              summary: {
                totalReceivablePending: 0,
                totalPayablePending: 0,
                netBalance: 0,
                peopleCount: 0,
              },
              people: [],
              items: [],
              settlements: [],
            })
          )
          .finally(() => {
            setInFlightSplitsFetch(userId, null);
          });
        setInFlightSplitsFetch(userId, sp);
      }
    };

    const timer = window.setTimeout(() => {
      prefetch();
      // Warm lazy route & modal chunks during idle
      void import('./components/VaultView');
      void import('./components/TransactionHistoryView');
      void import('./components/MonthlyReportsView');
      void import('./components/QuickAddModal');
    }, 20);
    return () => window.clearTimeout(timer);
  }, [token, bootstrap, widgetMode, isOnline]);

  const handleAuthenticated = useCallback(
    (nextToken: string, user: AuthUser, preloadedBootstrap?: BootstrapData) => {
      clearAllAppCaches();
      setAuthToken(nextToken);
      setToken(nextToken);
      setCurrentUser(user);
      setActivePage('dashboard');
      setValidatingSession(false);
      if (preloadedBootstrap) {
        applyBootstrapData(preloadedBootstrap);
      } else {
        void loadBootstrap(undefined, false);
      }
    },
    [applyBootstrapData, loadBootstrap]
  );

  const handleSignOut = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear session regardless
    } finally {
      clearSession();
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
      const nextVaultTab = page === 'categories' ? 'categories' : 'accounts';
      setVaultInitialTab(nextVaultTab);
      setActivePage('vault');
      pushRouteState({ page: 'vault', vaultTab: nextVaultTab });
      return;
    }
    if (page === 'vault') {
      setVaultInitialTab('accounts');
    }
    setPreselectedCategoryId(categoryId);
    setActivePage(page);
    pushRouteState({
      page,
      vaultTab: page === 'vault' ? 'accounts' : undefined,
      categoryId,
    });
  };

  useEffect(() => {
    if (widgetMode) return;
    initRootRouteState({ page: 'dashboard', vaultTab: 'accounts', isRoot: true });
    return subscribeRoutePop((route) => {
      if (!route) {
        setActivePage('dashboard');
        setVaultInitialTab('accounts');
        setPreselectedCategoryId(undefined);
        return;
      }
      setActivePage(route.page);
      setVaultInitialTab(route.vaultTab ?? 'accounts');
      setPreselectedCategoryId(route.categoryId);
    });
  }, [widgetMode]);

  const SWIPE_TABS: NavPage[] = ['dashboard', 'history', 'vault', 'reports'];

  const hasHorizontalScrollerAncestor = (target: HTMLElement | null, boundary: HTMLElement | null) => {
    let cur = target;
    while (cur && cur !== boundary) {
      const tag = cur.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      const style = window.getComputedStyle(cur);
      if (
        (style.overflowX === 'auto' || style.overflowX === 'scroll') &&
        cur.scrollWidth > cur.clientWidth + 6
      ) {
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  };

  const handleMainTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1 || hasOpenOverlay() || pullRefreshing) {
      mainGestureRef.current.active = false;
      return;
    }
    const touch = e.touches[0];
    const vw = typeof window !== 'undefined' ? window.innerWidth : 400;
    // Preserve 32px left/right edge zone exclusively for Android system Back gesture
    const edgeZone = touch.clientX <= 32 || touch.clientX >= vw - 32;
    const insideHorizontalScroll = hasHorizontalScrollerAncestor(
      e.target as HTMLElement | null,
      e.currentTarget
    );

    mainGestureRef.current = {
      active: true,
      mode: 'none',
      startX: touch.clientX,
      startY: touch.clientY,
      startTime: performance.now(),
      lastX: touch.clientX,
      lastY: touch.clientY,
      edgeZone,
      insideHorizontalScroll,
    };
  };

  const handleMainTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = mainGestureRef.current;
    if (!g.active || e.touches.length !== 1 || hasOpenOverlay()) return;

    const touch = e.touches[0];
    g.lastX = touch.clientX;
    g.lastY = touch.clientY;
    const dx = touch.clientX - g.startX;
    const dy = touch.clientY - g.startY;

    if (g.mode === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dx) > Math.abs(dy) * 1.35) {
        if (g.edgeZone || g.insideHorizontalScroll) {
          g.active = false;
          return;
        }
        g.mode = 'tab';
      } else if (dy > 0 && window.scrollY <= 2) {
        g.mode = 'pull';
      } else {
        g.active = false;
        return;
      }
    }

    if (g.mode === 'pull') {
      if (window.scrollY > 2 || dy <= 0) {
        setPullDist(0);
        return;
      }
      const damped = Math.min(84, Math.round(dy * 0.42));
      setPullDist(damped);
    }
  };

  const handleMainTouchEnd = async () => {
    const g = mainGestureRef.current;
    if (!g.active) return;
    g.active = false;

    if (g.mode === 'pull') {
      const reached = pullDist >= 54;
      if (reached && !pullRefreshing) {
        hapticLight();
        setPullRefreshing(true);
        setPullDist(48);
        try {
          const [, updateStatus] = await Promise.all([
            loadBootstrap(undefined, true),
            checkForAppUpdate(),
          ]);
          setRefreshNonce((n) => n + 1);
          if (updateStatus.updateAvailable) {
            await applyAppUpdateAndReload();
            return;
          }
        } finally {
          setPullRefreshing(false);
          setPullDist(0);
        }
      } else {
        setPullDist(0);
      }
      return;
    }

    if (g.mode === 'tab' && !g.edgeZone && !g.insideHorizontalScroll) {
      const dx = g.lastX - g.startX;
      const elapsed = Math.max(1, performance.now() - g.startTime);
      const velocity = Math.abs(dx) / elapsed;
      if (Math.abs(dx) >= 72 && (velocity >= 0.28 || Math.abs(dx) >= 120)) {
        const curIdx = SWIPE_TABS.indexOf(activePage);
        if (curIdx !== -1) {
          const nextIdx = dx < 0 ? curIdx + 1 : curIdx - 1;
          if (nextIdx >= 0 && nextIdx < SWIPE_TABS.length) {
            hapticLight();
            handleNavigate(SWIPE_TABS[nextIdx]);
          }
        }
      }
    }
  };

  const openQuickAdd = (tab: 'expense' | 'income' | 'ai' | 'transfer' = 'ai') => {
    setQuickAddTab(tab);
    setQuickAddOpen(true);
  };

  if (!authStatus.checked || validatingSession) {
    return (
      <div className="min-h-screen bg-[#f3f0e8] dark:bg-[#090d16] flex items-center justify-center p-6 text-slate-600 dark:text-slate-400">
        <div className="text-sm">Connecting to Money Manager...</div>
      </div>
    );
  }

  if (!token) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#f3f0e8] dark:bg-[#090d16] flex items-center justify-center p-6 text-slate-600 dark:text-slate-400">
            <div className="text-sm">Loading Sign In...</div>
          </div>
        }
      >
        <AuthScreen
          hasUsers={authStatus.hasUsers}
          hasLegacyData={authStatus.hasLegacyData}
          onAuthenticated={handleAuthenticated}
        />
      </Suspense>
    );
  }

  if (loading && !bootstrap) {
    return (
      <div className="min-h-screen bg-[#f3f0e8] dark:bg-[#090d16] flex items-center justify-center p-6 text-slate-600 dark:text-slate-400">
        <div className="text-sm">Loading Money Manager...</div>
      </div>
    );
  }

  if (loadError || !bootstrap) {
    return (
      <div className="min-h-screen bg-[#f3f0e8] dark:bg-[#090d16] flex items-center justify-center p-6">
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
              className="px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-300 bg-[#fcfbf8] dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-xl"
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
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#f3f0e8] dark:bg-[#090d16] flex items-center justify-center p-6 text-slate-600 dark:text-slate-400">
            <div className="text-sm">Loading Setup...</div>
          </div>
        }
      >
        <InitialBankSetup
          username={currentUser?.username}
          onSignOut={handleSignOut}
          onComplete={loadBootstrap}
        />
      </Suspense>
    );
  }

  if (widgetMode) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-[#f3f0e8] dark:bg-[#090d16] flex items-center justify-center p-6 text-slate-600 dark:text-slate-400">
            <div className="text-sm">Loading AI Widget...</div>
          </div>
        }
      >
        <WidgetQuickAiView
          initialText={sharedText}
          autoParse={Boolean(sharedText)}
          onOpenFullApp={() => {
            setWidgetMode(false);
            window.history.replaceState({}, '', '/');
            void loadBootstrap();
          }}
        />
      </Suspense>
    );
  }

  const activeNavLabel =
    PRIMARY_NAV_ITEMS.find((n) => n.id === activePage)?.label ??
    (activePage === 'vault' ? 'Vault' : 'Dashboard');

  const userDisplay = currentUser?.display_name?.trim() || currentUser?.username || 'User';

  return (
    <div className="min-h-screen bg-[#f3f0e8] dark:bg-[#090d16] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:shrink-0 border-r border-[#d9d2c5] dark:border-slate-800/80 bg-[#f6f3ec] dark:bg-slate-900/60 backdrop-blur-md">
        {/* Brand header */}
        <div className="h-16 px-5 border-b border-[#d9d2c5] dark:border-slate-800/80 flex items-center justify-between">
          <AppLogo size="sm" />
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 rounded-xl hover:bg-[#e8e3d8]/80 dark:hover:bg-slate-800 transition-colors"
            title="Toggle Theme"
          >
            {resolvedTheme === 'dark' ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-slate-700" />
            )}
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
                    ? 'bg-blue-100/80 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400 shadow-xs font-bold'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-[#f3f0e8] dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? 'text-blue-700 dark:text-blue-400' : 'text-slate-500 dark:text-slate-500'
                  }`}
                />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        {/* Sidebar Footer */}
        <div className="p-4 border-t border-[#d9d2c5] dark:border-slate-800/80 space-y-3">
          <div className="p-3 bg-[#f3f0e8] dark:bg-slate-800/60 rounded-xl border border-[#d9d2c5] dark:border-slate-800">
            <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">Total Bank Balance</div>
            <div className="mt-0.5 text-base font-extrabold text-blue-700 dark:text-blue-400 font-mono-num">
              {formatINR(bootstrap.totals.totalBankBalance)}
            </div>
          </div>

          <div className="pt-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="flex items-center gap-2 min-w-0 text-left p-1.5 -ml-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex-1"
              title="User Profile & Settings"
            >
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
                  {currentUser?.email || `@${currentUser?.username}`}
                </div>
              </div>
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
      </aside>

      {/* Main View Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Clean, Minimal Top Header Bar */}
        <header className="min-h-14 lg:min-h-16 pt-safe px-4 sm:px-6 lg:px-8 border-b border-[#d9d2c5] dark:border-white/[0.06] bg-[#f3f0e8]/92 dark:bg-[#090d16]/85 backdrop-blur-xl flex items-center justify-between gap-3 shrink-0 sticky top-0 z-30">
          <div className="flex items-center gap-2.5 min-w-0">
            {activePage === 'dashboard' && (
              <div className="lg:hidden shrink-0">
                <AppLogo size="sm" showText={false} />
              </div>
            )}
            <h1 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white tracking-tight truncate">
              {activePage === 'dashboard' ? (
                <span className="lg:hidden">Money Manager</span>
              ) : null}
              <span className={activePage === 'dashboard' ? 'hidden lg:inline' : ''}>
                {activeNavLabel}
              </span>
            </h1>
          </div>

          {/* Minimal Header Actions: Offline Status & Profile */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isOnline ? (
              <button
                type="button"
                onClick={() => {
                  if (pendingCount > 0) setSyncModalOpen(true);
                }}
                className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 shadow-xs active:scale-95 transition-all"
                title={pendingCount > 0 ? `${pendingCount} transaction(s) pending sync — tap to view` : 'Offline Mode'}
              >
                <WifiOff className="w-3 h-3 text-amber-600 dark:text-amber-400" />
                <span className="hidden xs:inline">Offline</span>
                {pendingCount > 0 && <span className="font-mono-num">({pendingCount})</span>}
              </button>
            ) : isSyncing ? (
              <div className="flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800 animate-pulse shadow-xs">
                <RefreshCw className="w-3 h-3 animate-spin text-blue-600" />
                <span className="hidden xs:inline">Syncing...</span>
              </div>
            ) : pendingCount > 0 ? (
              <button
                type="button"
                onClick={() => void handleSyncButtonClick()}
                className={`flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors shadow-xs active:scale-95 ${
                  syncError
                    ? 'bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-200'
                    : 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-200'
                }`}
                title={syncError ? `Sync issue: ${syncError}` : 'Click to sync pending transactions now'}
              >
                <CloudUpload className={`w-3 h-3 ${syncError ? 'text-rose-600 dark:text-rose-400' : 'text-indigo-600 dark:text-indigo-400'}`} />
                <span className="hidden xs:inline">{syncError ? 'Retry' : 'Sync'}</span>
                <span className="font-mono-num">({pendingCount})</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="flex items-center gap-1.5 p-0.5 rounded-full hover:ring-2 hover:ring-blue-500/40 active:scale-95 transition-all focus:outline-none"
              title="User Profile & Settings"
              aria-label="User Profile & Settings"
            >
              {currentUser?.avatar_url ? (
                <img
                  src={currentUser.avatar_url}
                  alt={userDisplay}
                  className="w-7 h-7 sm:w-8 sm:h-8 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-blue-600 text-white flex items-center justify-center text-xs font-bold shrink-0">
                  {userDisplay.charAt(0).toUpperCase()}
                </div>
              )}
            </button>
          </div>
        </header>

        {/* Viewport Content (Pull-to-Refresh + Edge-Safe Tab Swipe) */}
        <main
          onTouchStart={handleMainTouchStart}
          onTouchMove={handleMainTouchMove}
          onTouchEnd={() => { void handleMainTouchEnd(); }}
          onTouchCancel={() => {
            mainGestureRef.current.active = false;
            if (!pullRefreshing) setPullDist(0);
          }}
          className="relative flex-1 p-3.5 sm:p-6 lg:p-8 pb-28 lg:pb-8 max-w-7xl w-full mx-auto"
        >
          {(pullDist > 0 || pullRefreshing) && (
            <div
              className="flex justify-center overflow-hidden transition-all duration-150 pointer-events-none"
              style={{ height: pullRefreshing ? 46 : pullDist }}
            >
              <div className="my-auto inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#fcfbf8] dark:bg-slate-800 border border-[#d9d2c5] dark:border-white/10 shadow-sm text-[11px] font-semibold text-slate-700 dark:text-slate-200">
                <RefreshCw
                  className={`w-3.5 h-3.5 text-blue-600 dark:text-blue-400 ${
                    pullRefreshing ? 'animate-spin' : ''
                  }`}
                  style={
                    !pullRefreshing
                      ? { transform: `rotate(${Math.min(360, pullDist * 4)}deg)` }
                      : undefined
                  }
                />
                <span>
                  {pullRefreshing
                    ? 'Refreshing...'
                    : pullDist >= 54
                    ? 'Release to refresh'
                    : 'Pull to refresh'}
                </span>
              </div>
            </div>
          )}
          {activePage === 'dashboard' && (
            <DashboardView
              data={bootstrap}
              onNavigate={handleNavigate}
              onOpenAiQuickExpense={() => openQuickAdd('ai')}
              onOpenCards={() => {
                setVaultInitialTab('cards');
                setActivePage('vault');
                pushRouteState({ page: 'vault', vaultTab: 'cards' });
              }}
              onOpenTrackers={(trackerId?: number) => {
                setVaultTrackerId(trackerId ?? null);
                setVaultInitialTab('trackers');
                setActivePage('vault');
                pushRouteState({ page: 'vault', vaultTab: 'trackers' });
              }}
              onOpenSplits={() => {
                setVaultInitialTab('splits');
                setActivePage('vault');
                pushRouteState({ page: 'vault', vaultTab: 'splits' });
              }}
              onOpenRecurring={() => {
                setVaultInitialTab('recurring');
                setActivePage('vault');
                pushRouteState({ page: 'vault', vaultTab: 'recurring' });
              }}
              onConfirmRecurringBill={(bill) => setConfirmingRecurringBill(bill)}
              onAddExpenseToTag={(tid) => {
                setPreselectedTrackerId(tid);
                setQuickAddTab('expense');
                setQuickAddOpen(true);
              }}
              onMonthChange={(m) => { void switchDashboardMonth(m); }}
              onRefresh={handleMutationRefresh}
            />
          )}
          <Suspense
            fallback={
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Loading view...
              </div>
            }
          >
            {activePage === 'vault' && (
              <VaultView
                userId={bootstrap.user.id}
                bankAccounts={bootstrap.bankAccounts}
                creditCards={bootstrap.creditCards ?? []}
                creditCardSummary={bootstrap.creditCardSummary}
                creditCardPayments={bootstrap.creditCardPayments ?? []}
                categories={bootstrap.categories}
                incomeCategories={bootstrap.incomeCategories}
                trackers={bootstrap.trackers ?? []}
                recurringBills={bootstrap.recurringBills ?? []}
                recurringSummary={bootstrap.recurringSummary}
                totalBankBalance={bootstrap.totals.totalBankBalance}
                initialSubTab={vaultInitialTab}
                initialTrackerId={vaultTrackerId}
                onSubTabChange={(nextTab) => {
                  setVaultInitialTab(nextTab);
                  if (nextTab !== 'trackers') setVaultTrackerId(null);
                  pushRouteState({ page: 'vault', vaultTab: nextTab });
                }}
                onRefresh={handleMutationRefresh}
                onOpenTransfer={() => openQuickAdd('transfer')}
                onAddExpenseToTracker={(tid) => {
                  setPreselectedTrackerId(tid);
                  setQuickAddTab('expense');
                  setQuickAddOpen(true);
                }}
              />
            )}
            {activePage === 'history' && (
              <TransactionHistoryView
                userId={bootstrap.user.id}
                bankAccounts={bootstrap.bankAccounts}
                creditCards={bootstrap.creditCards ?? []}
                categories={bootstrap.categories}
                trackers={bootstrap.trackers ?? []}
                splitContacts={bootstrap.splitContacts ?? []}
                refreshNonce={refreshNonce}
                onRefreshBootstrap={handleMutationRefresh}
              />
            )}
            {activePage === 'reports' && (
              <MonthlyReportsView
                userId={bootstrap.user.id}
                refreshNonce={refreshNonce}
                onRefreshBootstrap={handleMutationRefresh}
              />
            )}
            {/* Backward compatibility */}
            {activePage === 'banks' && (
              <BankAccountsView
                bankAccounts={bootstrap.bankAccounts}
                totalBankBalance={bootstrap.totals.totalBankBalance}
                onRefresh={handleMutationRefresh}
              />
            )}
            {activePage === 'categories' && (
              <CategoriesView
                categories={bootstrap.categories}
                onRefresh={handleMutationRefresh}
              />
            )}
          </Suspense>
        </main>
      </div>

      {/* Quick Add Bottom Sheet / Modal */}
      {bootstrap && quickAddOpen && (
        <Suspense fallback={null}>
          <QuickAddModal
            isOpen={quickAddOpen}
            onClose={() => {
              setQuickAddOpen(false);
              setPreselectedTrackerId(null);
            }}
            bankAccounts={bootstrap.bankAccounts}
            creditCards={bootstrap.creditCards ?? []}
            creditCardSummary={bootstrap.creditCardSummary}
            categories={bootstrap.categories}
            incomeCategories={bootstrap.incomeCategories}
            trackers={bootstrap.trackers ?? []}
            splitContacts={bootstrap.splitContacts ?? []}
            preselectedCategoryId={preselectedCategoryId}
            preselectedTrackerId={preselectedTrackerId}
            initialTab={quickAddTab}
            onSuccess={handleMutationRefresh}
          />
        </Suspense>
      )}

      {/* Minimal Mobile-First Bottom Navigation Bar */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#fcfbf8]/95 dark:bg-[#0b101b]/95 backdrop-blur-xl border-t border-[#d9d2c5] dark:border-white/[0.06] pb-safe"
      >
        <div className="grid grid-cols-5 h-[62px] items-center px-1.5">
          {/* Tab 1: Home */}
          <button
            type="button"
            onClick={() => handleNavigate('dashboard')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 gap-1 transition-all active:scale-95 touch-target ${
              activePage === 'dashboard'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {activePage === 'dashboard' && (
              <span className="absolute top-0.5 w-5 h-[2.5px] rounded-full bg-blue-600 dark:bg-blue-400" />
            )}
            <LayoutDashboard className="w-[19px] h-[19px] stroke-[2.2]" />
            <span className="text-[11px] tracking-tight leading-none">Home</span>
          </button>

          {/* Tab 2: Activity */}
          <button
            type="button"
            onClick={() => handleNavigate('history')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 gap-1 transition-all active:scale-95 touch-target ${
              activePage === 'history'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {activePage === 'history' && (
              <span className="absolute top-0.5 w-5 h-[2.5px] rounded-full bg-blue-600 dark:bg-blue-400" />
            )}
            <History className="w-[19px] h-[19px] stroke-[2.2]" />
            <span className="text-[11px] tracking-tight leading-none">Activity</span>
          </button>

          {/* Center Action: Inline Tactile (+) Quick Add Button */}
          <div className="flex items-center justify-center">
            <button
              type="button"
              onClick={() => openQuickAdd('ai')}
              className="w-11 h-11 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-500 hover:from-blue-500 hover:to-indigo-400 text-white flex items-center justify-center shadow-md shadow-blue-600/30 active:scale-90 transition-transform touch-target"
              aria-label="Add Transaction"
              title="Add Transaction"
            >
              <Plus className="w-5 h-5 stroke-[2.7]" />
            </button>
          </div>

          {/* Tab 4: Vault */}
          <button
            type="button"
            onClick={() => handleNavigate('vault')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 gap-1 transition-all active:scale-95 touch-target ${
              activePage === 'vault'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {activePage === 'vault' && (
              <span className="absolute top-0.5 w-5 h-[2.5px] rounded-full bg-blue-600 dark:bg-blue-400" />
            )}
            <Building2 className="w-[19px] h-[19px] stroke-[2.2]" />
            <span className="text-[11px] tracking-tight leading-none">Vault</span>
          </button>

          {/* Tab 5: Analytics */}
          <button
            type="button"
            onClick={() => handleNavigate('reports')}
            className={`relative flex flex-col items-center justify-center min-h-[48px] py-1 gap-1 transition-all active:scale-95 touch-target ${
              activePage === 'reports'
                ? 'text-blue-600 dark:text-blue-400 font-bold'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
            }`}
          >
            {activePage === 'reports' && (
              <span className="absolute top-0.5 w-5 h-[2.5px] rounded-full bg-blue-600 dark:bg-blue-400" />
            )}
            <BarChart3 className="w-[19px] h-[19px] stroke-[2.2]" />
            <span className="text-[11px] tracking-tight leading-none">Reports</span>
          </button>
        </div>
      </nav>

      {/* Sync Queue Modal / Bottom Sheet */}
      {syncModalOpen && (
        <BottomSheetModal
          onClose={() => setSyncModalOpen(false)}
          maxWidthClass="sm:max-w-md"
          maxHeightClass="max-h-[85dvh]"
          panelClassName="p-5 sm:p-6 pt-1 sm:pt-6 space-y-4"
          ariaLabel="Offline Sync Queue"
        >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Offline Sync Queue ({pendingCount})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {isOnline
                    ? 'Pending offline entries ready to sync to your account.'
                    : 'You are offline. Entries will sync automatically when connected.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSyncModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl"
                aria-label="Close Sync Queue"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {syncError && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{syncError}</span>
              </div>
            )}

            {pendingItems.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                All offline entries are synced.
              </div>
            ) : (
              <div className="space-y-2">
                {pendingItems.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-2xl bg-[#ede9df] dark:bg-slate-800/60 border border-[#d9d2c5] dark:border-slate-700/80 flex items-start justify-between gap-2.5 text-xs"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-bold text-slate-900 dark:text-white truncate">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5">
                        {new Date(item.createdAt).toLocaleString()}
                      </div>
                      {item.lastError && (
                        <div className="text-[11px] text-rose-600 dark:text-rose-400 mt-1">
                          Error: {item.lastError}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void discardSyncItem(item.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 dark:hover:bg-rose-950/40 shrink-0"
                      title="Discard item"
                      aria-label="Discard item"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
              {pendingItems.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    void discardAllSyncItems();
                    setSyncModalOpen(false);
                  }}
                  className="px-3 py-2 text-xs font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-xl"
                >
                  Discard All
                </button>
              ) : (
                <span />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setSyncModalOpen(false)}
                  className="px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300"
                >
                  Close
                </button>
                {pendingItems.length > 0 && isOnline && (
                  <button
                    type="button"
                    disabled={isSyncing}
                    onClick={async () => {
                      await syncNow();
                      if (syncManager.getStatus().pendingCount === 0) {
                        setSyncModalOpen(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-xl shadow-xs"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                    <span>{isSyncing ? 'Syncing...' : 'Retry Sync'}</span>
                  </button>
                )}
              </div>
            </div>
        </BottomSheetModal>
      )}

      {/* Recurring Bill Paid Confirmation Sheet (from Home or Push Notification) */}
      {confirmingRecurringBill && bootstrap && (
        <Suspense fallback={null}>
          <ConfirmRecurringBillSheet
            bill={confirmingRecurringBill}
            bankAccounts={bootstrap.bankAccounts}
            creditCards={bootstrap.creditCards ?? []}
            onClose={() => setConfirmingRecurringBill(null)}
            onSuccess={handleMutationRefresh}
          />
        </Suspense>
      )}

      {/* User Profile & Settings Modal */}
      {settingsOpen && (
        <Suspense fallback={null}>
          <UserSettingsModal
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            currentUser={currentUser}
            onSignOut={handleSignOut}
            onLaunchWidget={() => {
              setSettingsOpen(false);
              setWidgetMode(true);
            }}
          />
        </Suspense>
      )}
    </div>
  );
}
