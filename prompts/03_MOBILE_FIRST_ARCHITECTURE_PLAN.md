# 03 - Mobile-First Architecture & Screen Redesign Plan

Use these prompts when redesigning specific screens and core layout shells.

---

### Prompt 3.1: App Shell & Global Responsive Navigation Redesign
> **Target Component**: `src/App.tsx`  
> **Role**: Senior React & Tailwind Engineer  
> **Goal**: Modernize the application wrapper for seamless mobile-first and desktop parity.  
> **Requirements**:
> 1. **Mobile Bottom Bar**:
>    - Elevated floating or edge-to-edge frosted glass navigation bar with blur effect (`backdrop-blur-xl bg-white/90 dark:bg-slate-900/90`).
>    - 4 primary tabs: Home (`dashboard`), Activity (`history`), Vault (`vault`), Analytics (`reports`).
>    - Center Action: Prominent (+) Quick Add with tactile active scale and floating accent ring.
>    - Proper `pb-safe` padding to clear iOS home indicator.
> 2. **Mobile Header**:
>    - Minimalist 56px height header. Left: AppLogo + Active Page Title. Right: Dark/Light Mode toggle + Profile Avatar trigger.
> 3. **Desktop Sidebar (>= 1024px)**:
>    - Clean 260px fixed sidebar with logo, primary navigation buttons, bank balance summary badge, theme switch, and user profile widget.
> 4. Ensure no double scrollbars, zero horizontal overflow (`overflow-x-hidden`), and consistent view transitions.

---

### Prompt 3.2: Dashboard View (`DashboardView.tsx`) Mobile-First Overhaul
> **Target Component**: `src/components/DashboardView.tsx`  
> **Goal**: Transform the dashboard from a crowded desktop view into an executive mobile financial feed.  
> **Sections to Optimize**:
> 1. **Hero Balance Card**:
>    - Large, legible net balance card (`text-3xl` or `text-4xl` font-mono-num).
>    - Quick breakdown toggle for individual bank accounts.
>    - Month switcher with left/right touch arrows and current month pill.
> 2. **Cashflow Snapshot (Income vs Expense)**:
>    - Dual 2-column card grid on mobile, matching height, with percentage indicators and trend arrows.
> 3. **Budget Goals Progress Bar**:
>    - Compact progress bars with category emoji/icon, spent vs budget limit, and warning states (>85% amber, >100% red).
> 4. **Upcoming Recurring Bills**:
>    - Horizontal swipeable cards or compact list with "Pay Now" one-tap action.
> 5. **Recent Transactions Feed**:
>    - Quick filter pills (All, Expenses, Income, AI parsed).
>    - Touch-friendly list items with category icon, merchant/title, bank account badge, and formatted amount.
>    - "View All" link directing to Activity (`history`).

---

### Prompt 3.3: Vault View (`VaultView.tsx`) Redesign (Accounts, Categories, Transfers)
> **Target Component**: `src/components/VaultView.tsx`  
> **Goal**: Make managing bank accounts, spending categories, and internal fund transfers intuitive on small screens.  
> **Requirements**:
> 1. **Segmented Control Tab Bar**:
>    - Sleek mobile segmented switch: `[Accounts | Categories | Transfers]` with animated active indicator.
> 2. **Bank Accounts List**:
>    - Credit card style visual cards or modern list items displaying account nickname, bank name, balance, and quick action dots (Edit, Add Money, Transfer).
> 3. **Categories List**:
>    - Visual grid on mobile (2 columns) or clean list with category badge, monthly budget limit, and edit trigger.
> 4. **Account Transfers Feed**:
>    - Clean transfer logs showing `[Account A] -> [Account B]` with date and reversal action.

---

### Prompt 3.4: Transaction History View (`TransactionHistoryView.tsx`) Mobile-First Overhaul
> **Target Component**: `src/components/TransactionHistoryView.tsx`  
> **Goal**: Eliminate horizontal scrolling tables on mobile; implement an adaptive filter drawer and native card list.  
> **Requirements**:
> 1. **Search & Filter Header**:
>    - Mobile search input with instant debounced search.
>    - Filter button showing active filter count badge (e.g. `Filter (2)`) which opens a bottom sheet on mobile, rather than cluttering the screen.
> 2. **Adaptive Transaction Cards**:
>    - Group transactions by Date ("Today", "Yesterday", "24 Nov 2026").
>    - Each item displays: Category Icon/Avatar, Title/Description, Bank Account chip, Category name, and colored tabular amount.
>    - Tap to view details / edit; swipe or action button for delete.
> 3. **Pagination / Infinite Scroll**:
>    - Clean touch-friendly pagination buttons ("Previous" / "Next") or infinite scroll trigger.

---

### Prompt 3.5: Quick Add Bottom Sheet (`QuickAddModal.tsx`) Polish
> **Target Component**: `src/components/QuickAddModal.tsx`  
> **Goal**: Provide the ultimate frictionless expense and income logging experience.  
> **Requirements**:
> 1. Convert to a true mobile bottom sheet (slides up from bottom on mobile with drag handle, centered modal on desktop).
> 2. Tabs: `Expense`, `Income`, `AI Scan / Quick Parse`, `Transfer`.
> 3. Big currency input field (`text-3xl font-mono-num font-bold`) centered for natural finger tapping.
> 4. Category quick-select carousel with horizontal scroll or auto-suggest.
> 5. Bank selector with clear balance preview.
> 6. Primary submit button pinned above mobile keyboard (`pb-safe`).
