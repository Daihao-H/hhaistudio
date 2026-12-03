---
"hhai-studio": patch
---

Studio: Automatic crossfades now works on ordinary adjacent cuts. The timeline command adds 0.5-second dissolves and audio crossfades in one undoable edit, marks them on the timeline, and leaves existing transitions, authored fades, locked tracks, and clips too short for a full crossfade unchanged. Cuts at the same time on different tracks stay distinct when their transitions are read back.
