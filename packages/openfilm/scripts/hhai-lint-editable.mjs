/* hhai-lint-editable.mjs — verify the v2 editable metadata contract.
 *
 *   node hhai-lint-editable.mjs --dir=<project> [--shots=s01,s02]
 *                               [--report=report.json] [--scene-js=scenes/scene.js]
 *
 * Checks (static only; no browser, no CLI side effects):
 *   1. data-eid is unique per page and every [data-eid] has the same #id;
 *   2. scenes/sNN.scene.json <-> DOM data-* are identical in BOTH directions;
 *   3. every data-* value is free of control characters and external protocols;
 *   4. (when scene.js is found) frame(t) reads anim params from dataset each
 *      call, keeps the __resolveAnim channel, and writes only opacity/transform.
 *
 * Standalone tool; deliberately NOT imported by the openfilm CLI.
 */
import fs from "node:fs";
import path from "node:path";
import {
  parseCliArgs, parseElements, discoverShots, shotPaths, compareElement, validateValue
} from "./hhai-editable-common.mjs";

const args = parseCliArgs();
const dir = path.resolve(args.dir || process.cwd());
const shots = args.shots ? String(args.shots).split(",").filter(Boolean) : discoverShots(dir);
if (!shots.length) throw new Error(`no sNN.html pages found under ${dir}`);
const problems = [];
const fail = (msg) => { problems.push(msg); console.error("  ✗ " + msg); };
const pass = (msg) => console.log("  ✓ " + msg);

function stripComments(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function lintSceneJs(rel) {
  const file = path.isAbsolute(rel) ? rel : path.join(dir, rel);
  if (!fs.existsSync(file)) { fail(`scene.js not found at ${file}`); return; }
  const src = fs.readFileSync(file, "utf8");
  const body = (src.match(/function frame\(t\)\s*\{([\s\S]*?)\n  \}/) || [])[1] || "";
  if (!body) { fail("scene.js: cannot locate frame(t) body"); return; }
  const clean = stripComments(body);
  const required = ["animStart", "animEnd", "animRise", "animAnchor"];
  const missing = required.filter((k) => !new RegExp(`dataset\\.${k}\\b|getAttribute\\(\\s*["']data-anim-${k.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}`).test(clean));
  if (missing.length) fail(`scene.js frame(t) does not read dataset each frame: ${missing.join(",")}`);
  else pass("scene.js frame(t) reads dataset.animStart/End/Rise/Anchor each frame");

  if (!/style\.opacity\s*=/.test(clean) || !/style\.transform\s*=/.test(clean)) {
    fail("scene.js frame(t) must write style.opacity and style.transform");
  }
  const forbidden = /\btextContent\b|\binnerHTML\b|\binnerText\b|setAttribute\s*\(\s*["']src|\.src\s*=|style\.color|style\.font|requestAnimationFrame|\.animate\s*\(|commitStyles/;
  if (forbidden.test(clean)) fail("scene.js frame(t) writes a forbidden property or schedules animation");
  else pass("scene.js frame(t) stays pure (no WAAPI/rAF/commitStyles, no text/src/color/font writes)");

  if (!/__resolveAnim/.test(src)) fail("scene.js lost the __resolveAnim channel");
  else pass("scene.js keeps the __resolveAnim channel");
}

const report = { dir, shots: [], problems };
const sceneJs = args["scene-js"] || "scenes/scene.js";
if (fs.existsSync(path.isAbsolute(sceneJs) ? sceneJs : path.join(dir, sceneJs))) {
  console.log("[scene.js]");
  lintSceneJs(sceneJs);
}

for (const shot of shots) {
  console.log(`\n[${shot}]`);
  const paths = shotPaths(dir, shot);
  if (!paths) { fail(`${shot}: page not found`); continue; }
  if (!fs.existsSync(paths.json)) { fail(`${shot}: scene.json missing at ${paths.json}`); continue; }
  const html = fs.readFileSync(paths.html, "utf8");
  let json;
  try { json = JSON.parse(fs.readFileSync(paths.json, "utf8")); }
  catch (e) { fail(`${shot}: invalid scene.json: ${e.message}`); continue; }

  const elements = parseElements(html);
  if (!elements.length) fail(`${shot}: no [data-eid] elements`);
  const seen = new Set();
  for (const el of elements) {
    if (seen.has(el.eid)) fail(`${shot}: duplicate data-eid "${el.eid}"`);
    seen.add(el.eid);
    if (el.attrs.get("id") !== el.eid) fail(`${shot}: #${el.eid} is missing id="${el.eid}"`);
  }
  pass(`${shot}: ${elements.length} unique data-eid elements, all with matching #id`);

  // Safety applies to every data-* attribute on an editable element, managed or not.
  for (const el of elements) {
    for (const [name, value] of el.attrs) {
      if (!name.startsWith("data-")) continue;
      const issue = validateValue(name, value);
      if (issue) fail(`${shot}/${el.eid}: ${issue}`);
    }
  }

  const entries = new Map((json.elements || []).map((e) => [e.eid, e]));
  for (const el of elements) {
    const entry = entries.get(el.eid);
    if (!entry) { fail(`${shot}: DOM element ${el.eid} absent from scene.json`); continue; }
    const found = compareElement(entry, el, shot);
    found.forEach(fail);
  }
  for (const eid of entries.keys()) {
    if (!seen.has(eid)) fail(`${shot}: scene.json entry ${eid} has no DOM element`);
  }
  if (!problems.some((p) => p.startsWith(`${shot}/`))) {
    pass(`${shot}: scene.json <-> DOM data-* consistent in both directions`);
  }
  report.shots.push({ shot, elements: elements.length, entries: entries.size });
}

if (args.report) fs.writeFileSync(path.resolve(args.report), JSON.stringify(report, null, 2) + "\n", "utf8");
if (problems.length) {
  console.error(`\nFAILED: ${problems.length} problem(s).`);
  process.exit(1);
}
console.log("\nPASS: v2 editable metadata contract holds.");
