# 04 - Vibe Coding Implementation Prompts

Use these prompts during active vibe coding sessions to instruct an AI assistant to execute component rewrites with high velocity, precision, and modern UI flair.

---

### Prompt 4.1: Vibe Coding - Mobile Shell Refactor
```text
Hey AI, let's vibe code the application shell in `src/App.tsx`. 
We are upgrading to a top-tier mobile-first experience.
Keep all existing backend API queries, authentication flows, and state management 100% intact.

Design requirements:
1. Wrap the entire app in a clean responsive shell with `overflow-x-hidden` and `bg-slate-50 dark:bg-[#090d16]`.
2. Mobile Top Header (h-14): Keep it ultra clean. Brand icon + current page title on the left; theme toggle + avatar circle on the right.
3. Mobile Bottom Navigation (h-16): 
   - 5-column layout: Home, Activity, floating (+) Quick Add button, Vault, Analytics.
   - Use `backdrop-blur-xl bg-white/90 dark:bg-slate-900/90` with `border-t border-slate-200/80 dark:border-slate-800/80`.
   - The center Quick Add (+) button should float slightly with a clean gradient or solid blue-600 background, crisp active tap feedback (`active:scale-95`).
   - Add `pb-safe` so it respects iOS home bars.
4. Desktop Sidebar: Keep 64 (w-64) sidebar for lg screens with unified active states (`bg-blue-50 dark:bg-blue-950/60 text-blue-600 dark:text-blue-400 font-bold`).
5. Ensure zero TypeScript or React errors.
```

---

### Prompt 4.2: Vibe Coding - Dashboard Redesign
```text
Hey AI, let's vibe code `src/components/DashboardView.tsx` to give it a stunning, modern mobile-first look like Linear or Revolut.
Do not break any data fetching or handlers (`onNavigate`, `onMonthChange`, `onRefresh`, etc.).

Visual upgrades:
1. Hero Card:
   - Modern glassmorphic gradient card for Total Balance with `font-mono-num` tabular numbers.
   - Sleek month navigation pill with chevrons.
   - Tap-to-expand or pill toggle for individual bank accounts.
2. Summary Grid:
   - 2-column mobile grid for Monthly Income and Monthly Expenses with micro trend indicators.
   - Net cashflow indicator badge.
3. Target Budgets:
   - Progress bar widgets with clean percent-used badges, formatted with `IBM Plex Mono`.
   - Tap category to quickly adjust budget.
4. Recurring Bills:
   - Horizontal swipeable cards or clean compact list with one-tap "Mark as Paid".
5. Recent Transactions:
   - Touch-friendly list items (min 48px height) with rounded category avatars, crisp title, bank tag, and green/rose amount.
```

---

### Prompt 4.3: Vibe Coding - Vault & Tab Navigation
```text
Hey AI, let's vibe code `src/components/VaultView.tsx`.
Transform the current layout into a slick, tactile vault screen with mobile-first controls:
1. Segmented tab selector at the top (`Accounts`, `Categories`, `Transfers`) with smooth pill selection.
2. In 'Accounts': Render bank cards with clean balance badges, account nicknames, and a prominent "+ Add Account" floating or top action.
3. In 'Categories': Render an organized grid of category cards showing monthly budget limits and quick edit triggers.
4. In 'Transfers': Render transfer history with clear `A → B` visual flow and reverse action.
5. All modals (Add Bank, Edit Bank, Set Budget) must use standard `rounded-2xl` cards with clean dark mode borders.
```

---

### Prompt 4.4: Vibe Coding - Activity & Transaction History
```text
Hey AI, let's vibe code `src/components/TransactionHistoryView.tsx`.
Our goal is to make viewing, searching, and filtering transactions effortless on mobile:
1. Replace desktop-heavy table rows on mobile with native card list items.
2. Add a sticky search & filter bar at the top with quick filter chips (All, Expenses, Income, Transfers).
3. If more advanced filters are needed (date range, specific bank, specific category), place them in a clean collapsible filter drawer or bottom sheet.
4. Display transactions grouped by date headers (e.g. "Today", "Yesterday", "Nov 25, 2026").
5. Each transaction card should have a 44px minimum tap target, clean category icon, bold tabular amount, and smooth edit/delete triggers.
```
