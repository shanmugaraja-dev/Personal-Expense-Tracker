import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useBackHandler } from '../lib/backNav';

export interface AppSelectOption {
  value: string;
  label: string;
  hint?: string;
  disabled?: boolean;
}

export interface AppSelectGroup {
  label: string;
  options: AppSelectOption[];
}

interface AppSelectProps {
  value: string | number;
  onChange: (value: string) => void;
  options?: AppSelectOption[];
  groups?: AppSelectGroup[];
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  title?: string;
  searchable?: boolean;
  id?: string;
}

export const AppSelect: React.FC<AppSelectProps> = ({
  value,
  onChange,
  options = [],
  groups = [],
  label,
  placeholder = 'Select...',
  disabled = false,
  className = '',
  title,
  searchable,
  id,
}) => {
  const [open, setOpen] = useState(false);
  useBackHandler(open, () => setOpen(false));
  const [search, setSearch] = useState('');
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 640 : true
  );
  const [menuPos, setMenuPos] = useState<{
    top: number;
    left: number;
    width: number;
    openUp: boolean;
  }>({ top: 0, left: 0, width: 220, openUp: false });

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const strValue = String(value ?? '');

  const flatOptions = useMemo(() => {
    const list: AppSelectOption[] = [...options];
    for (const g of groups) {
      list.push(...g.options);
    }
    return list;
  }, [options, groups]);

  const selectedOption = useMemo(
    () => flatOptions.find((opt) => opt.value === strValue) ?? null,
    [flatOptions, strValue]
  );

  const enableSearch = searchable ?? flatOptions.length > 7;

  const filteredSections = useMemo(() => {
    const q = search.trim().toLowerCase();
    const match = (opt: AppSelectOption) =>
      !q ||
      opt.label.toLowerCase().includes(q) ||
      (opt.hint && opt.hint.toLowerCase().includes(q));

    const sections: Array<{ groupLabel?: string; items: AppSelectOption[] }> = [];
    if (options.length > 0) {
      const items = options.filter(match);
      if (items.length > 0) sections.push({ items });
    }
    for (const g of groups) {
      const items = g.options.filter(match);
      if (items.length > 0) sections.push({ groupLabel: g.label, items });
    }
    return sections;
  }, [options, groups, search]);

  const handleOpen = () => {
    if (disabled) return;
    const mobile = typeof window !== 'undefined' ? window.innerWidth < 640 : true;
    setIsMobile(mobile);
    setSearch('');

    if (!mobile && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      const spaceBelow = window.innerHeight - rect.bottom;
      const openUp = spaceBelow < 260 && rect.top > 260;
      const width = Math.max(rect.width, 200);
      const maxLeft = Math.max(8, window.innerWidth - width - 8);
      setMenuPos({
        top: openUp ? rect.top - 6 : rect.bottom + 6,
        left: Math.min(rect.left, maxLeft),
        width,
        openUp,
      });
    }
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', handleKey);

    if (!isMobile) {
      const handleOutside = (e: MouseEvent) => {
        const target = e.target as Node;
        if (
          triggerRef.current?.contains(target) ||
          popoverRef.current?.contains(target)
        ) {
          return;
        }
        setOpen(false);
      };
      document.addEventListener('mousedown', handleOutside);
      return () => {
        window.removeEventListener('keydown', handleKey);
        document.removeEventListener('mousedown', handleOutside);
      };
    }

    return () => {
      window.removeEventListener('keydown', handleKey);
    };
  }, [open, isMobile]);

  const handleSelect = (opt: AppSelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
  };

  const renderOptionsBody = () => (
    <div className="divide-y divide-slate-200/60 dark:divide-white/[0.06]">
      {filteredSections.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
          No matching options
        </div>
      ) : (
        filteredSections.map((sec, sIdx) => (
          <div key={sec.groupLabel || `sec-${sIdx}`} className="py-1">
            {sec.groupLabel && (
              <div className="px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-200/45 dark:bg-slate-800/60">
                {sec.groupLabel}
              </div>
            )}
            {sec.items.map((opt) => {
              const isSelected = opt.value === strValue;
              return (
                <button
                  key={`${sec.groupLabel || ''}-${opt.value}`}
                  type="button"
                  disabled={opt.disabled}
                  onClick={() => handleSelect(opt)}
                  className={`w-full min-h-[44px] sm:min-h-[38px] px-3.5 py-2 flex items-center justify-between gap-2.5 text-left transition-colors ${
                    opt.disabled
                      ? 'opacity-40 cursor-not-allowed'
                      : isSelected
                      ? 'bg-blue-50 dark:bg-blue-600/20 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'text-slate-800 dark:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.05] active:bg-slate-200/60 dark:active:bg-white/[0.08]'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] sm:text-xs truncate">{opt.label}</div>
                    {opt.hint && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num truncate">
                        {opt.hint}
                      </div>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  )}
                </button>
              );
            })}
          </div>
        ))
      )}
    </div>
  );

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        title={title}
        onClick={handleOpen}
        aria-haspopup="listbox"
        aria-expanded={open}
        className={`w-full min-h-[40px] px-3 py-1.5 text-xs font-semibold bg-[#edf2f7] hover:bg-[#e2e8f0]/80 dark:bg-slate-800/90 dark:hover:bg-slate-800 border border-slate-300/85 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white transition-colors flex items-center justify-between gap-2 text-left cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus:ring-2 focus:ring-blue-500/40 ${className}`}
      >
        <span className="truncate flex-1 min-w-0">
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          isMobile ? (
            <div className="fixed inset-0 z-[100] bg-slate-950/55 backdrop-blur-xs flex items-end justify-center">
              <div
                className="fixed inset-0"
                onClick={() => setOpen(false)}
                aria-hidden="true"
              />
              <div
                role="listbox"
                className="relative w-full bg-[#f8fafc] dark:bg-[#0f172a] border-t border-slate-300/70 dark:border-white/[0.1] rounded-t-[28px] shadow-2xl max-h-[78dvh] flex flex-col z-10 pb-safe"
              >
                <div className="w-12 h-1 bg-slate-300 dark:bg-slate-700 rounded-full mx-auto mt-2.5 mb-1 shrink-0" />
                <div className="px-4 py-2.5 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
                  <span className="text-sm font-bold text-slate-900 dark:text-white truncate">
                    {label || title || 'Choose an option'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-white rounded-lg"
                    aria-label="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {enableSearch && (
                  <div className="px-4 py-2 border-b border-slate-200/60 dark:border-white/[0.06] shrink-0">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
                      <input
                        type="text"
                        placeholder="Filter options..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="w-full pl-8 pr-3 py-2 text-xs bg-[#e9eef5] dark:bg-slate-800/80 border border-slate-300/70 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white outline-none"
                      />
                    </div>
                  </div>
                )}

                <div className="flex-1 overflow-y-auto overscroll-contain">
                  {renderOptionsBody()}
                </div>
              </div>
            </div>
          ) : (
            <div
              ref={popoverRef}
              role="listbox"
              style={{
                top: menuPos.openUp ? undefined : menuPos.top,
                bottom: menuPos.openUp ? window.innerHeight - menuPos.top : undefined,
                left: menuPos.left,
                width: menuPos.width,
              }}
              className="fixed z-[100] bg-[#f8fafc] dark:bg-[#0f172a] border border-slate-300/80 dark:border-white/[0.12] rounded-2xl shadow-2xl max-h-64 flex flex-col overflow-hidden"
            >
              {enableSearch && (
                <div className="p-2 border-b border-slate-200/70 dark:border-white/[0.06] shrink-0">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                    <input
                      type="text"
                      placeholder="Search..."
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      autoFocus
                      className="w-full pl-8 pr-2.5 py-1.5 text-xs bg-[#e9eef5] dark:bg-slate-800 border border-slate-300/70 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white outline-none"
                    />
                  </div>
                </div>
              )}
              <div className="flex-1 overflow-y-auto">{renderOptionsBody()}</div>
            </div>
          ),
          document.body
        )}
    </>
  );
};
