# 05 - Debugging & Mobile Edge Cases Prompts

Use these prompts when troubleshooting responsive quirks, mobile Safari issues, layout shifts, or dark mode glitches.

---

### Prompt 5.1: Mobile Safari & iOS Viewport Height Debugging
> **Role**: Mobile Web Platform Engineer  
> **Task**: Diagnose and fix dynamic viewport height (`dvh`) and scroll bouncing on iOS Safari and mobile Chrome.  
> **Checklist to verify**:
> 1. Replace `h-screen` / `min-h-screen` in critical modals and full-screen sheets with `h-[100dvh]` or `min-h-[100dvh]` to account for address bar collapse.
> 2. Ensure `input`, `select`, and `textarea` have a computed `font-size` of at least `16px` on mobile viewports (`max-width: 639px`) to stop iOS from forcibly zooming in on focus.
> 3. Verify `overflow-x: hidden` on root containers to prevent accidental horizontal swipe navigation gestures from breaking the viewport.
> 4. Ensure modals use body scroll locking (`overflow: hidden` on body when open) so background scrolling does not bleed through.

---

### Prompt 5.2: Safe Area & Notch / Home Bar Inset Debugging
> **Role**: iOS & Android Web App Specialist  
> **Task**: Audit and fix safe-area clipping on devices with dynamic islands, notches, or gesture home bars.  
> **Instructions**:
> 1. Check `index.html` viewport meta tag: Ensure `viewport-fit=cover` is present.
> 2. Ensure bottom navigation uses `pb-safe` (or `padding-bottom: calc(0.5rem + env(safe-area-inset-bottom, 0px))`).
> 3. Ensure modals and full-height drawers have top padding respecting `env(safe-area-inset-top, 0px)`.
> 4. Test that floating action buttons (FABs) maintain at least 16px clearance above the bottom navigation bar and home indicator.

---

### Prompt 5.3: Dark Mode Contrast & Color Bleed Audit
> **Role**: Design QA & Accessibility Auditor  
> **Task**: Inspect all views in Dark Mode to fix low contrast, invisible borders, and color clipping.  
> **Audit Targets**:
> 1. Secondary text (`text-slate-400` / `text-slate-500`) must maintain a minimum 4.5:1 contrast ratio against `#090d16` and `#111827`.
> 2. Card borders in dark mode must be visible but subtle (`border-slate-800/80` or `border-slate-800`).
> 3. Form input backgrounds in dark mode must be distinctly elevated (`bg-slate-800/60` or `bg-slate-900`) with clear focus rings (`focus:ring-2 focus:ring-blue-500`).
> 4. Ensure badges (income green, expense red, transfer blue) do not use washed-out pastel backgrounds that clash in dark mode.
