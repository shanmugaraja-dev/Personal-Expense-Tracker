import React, { useEffect, useRef } from 'react';

interface InfiniteScrollTriggerProps {
  visibleCount: number;
  totalCount: number;
  onLoadMore: () => void;
  label?: string;
}

export const InfiniteScrollTrigger: React.FC<InfiniteScrollTriggerProps> = ({
  visibleCount,
  totalCount,
  onLoadMore,
  label = 'items',
}) => {
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const hasMore = visibleCount < totalCount;

  useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !hasMore || typeof IntersectionObserver === 'undefined') return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          onLoadMore();
        }
      },
      { rootMargin: '240px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, onLoadMore, visibleCount]);

  if (totalCount === 0) return null;

  return (
    <div ref={sentinelRef} className="pt-2 pb-1 flex flex-col items-center gap-1.5 text-center">
      <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono-num">
        Showing {Math.min(visibleCount, totalCount)} of {totalCount} {label}
      </span>
      {hasMore && (
        <button
          type="button"
          onClick={onLoadMore}
          className="px-3.5 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 bg-[#ede9df]/80 dark:bg-slate-800 border border-[#d9d2c5] dark:border-slate-700 rounded-full hover:bg-[#e4dfd3] dark:hover:bg-slate-700 transition-colors"
        >
          Load more ({totalCount - visibleCount} remaining)
        </button>
      )}
    </div>
  );
};
