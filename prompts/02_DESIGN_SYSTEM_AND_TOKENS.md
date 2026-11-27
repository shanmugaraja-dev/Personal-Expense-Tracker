# 02 - Design System & Uniform Tokens Prompts

Use these prompts to establish, enforce, and audit the design tokens (typography, color, spacing, radius, and elevation) across all views.

---

### Prompt 2.1: Typography & Text Scale Consolidation
> **Role**: Design System Lead  
> **Task**: Audit and unify the typography system for Money Manager across all React components.  
> **Context**: The app currently loads `Plus Jakarta Sans` for UI copy and `IBM Plex Mono` for currency. However, components mix arbitrary sizes (`text-[10px]`, `text-[11px]`, `text-xs`, `text-sm`, `text-base`, `text-lg`, `text-xl`, `text-2xl`, `text-3xl`).  
> **Instructions**:
> 1. Define a strict 6-tier typography scale:
>    - `text-2xs` (`10px`, line-height `14px`, uppercase tracking-wider for labels/badges).
>    - `text-xs` (`12px`, line-height `16px` for secondary metadata & captions).
>    - `text-sm` (`14px`, line-height `20px` for standard body copy, inputs, table items).
>    - `text-base` (`16px`, line-height `24px` for prominent items, card titles, mobile inputs to prevent iOS zoom).
>    - `text-lg` (`18px`, semibold for section headings).
>    - `text-2xl` / `text-3xl` (bold tabular mono for hero balances and stat cards).
> 2. Enforce `font-mono-num` (`IBM Plex Mono` + `tabular-nums`) for all monetary values, percentages, and timestamps.
> 3. Create a standardized reusable text token class map.

---

### Prompt 2.2: Universal Surface, Border, and Dark Mode Tokens
> **Role**: Frontend Core Architect  
> **Task**: Standardize background colors, borders, and dark mode contrast tokens across Tailwind v4.  
> **Specifications**:
> - **Light Mode**:
>   - App Background: `#f8fafc` (`slate-50`)
>   - Card Surface: `#ffffff` (`bg-white`)
>   - Card Border: `border-slate-200/80`
>   - Text Primary: `text-slate-900`
>   - Text Muted: `text-slate-500`
> - **Dark Mode**:
>   - App Background: `#090d16` (Deep slate/navy, not pure pitch black)
>   - Card Surface: `#111827` (`bg-slate-900/70` with backdrop-blur)
>   - Card Border: `border-slate-800/80`
>   - Text Primary: `text-slate-100`
>   - Text Muted: `text-slate-400`
> - **Corner Radius Hierarchy**:
>   - Containers/Sheets: `rounded-3xl` (24px)
>   - Cards & Modals: `rounded-2xl` (16px)
>   - Buttons & Inputs: `rounded-xl` (12px)
>   - Badges & Pills: `rounded-full` (9999px)

---

### Prompt 2.3: Mobile Touch Targets & Safe Area Compliance
> **Role**: Accessibility & Mobile Specialist  
> **Task**: Review and enforce touch target standards across all interactive controls.  
> **Rules**:
> 1. All clickable items (buttons, icons, checkboxes, category pills) must have a hit area of at least `min-h-[44px]` and `min-w-[44px]` on mobile devices.
> 2. Floating action buttons and bottom navigation bars must always incorporate `pb-safe` (`env(safe-area-inset-bottom)`).
> 3. Modals and bottom sheets must respect `pt-safe` and mobile browser URL bar shrinking/expanding (`100dvh` instead of `100vh`).
