import { useEffect, useRef } from 'react';

export type AppNavPage =
  | 'dashboard'
  | 'history'
  | 'vault'
  | 'reports'
  | 'banks'
  | 'categories';

export type VaultSubTab =
  | 'accounts'
  | 'cards'
  | 'categories'
  | 'budgets'
  | 'transfers'
  | 'trackers'
  | 'splits'
  | 'recurring';

export interface AppRouteState {
  page: AppNavPage;
  vaultTab?: VaultSubTab;
  cardId?: number | 'all';
  bankId?: number;
  categoryId?: number;
  monthFilter?: string;
  isRoot?: boolean;
}

interface InternalHistoryState extends AppRouteState {
  mmOverlay?: string;
}

interface OverlayEntry {
  id: string;
  onBack: () => void;
}

type RoutePopListener = (state: AppRouteState | null) => void;

let nextOverlaySeq = 0;
const overlayStack: OverlayEntry[] = [];
const poppedByUserIds = new Set<string>();
const routeListeners = new Set<RoutePopListener>();

let pendingBackCount = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let ignoreNextPopCount = 0;
let listenerAttached = false;

function ensureGlobalPopListener() {
  if (listenerAttached || typeof window === 'undefined') return;
  listenerAttached = true;
  window.addEventListener('popstate', handleWindowPopState);
}

function flushPendingBacks() {
  flushTimer = null;
  if (typeof window === 'undefined' || pendingBackCount <= 0) return;
  const steps = pendingBackCount;
  pendingBackCount = 0;
  ignoreNextPopCount += 1;
  window.history.go(-steps);
}

function scheduleBackFlush() {
  if (flushTimer !== null) return;
  flushTimer = setTimeout(flushPendingBacks, 0);
}

function handleWindowPopState(event: PopStateEvent) {
  if (ignoreNextPopCount > 0) {
    ignoreNextPopCount -= 1;
    return;
  }

  if (overlayStack.length > 0) {
    const top = overlayStack.pop()!;
    poppedByUserIds.add(top.id);
    top.onBack();
    return;
  }

  const raw = event.state as InternalHistoryState | null;
  const routeState: AppRouteState | null =
    raw && typeof raw === 'object' && typeof raw.page === 'string'
      ? {
          page: raw.page,
          vaultTab: raw.vaultTab,
          cardId: raw.cardId,
          bankId: raw.bankId,
          categoryId: raw.categoryId,
          monthFilter: raw.monthFilter,
          isRoot: raw.isRoot,
        }
      : null;

  for (const listener of routeListeners) {
    listener(routeState);
  }
}

function routesEqual(a: AppRouteState | null, b: AppRouteState): boolean {
  if (!a) return false;
  return (
    a.page === b.page &&
    (a.vaultTab || 'accounts') === (b.vaultTab || 'accounts') &&
    (a.cardId ?? undefined) === (b.cardId ?? undefined) &&
    (a.bankId ?? undefined) === (b.bankId ?? undefined) &&
    (a.monthFilter ?? undefined) === (b.monthFilter ?? undefined)
  );
}

export function initRootRouteState(initial: AppRouteState): void {
  if (typeof window === 'undefined') return;
  ensureGlobalPopListener();
  const current = window.history.state as InternalHistoryState | null;
  if (!current || typeof current.page !== 'string') {
    window.history.replaceState(
      { ...initial, isRoot: true } satisfies InternalHistoryState,
      ''
    );
  }
}

export function pushRouteState(next: AppRouteState): void {
  if (typeof window === 'undefined') return;
  ensureGlobalPopListener();

  const payload: InternalHistoryState = {
    page: next.page,
    vaultTab: next.vaultTab,
    cardId: next.cardId,
    bankId: next.bankId,
    categoryId: next.categoryId,
  };

  if (pendingBackCount > 0) {
    pendingBackCount -= 1;
    window.history.replaceState(payload, '');
    return;
  }

  const current = window.history.state as InternalHistoryState | null;
  if (current && !current.mmOverlay && routesEqual(current, payload)) {
    return;
  }

  window.history.pushState(payload, '');
}

export function subscribeRoutePop(listener: RoutePopListener): () => void {
  if (typeof window !== 'undefined') {
    ensureGlobalPopListener();
  }
  routeListeners.add(listener);
  return () => {
    routeListeners.delete(listener);
  };
}

/**
 * Call right before closing a modal/sheet to transition straight into another route
 * (e.g. clicking "Activity" inside AccountTransactionsSheet) so the overlay's history
 * slot is replaced smoothly instead of racing history.back() + pushState().
 */
export function registerOverlayManualPush(id: string, onBack: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  ensureGlobalPopListener();

  overlayStack.push({ id, onBack });
  const baseState = (window.history.state as InternalHistoryState | null) || {
    page: 'dashboard',
    vaultTab: 'accounts',
  };

  if (pendingBackCount > 0) {
    pendingBackCount -= 1;
    window.history.replaceState({ ...baseState, mmOverlay: id }, '');
  } else {
    window.history.pushState({ ...baseState, mmOverlay: id }, '');
  }

  return () => {
    if (poppedByUserIds.has(id)) {
      poppedByUserIds.delete(id);
      return;
    }

    const idx = overlayStack.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      overlayStack.splice(idx, 1);
      pendingBackCount += 1;
      scheduleBackFlush();
    }
  };
}

/**
 * Registers an open modal, bottom sheet, or dropdown picker with the Android / browser
 * back stack in LIFO order. Back gesture closes only the topmost open overlay.
 */
export function useBackHandler(isOpen: boolean, onBack: () => void): void {
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;

  useEffect(() => {
    if (!isOpen) return;
    const id = `ov-${++nextOverlaySeq}`;
    return registerOverlayManualPush(id, () => onBackRef.current());
  }, [isOpen]);
}

export function hasOpenOverlay(): boolean {
  return overlayStack.length > 0;
}

/** Testing helper: resets module state between isolated unit tests. */
export function _resetBackNavForTest(): void {
  overlayStack.length = 0;
  poppedByUserIds.clear();
  routeListeners.clear();
  pendingBackCount = 0;
  ignoreNextPopCount = 0;
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  listenerAttached = false;
}
