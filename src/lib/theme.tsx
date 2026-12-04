import React, { createContext, useContext, useEffect, useState } from 'react';

export type Theme = 'light' | 'dark-navy' | 'dark-nordic' | 'system';
export type DarkVariant = 'navy' | 'nordic';

interface ThemeContextType {
  theme: Theme;
  resolvedTheme: 'light' | 'dark';
  resolvedDarkVariant: DarkVariant;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

function getSavedDarkVariant(): DarkVariant {
  try {
    const saved = localStorage.getItem('rupee_dark_variant');
    if (saved === 'nordic') return 'nordic';
  } catch {
    // ignore
  }
  return 'navy';
}

function getSavedTheme(): Theme {
  try {
    const saved = localStorage.getItem('rupee_theme');
    if (saved === 'light' || saved === 'dark-navy' || saved === 'dark-nordic' || saved === 'system') {
      return saved;
    }
    if (saved === 'dark') {
      return getSavedDarkVariant() === 'nordic' ? 'dark-nordic' : 'dark-navy';
    }
  } catch {
    // ignore
  }
  return 'system';
}

function resolveThemeState(
  theme: Theme,
  preferredDark: DarkVariant
): { mode: 'light' | 'dark'; variant: DarkVariant } {
  if (theme === 'dark-nordic') return { mode: 'dark', variant: 'nordic' };
  if (theme === 'dark-navy') return { mode: 'dark', variant: 'navy' };
  if (theme === 'light') return { mode: 'light', variant: preferredDark };
  if (typeof window !== 'undefined' && window.matchMedia) {
    return {
      mode: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      variant: preferredDark,
    };
  }
  return { mode: 'light', variant: preferredDark };
}

function applyThemeToDom(isDark: boolean, variant: DarkVariant): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.classList.toggle('dark-nordic', isDark && variant === 'nordic');
  root.style.colorScheme = isDark ? 'dark' : 'light';
  try {
    let metaTheme = document.querySelector('meta[name="theme-color"]');
    if (!metaTheme) {
      metaTheme = document.createElement('meta');
      metaTheme.setAttribute('name', 'theme-color');
      document.head.appendChild(metaTheme);
    }
    metaTheme.setAttribute(
      'content',
      isDark ? (variant === 'nordic' ? '#131b2e' : '#090d16') : '#f3f0e8'
    );
  } catch {
    // ignore
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [preferredDark, setPreferredDark] = useState<DarkVariant>(() => getSavedDarkVariant());
  const [theme, setThemeState] = useState<Theme>(() => getSavedTheme());
  const [resolved, setResolved] = useState<{ mode: 'light' | 'dark'; variant: DarkVariant }>(() => {
    const initial = resolveThemeState(getSavedTheme(), getSavedDarkVariant());
    applyThemeToDom(initial.mode === 'dark', initial.variant);
    return initial;
  });

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');

    const updateResolved = () => {
      const next = resolveThemeState(theme, preferredDark);
      setResolved(next);
      applyThemeToDom(next.mode === 'dark', next.variant);
    };

    updateResolved();
    mediaQuery.addEventListener('change', updateResolved);
    return () => mediaQuery.removeEventListener('change', updateResolved);
  }, [theme, preferredDark]);

  const setTheme = (newTheme: Theme) => {
    let nextPreferred = preferredDark;
    if (newTheme === 'dark-nordic') nextPreferred = 'nordic';
    else if (newTheme === 'dark-navy') nextPreferred = 'navy';

    if (nextPreferred !== preferredDark) {
      setPreferredDark(nextPreferred);
      try {
        localStorage.setItem('rupee_dark_variant', nextPreferred);
      } catch {
        // ignore
      }
    }

    setThemeState(newTheme);
    const next = resolveThemeState(newTheme, nextPreferred);
    setResolved(next);
    applyThemeToDom(next.mode === 'dark', next.variant);
    try {
      localStorage.setItem('rupee_theme', newTheme);
    } catch {
      // ignore
    }
  };

  const toggleTheme = () => {
    if (resolved.mode === 'dark') {
      setTheme('light');
    } else {
      setTheme(preferredDark === 'nordic' ? 'dark-nordic' : 'dark-navy');
    }
  };

  return (
    <ThemeContext.Provider
      value={{
        theme,
        resolvedTheme: resolved.mode,
        resolvedDarkVariant: resolved.variant,
        setTheme,
        toggleTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = (): ThemeContextType => {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
};
