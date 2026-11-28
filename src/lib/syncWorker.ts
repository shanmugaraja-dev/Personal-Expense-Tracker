// Background Sync Worker & Offline Network Hook
import { useState, useEffect, useCallback, useRef } from 'react';
import { getSyncQueue, removeSyncItem } from './offlineDb';
import { apiFetch, getAuthToken } from './format';

export interface SyncStatus {
  isOnline: boolean;
  isSyncing: boolean;
  pendingCount: number;
  lastSyncTime: number | null;
}

type SyncListener = (status: SyncStatus) => void;

class SyncManager {
  private isOnline: boolean = typeof navigator !== 'undefined' ? navigator.onLine : true;
  private isSyncing: boolean = false;
  private pendingCount: number = 0;
  private lastSyncTime: number | null = null;
  private listeners: Set<SyncListener> = new Set();
  private refreshCallback: (() => Promise<void>) | null = null;

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.isOnline = true;
        this.notify();
        void this.processQueue();
      });

      window.addEventListener('offline', () => {
        this.isOnline = false;
        this.notify();
      });

      // Initial count check
      void this.updatePendingCount();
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
      pendingCount: this.pendingCount,
      lastSyncTime: this.lastSyncTime,
    };
  }

  public async updatePendingCount(): Promise<number> {
    try {
      const queue = await getSyncQueue();
      this.pendingCount = queue.length;
      this.notify();
      return queue.length;
    } catch {
      return 0;
    }
  }

  public async processQueue(): Promise<boolean> {
    if (!this.isOnline || this.isSyncing) return false;
    const token = getAuthToken();
    if (!token) return false;

    const queue = await getSyncQueue();
    if (queue.length === 0) {
      this.pendingCount = 0;
      this.notify();
      return true;
    }

    this.isSyncing = true;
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
          // If it's a network disconnect error, abort the remaining queue for later
          if (
            err instanceof TypeError ||
            err?.message?.includes('fetch') ||
            err?.message?.includes('network') ||
            err?.message?.includes('Failed to fetch')
          ) {
            this.isOnline = false;
            break;
          }
          // If it's a validation error (400/409), discard the corrupted sync item to avoid blocking the queue
          if (err?.status >= 400 && err?.status < 500) {
            console.warn('[SyncManager] Discarding invalid queued item:', item, err);
            await removeSyncItem(item.id);
          }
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
    return await syncManager.processQueue();
  }, []);

  return {
    isOnline: status.isOnline,
    isSyncing: status.isSyncing,
    pendingCount: status.pendingCount,
    lastSyncTime: status.lastSyncTime,
    syncNow,
  };
}
