/* Shared helpers for the hhai editable-contract tools.
 *
 * Pure Node, no DOM library, no network.  Both hhai-mark-editable.mjs and
 * hhai-lint-editable.mjs use this module so "write data-*" and "check data-*"
 * agree on exactly the same mapping from scenes/sNN.scene.json.
 *
 * scene.json stays the source of truth: DOM attributes are generated from it
 * and checked against it in both directions.
 */
import fs from "node:fs";
import path from "node:path";

export const VOID = new Set(["img", "video", "audio", "input", "br", "hr", "source", "track", "embed"]);

/** The attribute form of every metadata key we manage. */
export const DATA_ATTRS = {
  eid: "data-eid",
  label: "data-label",
  kind: "data-kind",
  editable: "data-editable",
  animStart: "data-anim-start",
  animEnd: "data-anim-end",
  animRise: "data-anim-rise",
  animAnchor: "data-anim-anchor",
  animChannels: "data-anim-channels",
  baseText: "data-base-text",
  baseSrc: "data-base-src",
  baseColor: "data-base-color",
  baseFontSize: "data-base-font-size",
  baseLeft: "data-base-left",
  baseTop: "data-base-top"
};

const BASE_FIELDS = [
  ["text", "baseText"],
  ["src", "baseSrc"],
  ["color", "baseColor"],
  ["fontSize", "baseFontSize"],
  ["left", "baseLeft"],
  ["top", "baseTop"]
];
const ANIM_NUMBERS = ["start", "end", "rise"];
const ANIM_ATTR = { start: "animStart", end: "animEnd", rise: "animRise", anchor: "animAnchor", channels: "animChannels" };
const DEFAULT_CHANNELS = ["opacity", "translate", "scale", "rotate"];
const MANAGED_RE = /\s+data-(?:eid|label|kind|editable|anim-[\w-]+|base-[\w-]+)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const PROTOCOL_RE = /^\s*(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

export function escapeAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function decodeEntities(value) {
  return String(value)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** Parse an HTML open-tag attribute list into a lowercase-name Map. */
export function parseAttrs(raw) {
  const attrs = new Map();
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    attrs.set(m[1].toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return attrs;
}

/** All [data-eid] elements of a page, with source offsets for rewriting. */
export function parseElements(html) {
  const out = [];
  const openRe = /<([a-z][\w:-]*)\b([^>]*?)(\/?)>/gi;
  let m;
  while ((m = openRe.exec(html))) {
    const attrs = parseAttrs(m[2]);
    if (!attrs.has("data-eid")) continue;
    const tag = m[1].toLowerCase();
    const selfClosing = m[3] === "/" || VOID.has(tag);
    let inner = "";
    if (!selfClosing) {
      const closeRe = new RegExp(`</${tag}\\s*>`, "gi");
      closeRe.lastIndex = openRe.lastIndex;
      const close = closeRe.exec(html);
      if (close) inner = html.slice(openRe.lastIndex, close.index);
    }
    out.push({
      tag, attrs, eid: attrs.get("data-eid"), inner,
      openStart: m.index, openEnd: openRe.lastIndex,
      rawAttrs: m[2], slash: m[3]
    });
  }
  return out;
}

/** Refuse control characters and external/absolute protocols in data-* values. */
export function validateValue(name, value) {
  const s = String(value);
  if (CONTROL_RE.test(s)) return `${name}: control character`;
  if (PROTOCOL_RE.test(s)) return `${name}: external/absolute protocol (${s})`;
  return null;
}

/** scene.json element entry -> ordered [attribute-name, string-value] pairs. */
export function desiredAttributes(entry) {
  const a = new Map([[DATA_ATTRS.eid, String(entry.eid)]]);
  if (entry.label != null) a.set(DATA_ATTRS.label, String(entry.label));
  if (entry.kind != null) a.set(DATA_ATTRS.kind, String(entry.kind));
  a.set(DATA_ATTRS.editable, entry.editable === false ? "false" : "true");

  const anim = entry.anim || {};
  for (const k of ANIM_NUMBERS) {
    if (typeof anim[k] === "number" && Number.isFinite(anim[k])) a.set(DATA_ATTRS[ANIM_ATTR[k]], String(anim[k]));
  }
  if (anim.anchor === "left" || anim.anchor === "center") a.set(DATA_ATTRS.animAnchor, anim.anchor);
  if (Array.isArray(anim.channels) && anim.channels.length) {
    a.set(DATA_ATTRS.animChannels, anim.channels.join(","));
  }

  const base = entry.base || {};
  for (const [field, key] of BASE_FIELDS) {
    const v = base[field];
    if (v != null && v !== "") a.set(DATA_ATTRS[key], String(v));
  }
  return a;
}

/** DOM element -> metadata object (numbers parsed, missing fields stay null). */
export function metadataFromElement(el) {
  const a = el.attrs;
  const number = (name) => {
    const raw = a.get(name);
    if (raw == null || raw === "") return null;
    const n = Number(raw);
    return Number.isFinite(n) ? n : raw;
  };
  const meta = {
    eid: a.get(DATA_ATTRS.eid) ?? null,
    selector: a.has(DATA_ATTRS.eid) ? "#" + a.get(DATA_ATTRS.eid) : null,
    label: a.get(DATA_ATTRS.label) ?? null,
    kind: a.get(DATA_ATTRS.kind) ?? null,
    editable: a.has(DATA_ATTRS.editable) ? a.get(DATA_ATTRS.editable) !== "false" : null,
    base: {},
    anim: {}
  };
  for (const [, key] of BASE_FIELDS) {
    const v = a.get(DATA_ATTRS[key]);
    if (v != null) meta.base[key.replace(/^base/, "").replace(/^./, (c) => c.toLowerCase())] = v;
  }
  for (const k of ANIM_NUMBERS) {
    const v = number(DATA_ATTRS[ANIM_ATTR[k]]);
    if (v != null) meta.anim[k] = v;
  }
  const anchor = a.get(DATA_ATTRS.animAnchor);
  if (anchor != null) meta.anim.anchor = anchor;
  const channels = a.get(DATA_ATTRS.animChannels);
  if (channels != null) meta.anim.channels = channels.split(",").map((s) => s.trim()).filter(Boolean);
  return meta;
}

function sameNumber(a, b) {
  const x = Number(a), y = Number(b);
  return Number.isFinite(x) && Number.isFinite(y) && Math.abs(x - y) < 1e-9;
}

/** Bidirectional check: scene.json entry <-> the element's data-* attributes. */
export function compareElement(entry, el, shot) {
  const problems = [];
  const at = `${shot}/${entry.eid || el.eid}`;
  const a = el.attrs;
  if (entry.eid !== el.eid) problems.push(`${at}: scene.json eid "${entry.eid}" != DOM data-eid "${el.eid}"`);
  if (el.eid && a.get("id") !== el.eid) problems.push(`${at}: missing id="${el.eid}" on the element`);
  if (entry.selector && entry.selector !== "#" + el.eid) {
    problems.push(`${at}: scene.json selector "${entry.selector}" != "#${el.eid}"`);
  }

  const simple = [
    ["label", DATA_ATTRS.label],
    ["kind", DATA_ATTRS.kind]
  ];
  for (const [field, attr] of simple) {
    const want = entry[field] == null ? null : String(entry[field]);
    const got = a.get(attr) ?? null;
    if (want !== got) problems.push(`${at}: ${attr} scene.json=${JSON.stringify(want)} DOM=${JSON.stringify(got)}`);
  }
  const wantEditable = entry.editable === false ? "false" : "true";
  if (a.get(DATA_ATTRS.editable) !== wantEditable) {
    problems.push(`${at}: ${DATA_ATTRS.editable} scene.json=${wantEditable} DOM=${a.get(DATA_ATTRS.editable) ?? "absent"}`);
  }

  const base = entry.base || {};
  for (const [field, key] of BASE_FIELDS) {
    const want = base[field] == null || base[field] === "" ? null : String(base[field]);
    const got = a.get(DATA_ATTRS[key]) ?? null;
    if (want !== got) problems.push(`${at}: ${DATA_ATTRS[key]} scene.json=${JSON.stringify(want)} DOM=${JSON.stringify(got)}`);
  }

  const anim = entry.anim || {};
  for (const k of ANIM_NUMBERS) {
    const want = anim[k];
    const got = a.get(DATA_ATTRS[ANIM_ATTR[k]]);
    if (typeof want === "number") {
      if (got == null || !sameNumber(want, got)) problems.push(`${at}: ${DATA_ATTRS[ANIM_ATTR[k]]} scene.json=${want} DOM=${got ?? "absent"}`);
    } else if (got != null) problems.push(`${at}: ${DATA_ATTRS[ANIM_ATTR[k]]} unexpected in DOM (${got})`);
  }
  const wantAnchor = anim.anchor || "center";
  if (a.get(DATA_ATTRS.animAnchor) !== wantAnchor) {
    problems.push(`${at}: ${DATA_ATTRS.animAnchor} scene.json=${wantAnchor} DOM=${a.get(DATA_ATTRS.animAnchor) ?? "absent"}`);
  }
  const wantChannels = Array.isArray(anim.channels) && anim.channels.length ? anim.channels : DEFAULT_CHANNELS;
  const gotChannels = (a.get(DATA_ATTRS.animChannels) || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (wantChannels.join(",") !== gotChannels.join(",")) {
    problems.push(`${at}: ${DATA_ATTRS.animChannels} scene.json=${wantChannels.join(",")} DOM=${gotChannels.join(",")}`);
  }

  // Bidirectional safety: every managed value must be well-formed.
  for (const attr of Object.values(DATA_ATTRS)) {
    if (!a.has(attr)) continue;
    const issue = validateValue(attr, a.get(attr));
    if (issue) problems.push(`${at}: ${issue}`);
  }
  return problems;
}

/** Replace the managed data-* attributes of one open tag, preserving the rest. */
export function injectAttributes(html, elements, byEid) {
  let out = html;
  const sorted = elements.slice().sort((a, b) => b.openStart - a.openStart);
  for (const el of sorted) {
    const desired = byEid.get(el.eid);
    if (!desired) continue;
    const cleaned = el.rawAttrs.replace(MANAGED_RE, "");
    const additions = [...desired].map(([k, v]) => ` ${k}="${escapeAttr(v)}"`).join("");
    const tag = `<${el.tag}${cleaned}${additions}${el.slash}>`;
    out = out.slice(0, el.openStart) + tag + out.slice(el.openEnd);
  }
  return out;
}

/** Resolve a shot name to its page and scene.json paths. */
export function shotPaths(dir, shot) {
  const candidates = [
    path.join(dir, "scenes", `${shot}.html`),
    path.join(dir, `${shot}.html`)
  ];
  const html = candidates.find((p) => fs.existsSync(p));
  if (!html) return null;
  return { html, json: path.join(path.dirname(html), `${shot}.scene.json`) };
}

export function discoverShots(dir) {
  const found = new Set();
  for (const folder of [path.join(dir, "scenes"), dir]) {
    if (!fs.existsSync(folder)) continue;
    for (const name of fs.readdirSync(folder)) {
      const m = name.match(/^(s\d+)\.html$/i);
      if (m) found.add(m[1]);
    }
  }
  return [...found].sort();
}

export function parseCliArgs(argv = process.argv.slice(2)) {
  const args = { flags: new Set() };
  for (const token of argv) {
    const m = token.match(/^--([\w-]+)(?:=(.*))?$/);
    if (!m) continue;
    if (m[2] === undefined) args.flags.add(m[1]);
    else args[m[1]] = m[2];
  }
  return args;
}
