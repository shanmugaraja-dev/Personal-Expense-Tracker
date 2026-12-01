// Background Sync Worker & Offline Network Hook
import { useState, useEffect, useCallback, useRef } from 'react';
import {
  clearSyncQueue,
  getSyncQueue,
  removeSyncItem,
  updateSyncItemError,
  type SyncQueueItem,
} from './offlineDb';
import { ApiError, apiFetch, getAuthToken, isNetworkError } from './format';

export interface SyncStatus {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  pendingItems: SyncQueueItem[];
  lastError: string | null;
  lastSyncTime: number | null;
}

type SyncListener = (status: SyncStatus) => void;

class SyncManager {
  private isOnline: boolean = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private isSyncing: boolean = false;
  private pendingItems: SyncQueueItem[] = [];
  private lastError: string | null = null;
  private lastSyncTime: number | null = null;
  private listeners: Set<SyncListener> = new Set();
  private refreshCallback: (() => Promise<void>) | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.isOnline = true;
        this.lastError = null;
        this.notify();
        void this.processQueue();
      });

      window.addEventListener('offline', () => {
        this.isOnline = false;
        this.notify();
      });

      // Check existing queue on startup and auto-sync if online with a valid session
      void this.updatePendingCount().then((count) => {
        if (count > 0 && navigator.onLine && getAuthToken()) {
          void this.processQueue();
        }
      });
    }
  }

  public registerRefreshCallback(cb: () => Promise<void>) {
    this.refreshCallback = cb;
  }

  public subscribe(listener: SyncListener): () => void {
    this.listeners.add(listener);
    listener(this.getStatus());
    return () => this.listeners.delete(listener);
  }

  public getStatus(): SyncStatus {
    return {
      isOnline: this.isOnline,
      isSyncing: this.isSyncing,
      pendingCount: this.pendingItems.length,
      pendingItems: this.pendingItems,
      lastError: this.lastError,
      lastSyncTime: this.lastSyncTime,
    };
  }

  public async updatePendingCount(): Promise<number> {
    try {
      const queue = await getSyncQueue();
      this.pendingItems = queue;
      this.notify();
      return queue.length;
    } catch {
      return 0;
    }
  }

  public async discardItem(id: string): Promise<void> {
    await removeSyncItem(id);
    this.lastError = null;
    await this.updatePendingCount();
  }

  public async discardAll(): Promise<void> {
    await clearSyncQueue();
    this.lastError = null;
    await this.updatePendingCount();
  }

  public async processQueue(manual = false): Promise<boolean> {
    if (manual && typeof navigator !== 'undefined') {
      this.isOnline = navigator.onLine;
    }
    if (!this.isOnline || this.isSyncing) return false;
    const token = getAuthToken();
    if (!token) return false;

    const queue = await getSyncQueue();
    this.pendingItems = queue;
    if (queue.length === 0) {
      this.lastError = null;
      this.notify();
      return true;
    }

    this.isSyncing = true;
    this.lastError = null;
    this.notify();

    let processedAny = false;

    try {
      for (const item of queue) {
        try {
          await apiFetch(item.endpoint, {
            method: item.method,
            body: JSON.stringify(item.body),
          });
          await removeSyncItem(item.id);
          processedAny = true;
        } catch (err: any) {
          if (err instanceof ApiError && err.status === 401) {
            this.lastError = 'Session expired. Please sign in again.';
            break;
          }

          if (isNetworkError(err)) {
            this.isOnline = false;
            this.lastError = 'No internet connection. Will retry when online.';
            break;
          }

          const msg = err instanceof Error ? err.message : 'Sync failed.';
          this.lastError = msg;
          await updateSyncItemError(item.id, msg);
        }
      }

      this.lastSyncTime = Date.now();
      if (processedAny && this.refreshCallback) {
        try {
          await this.refreshCallback();
        } catch {
          // ignore
        }
      }
    } finally {
      this.isSyncing = false;
      await this.updatePendingCount();
    }

    return processedAny;
  }

  private notify() {
    const status = this.getStatus();
    this.listeners.forEach((listener) => {
      try {
        listener(status);
      } catch {
        // ignore
      }
    });
  }
}

export const syncManager = new SyncManager();

export function useNetworkSync(onRefreshBootstrap?: () => Promise<void>) {
  const [status, setStatus] = useState<SyncStatus>(() => syncManager.getStatus());
  const refreshRef = useRef(onRefreshBootstrap);
  refreshRef.current = onRefreshBootstrap;

  useEffect(() => {
    if (refreshRef.current) {
      syncManager.registerRefreshCallback(refreshRef.current);
    }
    const unsubscribe = syncManager.subscribe((newStatus) => {
      setStatus(newStatus);
    });
    return unsubscribe;
  }, []);

  const syncNow = useCallback(async () => {
    return await syncManager.processQueue(true);
  }, []);

  const discardSyncItem = useCallback(async (id: string) => {
    await syncManager.discardItem(id);
  }, []);

  const discardAllSyncItems = useCallback(async () => {
    await syncManager.discardAll();
  }, []);

  return {
    isOnline: status.isOnline,
    isSyncing: status.isSyncing,
    pendingCount: status.pendingCount,
    pendingItems: status.pendingItems,
    lastError: status.lastError,
    lastSyncTime: status.lastSyncTime,
    syncNow,
    discardSyncItem,
    discardAllSyncItems,
  };
}
