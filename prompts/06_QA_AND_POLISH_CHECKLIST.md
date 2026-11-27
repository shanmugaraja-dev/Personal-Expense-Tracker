# 06 - QA & Polish Checklist Prompts

Use these prompts for the final quality verification pass before delivering the redesigned experience.

---

### Prompt 6.1: Comprehensive Mobile UX Walkthrough Audit
> **Role**: Lead QA Engineer  
> **Task**: Execute a complete mobile user journey walkthrough on 375px (iPhone SE), 390px (iPhone 14/15), and 430px (iPhone Pro Max) viewport widths.  
> **Verification Steps**:
> 1. **Authentication**:
>    - Does the AuthScreen fit cleanly without keyboard overlap?
>    - Are social login buttons and input fields easy to tap?
> 2. **Dashboard**:
>    - Is the hero balance immediately readable at a glance?
>    - Does month switching work smoothly without page jumps?
>    - Do budget bars display clear percentages and alerts?
> 3. **Quick Add Sheet**:
>    - Does the (+) button feel instantly responsive?
>    - Is the number keypad intuitive and fast?
>    - Does saving a transaction immediately update Dashboard and Activity?
> 4. **Activity / History**:
>    - Do filters apply instantly without layout stutter?
>    - Are transaction items clear and legible without horizontal scrolling?
> 5. **Vault**:
>    - Is switching between Accounts, Categories, and Transfers instant?
>    - Are bank balances clearly separated from category budgets?

---

### Prompt 6.2: Consistency & Design Token Audit
> **Role**: Design System Inspector  
> **Task**: Scan the entire codebase for design token violations.  
> **Acceptance Criteria**:
> - [ ] Font family: Only `Plus Jakarta Sans` for copy and `IBM Plex Mono` for tabular currency.
> - [ ] No orphan font sizes (e.g. arbitrary `text-[13px]`, `text-[15px]`).
> - [ ] Border radius uniformity: `rounded-2xl` for cards, `rounded-xl` for buttons/inputs, `rounded-3xl` for modals/sheets.
> - [ ] Minimum touch target of 44x44px for every interactive icon or button.
> - [ ] Zero horizontal overflow (`window.innerWidth === document.documentElement.clientWidth`).
> - [ ] Flawless light and dark mode parity.
