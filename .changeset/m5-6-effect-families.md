---
"hhai-studio": patch
---

Studio: the effect catalogue now has the family buckets M5-6 defines — `distort`, `stylize` and the reserved `temporal` — and ships the approved first batch: Ripple, Grain, Scanlines, Light leak, Posterize, Duotone and Negate. Each one is a real preview (an SVG filter part, or the `invert` filter function for Negate) that the export bakes from the same CSS, carries seeded/reproducible parameters, and is covered by unit and pixel-level render tests. Perspective (Keystone, Mirror) and temporal (Echo, Motion blur) are catalogue templates plus a backlog with their reasons — they are not shipped, and no filter is claimed to be done.
