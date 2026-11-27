# Prompt Engineering Suite: Mobile-First Redesign & Vibe Coding

Welcome to the prompt engineering library for **Money Manager (Gemini-App)**. This repository of prompts is designed to guide developers, designers, and AI coding assistants through brainstorming, architecting, implementing, debugging, and polishing a unified, mobile-first financial management experience.

---

## 🧭 Prompt Directory Structure

| File | Focus Area | When to Use |
| :--- | :--- | :--- |
| **[`01_BRAINSTORMING_AND_IDEATION.md`](./01_BRAINSTORMING_AND_IDEATION.md)** | UX/UI Ideation, Vibe Alignment, Mobile Ergonomics | When exploring layouts, gestures, visual tone, or feature ergonomics. |
| **[`02_DESIGN_SYSTEM_AND_TOKENS.md`](./02_DESIGN_SYSTEM_AND_TOKENS.md)** | Typography, Color Tokens, Cards, Spacing, Safe Areas | When defining or standardizing fonts, radius, borders, and dark mode palettes. |
| **[`03_MOBILE_FIRST_ARCHITECTURE_PLAN.md`](./03_MOBILE_FIRST_ARCHITECTURE_PLAN.md)** | Screen-by-Screen Mobile & Desktop Layout Architecture | When planning structural rewrites of screens, modals, and sheets. |
| **[`04_VIBE_CODING_IMPLEMENTATION.md`](./04_VIBE_CODING_IMPLEMENTATION.md)** | Rapid Iteration Prompts for Component Execution | When actively coding or prompting AI to rewrite components. |
| **[`05_DEBUGGING_AND_EDGE_CASES.md`](./05_DEBUGGING_AND_EDGE_CASES.md)** | Mobile Edge Cases, Touch Targets, Viewport & Keyboard | When diagnosing layout shifts, small buttons, iOS keyboard overlaps. |
| **[`06_QA_AND_POLISH_CHECKLIST.md`](./06_QA_AND_POLISH_CHECKLIST.md)** | Final Review, A11y, Performance, Micro-Interactions | Before merging or testing on real mobile devices. |

---

## 🎯 Core Design Principles

1. **Mobile-First Always**: Design for 360px–430px viewports first, then scale gracefully up to desktop (1024px+).
2. **Thumb Zone Ergonomics**: Primary actions (e.g. Quick Add, filters, bottom sheets) must sit within the lower 60% of the screen. Touch targets must be at least 44x44px.
3. **Typography Discipline**:
   - Primary UI: `Plus Jakarta Sans` (400, 500, 600, 700).
   - Numerical & Financial: `IBM Plex Mono` with `font-variant-numeric: tabular-nums`.
   - Max 5 font sizes across the entire app (`text-[11px]`, `text-xs`, `text-sm`, `text-base`, `text-xl`/`text-2xl`).
4. **Card & Surface Cohesion**:
   - Uniform border radii: `rounded-2xl` for standard cards, `rounded-3xl` for sheets and hero cards.
   - Consistent subtle borders (`border-slate-200/80` in light, `border-slate-800/80` in dark).
   - Unified background surfaces (`bg-slate-50` / `bg-[#090d16]`).
5. **No Mobile Tables**: Replace dense table rows with adaptive card lists featuring clear visual badges and timestamps.
