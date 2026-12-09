---
"hhai-studio": patch
---

Studio: Every operation the studio writes today — keyframes (including motion presets and tracking), effects, layers, transitions, placement, alignment, template instances and the timeline's own edits (delete, split, paste, move, ripple trim, fades, links, speed, time remap, volume, captions, tracks, stage, audio detach, compound, multicam, AI separation and cutout) — is now audited for undo and redo, one row each in `lib/undo-audit.ts` with a test that drives the real edit engine and asserts the project before the edit, after undo, and after redo. Track locks, the agent's write lock and the history's bounds (including restoring an edit the agent made impossible) are covered as well; while the agent writes, ⌘Z and ⌘⇧Z are closed the same way the toolbar's buttons already were.
