---
"hhai-studio": patch
---

E2E captures now measure the picture, not the editor around it: the color key check hides the playback guides the same way it already hid the selection box, a capture puts the frame's style back only when that frame is still the one it photographed, a layer measurement waits for the preview to be laid out, and the canvas warm-up check waits for the timeline and preview to settle after the first switch. Assertions, thresholds, and skipped cases are untouched.
