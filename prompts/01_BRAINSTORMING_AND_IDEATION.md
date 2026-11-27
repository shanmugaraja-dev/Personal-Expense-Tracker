# 01 - Brainstorming & Ideation Prompts

Use these prompts when brainstorming UX flows, visual aesthetics, micro-interactions, and mobile ergonomics for Money Manager.

---

### Prompt 1.1: Mobile Ergonomics & "Thumb Zone" Brainstorming
> **Role**: Principal Mobile UX Architect  
> **Task**: Brainstorm a reachability matrix for a personal finance tracker on modern smartphones (iPhone 15/16, Pixel 8/9, Galaxy S24).  
> **Context**: Users frequently log expenses with one hand on the move (e.g. coffee shop line, grocery checkout).  
> **Instructions**:
> 1. Analyze the natural thumb arc for right- and left-handed one-handed usage on screen heights between 800px and 930px.
> 2. Classify the key interactions into:
>    - **Green Zone (Bottom 40%)**: Quick Add CTA, Primary Tabs, Keypad/Amount input, Action confirmations.
>    - **Yellow Zone (Middle 35%)**: Category selection pills, Account selection chips, Recent activity cards.
>    - **Red Zone (Top 25%)**: Period selectors (Month picker), Profile avatar, Settings, Notification badges.
> 3. Provide 3 high-impact UX proposals to eliminate the need for users to reach the Red Zone for frequent daily transactions.

---

### Prompt 1.2: Fintech "Vibe & Aesthetic" Moodboard
> **Role**: Senior Design Director  
> **Task**: Define the visual identity and "vibe" of our modernized personal finance application.  
> **Vibe Target**: Clean, trustworthy, modern, tactile (like Mercury, Linear, Apple Wallet, Revolut). Crisp typography, subtle borders, rich dark mode, and zero clutter.  
> **Instructions**:
> 1. Propose visual characteristics for cards: border widths, glow effects, backdrop blur values, and elevation shadows.
> 2. Establish rules for color usage:
>    - Green/Emerald for income and positive cash flow.
>    - Rose/Crimson for expenses and budget overflows.
>    - Blue/Indigo as primary branding and bank balances.
>    - Amber for alerts and upcoming bills.
> 3. Provide motion/spring physics guidelines for sheet reveals, modal entries, and button tap states using Tailwind and `motion` (Framer Motion).

---

### Prompt 1.3: Mobile-First Onboarding & Setup Ideation
> **Role**: Product Growth & UX Designer  
> **Task**: Redesign the first-time setup flow (`InitialBankSetup.tsx`) for maximum simplicity and zero cognitive overload on mobile.  
> **Instructions**:
> 1. Propose a card-based step-by-step stepper (3 steps max: Account Name & Balance -> Default Categories -> Ready).
> 2. Include quick presets (e.g. "HDFC", "SBI", "ICICI", "Cash in Hand", "Apple Pay / GPay").
> 3. Ensure the keypad automatically focuses and avoids layout shifts when the virtual keyboard opens.
