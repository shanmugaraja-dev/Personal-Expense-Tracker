import React, { useEffect, useRef } from 'react';
import { hapticLight } from '../lib/haptics';

interface BottomSheetModalProps {
  onClose: () => void;
  children: React.ReactNode;
  /** Desktop max width utility, e.g. 'sm:max-w-md', 'sm:max-w-lg', 'sm:max-w-xl' */
  maxWidthClass?: string;
  /** Tailwind z-index utility (default 'z-50') */
  zIndexClass?: string;
  /** Max height utility (default 'max-h-[90dvh]') */
  maxHeightClass?: string;
  /** Extra classes on the sheet surface container (e.g. padding, layout, overflow) */
  panelClassName?: string;
  /** Disable scroll on outer panel when inner child manages scroll (flex-col layout) */
  scrollableBody?: boolean;
  role?: string;
  ariaLabel?: string;
}

function findScrollableAncestor(
  target: HTMLElement | null,
  boundary: HTMLElement | null
): HTMLElement | null {
  let cur: HTMLElement | null = target;
  while (cur && cur !== boundary) {
    const style = window.getComputedStyle(cur);
    const overflowY = style.overflowY;
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      cur.scrollHeight > cur.clientHeight + 1
    ) {
      return cur;
    }
    cur = cur.parentElement;
  }
  if (
    boundary &&
    boundary.scrollHeight > boundary.clientHeight + 1 &&
    (window.getComputedStyle(boundary).overflowY === 'auto' ||
      window.getComputedStyle(boundary).overflowY === 'scroll')
  ) {
    return boundary;
  }
  return null;
}

export const BottomSheetModal: React.FC<BottomSheetModalProps> = ({
  onClose,
  children,
  maxWidthClass = 'sm:max-w-md',
  zIndexClass = 'z-50',
  maxHeightClass = 'max-h-[90dvh]',
  panelClassName = '',
  scrollableBody = true,
  role = 'dialog',
  ariaLabel,
}) => {
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closingRef = useRef(false);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dragStateRef = useRef<{
    active: boolean;
    rejected: boolean;
    startedOnHandle: boolean;
    startX: number;
    startY: number;
    dragStartY: number;
    lastY: number;
    startTime: number;
    scrollEl: HTMLElement | null;
  }>({
    active: false,
    rejected: false,
    startedOnHandle: false,
    startX: 0,
    startY: 0,
    dragStartY: 0,
    lastY: 0,
    startTime: 0,
    scrollEl: null,
  });

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) {
        clearTimeout(closeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !closingRef.current) {
        closingRef.current = true;
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  const animateClose = () => {
    if (closingRef.current) return;
    closingRef.current = true;
    hapticLight();

    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (panel) {
      panel.style.transition = 'transform 170ms cubic-bezier(0.2, 0, 0, 1)';
      panel.style.transform = 'translate3d(0, 100%, 0)';
    }
    if (backdrop) {
      backdrop.style.transition = 'opacity 170ms ease-out';
      backdrop.style.opacity = '0';
    }
    closeTimerRef.current = setTimeout(() => {
      onClose();
    }, 150);
  };

  const snapBack = () => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    if (panel) {
      panel.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      panel.style.transform = 'translate3d(0, 0, 0)';
    }
    if (backdrop) {
      backdrop.style.transition = 'opacity 220ms ease-out';
      backdrop.style.opacity = '1';
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (closingRef.current || e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    const tag = target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      if ((target as HTMLInputElement).type === 'range') {
        dragStateRef.current.rejected = true;
        return;
      }
    }

    const touch = e.touches[0];
    const startedOnHandle = Boolean(target?.closest('[data-sheet-handle]'));
    const scrollEl = startedOnHandle
      ? null
      : findScrollableAncestor(target, panelRef.current);

    dragStateRef.current = {
      active: false,
      rejected: false,
      startedOnHandle,
      startX: touch.clientX,
      startY: touch.clientY,
      dragStartY: touch.clientY,
      lastY: touch.clientY,
      startTime: performance.now(),
      scrollEl,
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const st = dragStateRef.current;
    if (closingRef.current || st.rejected || e.touches.length !== 1) return;

    const touch = e.touches[0];
    const dx = touch.clientX - st.startX;
    const dy = touch.clientY - st.startY;

    if (!st.active) {
      if (Math.abs(dy) < 6 && Math.abs(dx) < 6) return;

      // Ignore horizontal swipes
      if (Math.abs(dx) > Math.abs(dy) * 1.1) {
        st.rejected = true;
        return;
      }

      // Only pull-to-dismiss when dragging downward
      if (dy <= 0) {
        st.rejected = true;
        return;
      }

      // Allow inner scroll container to scroll back to top before dragging sheet down
      if (!st.startedOnHandle && st.scrollEl && st.scrollEl.scrollTop > 2) {
        st.rejected = true;
        return;
      }

      st.active = true;
      st.dragStartY = touch.clientY;
      st.startTime = performance.now();
      if (panelRef.current) panelRef.current.style.transition = 'none';
      if (backdropRef.current) backdropRef.current.style.transition = 'none';
    }

    if (st.active) {
      st.lastY = touch.clientY;
      const offsetY = Math.max(0, touch.clientY - st.dragStartY);
      if (panelRef.current) {
        panelRef.current.style.transform = `translate3d(0, ${offsetY}px, 0)`;
      }
      if (backdropRef.current) {
        const opacity = Math.max(0.15, 1 - offsetY / 360);
        backdropRef.current.style.opacity = String(opacity);
      }
    }
  };

  const handleTouchEnd = () => {
    const st = dragStateRef.current;
    if (!st.active || closingRef.current) return;
    st.active = false;

    const offsetY = Math.max(0, st.lastY - st.dragStartY);
    const elapsed = Math.max(1, performance.now() - st.startTime);
    const velocity = offsetY / elapsed;

    if (offsetY >= 90 || (velocity >= 0.5 && offsetY >= 28)) {
      animateClose();
    } else {
      snapBack();
    }
  };

  return (
    <div
      className={`fixed inset-0 ${zIndexClass} flex items-end sm:items-center justify-center p-0 sm:p-4`}
    >
      <div
        ref={backdropRef}
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <div
        ref={panelRef}
        role={role}
        aria-label={ariaLabel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{ touchAction: 'pan-y' }}
        className={`relative w-full ${maxWidthClass} bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-300/80 dark:border-white/[0.1] rounded-t-[28px] sm:rounded-3xl shadow-2xl ${maxHeightClass} ${
          scrollableBody ? 'overflow-y-auto overscroll-contain' : 'flex flex-col overflow-hidden'
        } z-10 pb-safe will-change-transform animate-in slide-in-from-bottom sm:fade-in duration-200 ${panelClassName}`}
      >
        {/* Tappable & Drag-Enabled Center Handle Bar (uniform mobile affordance) */}
        <button
          type="button"
          data-sheet-handle="true"
          onClick={() => {
            hapticLight();
            onClose();
          }}
          className="w-full pt-2.5 pb-1.5 flex items-center justify-center shrink-0 sm:hidden cursor-pointer active:opacity-70 focus:outline-none touch-none"
          aria-label="Close popup"
          title="Tap or swipe down to close"
        >
          <span className="w-12 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600" />
        </button>

        {children}
      </div>
    </div>
  );
};
