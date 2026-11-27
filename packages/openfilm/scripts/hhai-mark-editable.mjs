/* hhai-mark-editable.mjs — inject the v2 editable metadata contract into HTML.
 *
 *   node hhai-mark-editable.mjs --dir=<project> [--shots=s01,s02] [--dry-run]
 *                               [--report=report.json] [--inject-edit=edit.js]
 *
 * For every [data-eid] element the script writes the full metadata set below,
 * taking every value from scenes/sNN.scene.json (the source of truth):
 *
 *   data-eid, data-label, data-kind, data-editable,
 *   data-anim-start, data-anim-end, data-anim-rise, data-anim-anchor,
 *   data-anim-channels (comma separated),
 *   data-base-text, data-base-src, data-base-color,
 *   data-base-font-size, data-base-left, data-base-top
 *
 * Re-running is idempotent: only the managed data-* attributes are replaced;
 * all other markup, text and assets are left untouched.  If a scene.json is
 * missing it is bootstrapped once from the DOM + window.HF.  This script is
 * standalone and is deliberately NOT imported by the openfilm CLI.
 */
import fs from "node:fs";
import path from "node:path";
import {
  DATA_ATTRS, VOID, parseCliArgs, parseElements, discoverShots, shotPaths,
  desiredAttributes, injectAttributes, validateValue, escapeAttr
} from "./hhai-editable-common.mjs";

const args = parseCliArgs();
const dir = path.resolve(args.dir || process.cwd());
const dryRun = args.flags.has("dry-run");
const shots = args.shots ? String(args.shots).split(",").filter(Boolean) : discoverShots(dir);
if (!shots.length) throw new Error(`no sNN.html pages found under ${dir}`);

const DEFAULT_CHANNELS = ["opacity", "translate", "scale", "rotate"];

function styleValue(style, prop) {
  if (!style) return null;
  const m = style.match(new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i"));
  return m ? m[1].trim() : null;
}

function readHF(html) {
  const m = html.match(/window\.HF\s*=\s*(\{[\s\S]*?\})\s*;/);
  if (!m) return {};
  try { return new Function("return (" + m[1] + ");")(); } catch { return {}; }
}

function bootstrap(html, shot, elements) {
  const cfg = readHF(html);
  const declared = new Map();
  (Array.isArray(cfg.items) ? cfg.items : []).forEach((it) => {
    if (it.eid || it.id) declared.set(it.eid || it.id, it);
  });
  return {
    shot,
    duration: typeof cfg.duration === "number" ? cfg.duration : 3,
    source: `scenes/${shot}.html`,
    elements: elements.map((el) => {
      const d = declared.get(el.eid) || {};
      const text = VOID.has(el.tag) ? "" : el.inner.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
      const style = el.attrs.get("style");
      return {
        eid: el.eid,
        kind: d.kind || (el.tag === "img" || el.tag === "video" ? "image" : "text"),
        selector: "#" + el.eid,
        label: el.attrs.get("aria-label") || text || el.eid,
        editable: d.editable !== false,
        base: {
          text,
          src: el.attrs.get("src") ?? null,
          color: styleValue(style, "color"),
          fontSize: styleValue(style, "font-size"),
          left: styleValue(style, "left"),
          top: styleValue(style, "top")
        },
        anim: {
          start: typeof d.start === "number" ? d.start : 0,
          end: typeof d.end === "number" ? d.end : (cfg.duration || 3),
          rise: typeof d.rise === "number" ? d.rise : 0,
          anchor: d.anchor || "center",
          channels: DEFAULT_CHANNELS.slice()
        }
      };
    })
  };
}

const report = { dir, dryRun, shots: [], total: 0, problems: [] };

for (const shot of shots) {
  const paths = shotPaths(dir, shot);
  if (!paths) throw new Error(`${shot}: page not found under ${dir}`);
  let html = fs.readFileSync(paths.html, "utf8");
  const elements = parseElements(html);
  if (!elements.length) throw new Error(`${shot}: no [data-eid] elements`);

  const seen = new Set();
  for (const el of elements) {
    if (seen.has(el.eid)) throw new Error(`${shot}: duplicate data-eid "${el.eid}"`);
    seen.add(el.eid);
    if (el.attrs.get("id") !== el.eid) throw new Error(`${shot}: data-eid "${el.eid}" needs id="${el.eid}"`);
  }

  let json = null;
  let bootstrapped = false;
  if (fs.existsSync(paths.json)) {
    try { json = JSON.parse(fs.readFileSync(paths.json, "utf8")); }
    catch (e) { throw new Error(`${shot}: invalid scene.json: ${e.message}`); }
  } else {
    json = bootstrap(html, shot, elements);
    bootstrapped = true;
  }
  const entries = new Map((json.elements || []).map((e) => [e.eid, e]));
  for (const el of elements) {
    if (!entries.has(el.eid)) throw new Error(`${shot}: ${el.eid} missing from scene.json`);
  }
  for (const eid of entries.keys()) {
    if (!seen.has(eid)) throw new Error(`${shot}: scene.json entry ${eid} has no DOM element`);
  }

  const byEid = new Map();
  for (const el of elements) {
    const desired = desiredAttributes(entries.get(el.eid));
    for (const [name, value] of desired) {
      const issue = validateValue(name, value);
      if (issue) report.problems.push(`${shot}/${el.eid}: ${issue}`);
    }
    byEid.set(el.eid, desired);
  }
  if (report.problems.length) throw new Error(`unsafe data-* value(s): ${report.problems.join(" | ")}`);

  const next = injectAttributes(html, elements, byEid);
  const changed = next !== html;
  if (changed && !dryRun) fs.writeFileSync(paths.html, next, "utf8");
  if (bootstrapped && !dryRun) fs.writeFileSync(paths.json, JSON.stringify(json, null, 2) + "\n", "utf8");

  if (args["inject-edit"] && !dryRun) {
    const src = String(args["inject-edit"]);
    const tag = `<script src="${escapeAttr(src)}"></script>`;
    if (!html.includes(tag)) {
      const withScript = next.replace(/<\/body>/i, `  ${tag}\n</body>`);
      fs.writeFileSync(paths.html, withScript, "utf8");
    }
  }

  report.shots.push({
    shot, elements: elements.length, sceneJson: path.relative(dir, paths.json),
    bootstrapped, htmlChanged: changed, attributes: Object.values(DATA_ATTRS)
  });
  report.total += elements.length;
  console.log(`${shot}: ${elements.length} elements, ${changed ? "metadata injected" : "already in sync"}${bootstrapped ? " (scene.json bootstrapped)" : ""}`);
}

if (args.report) fs.writeFileSync(path.resolve(args.report), JSON.stringify(report, null, 2) + "\n", "utf8");
console.log(`TOTAL ${report.total} editable elements; problems: ${report.problems.length}`);
if (report.problems.length) process.exit(1);
