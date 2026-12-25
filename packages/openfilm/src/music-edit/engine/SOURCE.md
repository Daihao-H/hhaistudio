# musicfit (vendored)

- Upstream: https://github.com/MakersMCP/musicfit
- npm: `musicfit@0.3.6`
- License: MIT (see `LICENSE` in this folder)
- Vendored on: 2026-12-25
- Files: the upstream `skills/musicfit/scripts/lib/*` modules, plus its `LICENSE`, `README.md` and
  `package.json`. `plan-sections.cjs` and `plan4.cjs` are HHAIStudio's planners built on top of the
  upstream analysis and rendering primitives; they are not upstream files.

Why vendored: the engine is about 547 KiB, has no runtime dependencies beyond ffmpeg and Node >= 22,
and is loaded by `src/music-edit/index.mjs` through `createRequire`. Keeping it in `src` makes an
offline install and a `node --test` run behave the same way.

Do not edit the upstream modules in place. Put HHAIStudio behaviour in `src/music-edit/index.mjs` or
in the two `plan*.cjs` files, so a future upstream update can be diffed cleanly.
