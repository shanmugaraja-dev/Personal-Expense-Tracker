import React, { useState, useEffect, useRef } from 'react';
import {
  Loader2,
  AlertCircle,
  ShieldCheck,
} from 'lucide-react';
import type { AuthUser, BootstrapData } from '../types';
import { apiFetch } from '../lib/format';
import { useTheme } from '../lib/theme';
import { AppLogo } from './AppLogo';

declare global {
  interface Window {
    google?: any;
  }
}

interface AuthScreenProps {
  hasUsers: boolean;
  hasLegacyData: boolean;
  onAuthenticated: (token: string, user: AuthUser, preloadedBootstrap?: BootstrapData) => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onAuthenticated,
}) => {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === 'dark';

  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const googleBtnRef = useRef<HTMLDivElement>(null);
  const onAuthenticatedRef = useRef(onAuthenticated);
  onAuthenticatedRef.current = onAuthenticated;

  const googleClientId =
    (import.meta as any).env?.VITE_GOOGLE_CLIENT_ID ||
    '607681341515-m4pd8qmlosga6ino5g9c2cqho6ptm0j6.apps.googleusercontent.com';

  useEffect(() => {
    let interval: any;
    const initGoogle = () => {
      if (!window.google?.accounts?.id || !googleBtnRef.current) return false;
      try {
        window.google.accounts.id.initialize({
          client_id: googleClientId,
          callback: async (response: { credential?: string }) => {
            if (!response.credential) return;
            setGoogleLoading(true);
            setError(null);
            try {
              const res = await apiFetch<{
                token: string;
                user: AuthUser;
                bootstrap?: BootstrapData;
              }>('/api/auth/google', {
                method: 'POST',
                body: JSON.stringify({ credential: response.credential }),
              });
              onAuthenticatedRef.current(res.token, res.user, res.bootstrap);
            } catch (err: any) {
              setError(err?.message || 'Google sign-in failed. Please try again.');
            } finally {
              setGoogleLoading(false);
            }
          },
        });

        googleBtnRef.current.innerHTML = '';
        // Using size: 'medium' explicitly suppresses Google's personalization (email & name display on main screen).
        // Using theme: isDark ? 'filled_black' : 'outline' renders the button in native dark mode.
        window.google.accounts.id.renderButton(googleBtnRef.current, {
          theme: isDark ? 'filled_black' : 'outline',
          size: 'medium',
          text: 'continue_with',
          shape: 'pill',
        });

        // Ensure any injected iframe gets a transparent background and light color-scheme to prevent dark mode white box
        const applyIframeTransparency = () => {
          if (!googleBtnRef.current) return;
          const iframes = googleBtnRef.current.querySelectorAll('iframe');
          iframes.forEach((ifr: HTMLIFrameElement) => {
            ifr.style.colorScheme = 'light';
            ifr.style.background = 'transparent';
            ifr.style.backgroundColor = 'transparent';
          });
        };
        applyIframeTransparency();
        setTimeout(applyIframeTransparency, 50);
        setTimeout(applyIframeTransparency, 200);

        return true;
      } catch (e) {
        console.warn('Failed to init Google Sign-In:', e);
        return false;
      }
    };

    if (!initGoogle()) {
      interval = setInterval(() => {
        if (initGoogle()) clearInterval(interval);
      }, 300);
    }

    return () => {
      if (interval) clearInterval(interval);
    };
  }, [googleClientId, isDark]);

  return (
    <div className="min-h-screen bg-[#e9eef5] dark:bg-[#090d16] flex items-center justify-center p-4 sm:p-6 transition-colors">
      <div className="w-full max-w-sm bg-[#f8fafc] dark:bg-slate-900 border border-slate-300/80 dark:border-slate-800 rounded-3xl p-6 sm:p-8 space-y-6 shadow-xl shadow-slate-300/35 dark:shadow-none text-center">
        {/* App Logo & Name */}
        <div className="flex flex-col items-center gap-3">
          <AppLogo size="lg" showText={false} />
          <div>
            <h1 className="text-xl font-extrabold text-slate-900 dark:text-white tracking-tight">
              Money Manager
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Smart Expense & Income Tracking
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-start gap-2 text-left">
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* 1-Tap Google Sign-In */}
        <div className="space-y-4 pt-2">
          <div
            style={{ colorScheme: 'light' }}
            className="flex justify-center items-center min-h-[46px] w-full google-signin-wrapper"
          >
            {googleLoading && (
              <div className="w-[280px] h-[44px] flex items-center justify-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 rounded-full border border-slate-200 dark:border-slate-700">
                <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                <span>Signing in...</span>
              </div>
            )}
            <div
              ref={googleBtnRef}
              style={{ colorScheme: 'light' }}
              className={`flex justify-center w-full ${googleLoading ? 'hidden' : ''}`}
            />
          </div>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
            <span>Secured with your Google Account</span>
          </div>
        </div>
      </div>
    </div>
  );
};
