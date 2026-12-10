---
"hhai-studio": patch
---

Studio: every parameter on the effect cards is now audited for preview/export coverage in `lib/effects/export-audit.ts` — 25 effects, 82 parameters, each either changing the CSS an export bakes or naming, with one i18n key shown on the card, why it cannot: the HSL plane's hue width and soft edge, its two denoise scalars, and the AI cut-out. A test drives the real composer and fails if a parameter neither paints nor declares a reason; the AI cut-out and preview-only strings are now translated in every locale.
