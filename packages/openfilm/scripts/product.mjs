#!/usr/bin/env node
// @ts-check
/**
 * Which product file this package ships. product.json says where the desktop app looks for updates: empty in the
 * repository, so a build of a checkout updates from nowhere. The published package carries that same file — our links,
 * our name — with the update source this project publishes in it; product.official.json holds that source, and it names
 * no upstream address: a package published from here must never send a user to the upstream project's servers.
 *
 *   node scripts/product.mjs publish    (prepack) writes the product file the published package carries
 *   node scripts/product.mjs official              the same file with the committed update source, no build override
 *   node scripts/product.mjs restore    (postpack) puts the kept product.json back
 *
 * HHAI_UPDATE_FEED names our own update address at build time (the base address of our own update channel); empty by
 * default, like every other address this project has not got yet.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PRODUCT = join(ROOT, 'product.json');
const OFFICIAL = join(ROOT, 'product.official.json');
/* .dev/ is git-ignored and not in the package */
const KEPT = join(ROOT, '.dev', 'product.json.kept');

/** The update source this project publishes: ours if the build names one, the committed official one otherwise. */
const updateSource = (build) => build || String(JSON.parse(readFileSync(OFFICIAL, 'utf8')).desktop?.updates ?? '');

/** Keep the checkout's own product.json aside and write the given one in its place. */
function writeInPlace(content) {
  mkdirSync(join(ROOT, '.dev'), { recursive: true });
  /* a pack that stopped half-way left the checkout's own file aside: keep that one, not the written one */
  if (!existsSync(KEPT)) copyFileSync(PRODUCT, KEPT);
  writeFileSync(PRODUCT, content);
}

/** Our own product file with the given update source in it. */
const withSource = (source) => {
  const product = JSON.parse(readFileSync(PRODUCT, 'utf8'));
  product.desktop = { ...(product.desktop ?? {}), updates: source };
  return `${JSON.stringify(product, null, 2)}\n`;
};

const step = process.argv[2];
if (step === 'publish') {
  /* the published file is our own file with the update source in it: the links and the name stay ours */
  writeInPlace(withSource(updateSource((process.env.HHAI_UPDATE_FEED ?? '').trim())));
} else if (step === 'official') {
  /* the official build's file: ours, with the committed update source and no build-time override */
  writeInPlace(withSource(updateSource('')));
} else if (step === 'restore') {
  if (existsSync(KEPT)) renameSync(KEPT, PRODUCT);
} else {
  console.error('Usage: node scripts/product.mjs publish | official | restore');
  process.exit(2);
}
