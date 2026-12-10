---
"hhai-studio": patch
---

Studio: when the performance profile already says this computer must save memory (low-memory mode, or VRAM mode `low`/`off`), the preview now degrades itself once — 540p proxies and half the drawn resolution — with the reason and a "restore original preview settings" entry in Settings › Performance. Effects are never skipped, exports still read the originals at full resolution, and a level picked by hand is never overridden (`previewAutoDegrade`).
