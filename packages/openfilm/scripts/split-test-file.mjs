/**
 * 把一份大测试文件按用例拆成「共享 kit + 若干测试文件」。
 *
 * 为什么：node --test 把整份文件当成一个 test 节点计时，文件总时长超过 --test-timeout 就整份红
 * （日志里表现为 `not ok N 文件 180000 ms :1:1`，子用例却全 ok）。两文件实测 190 s / 304 s，
 * 拆开让每份落在 120 s 内，则任何 180 s 预算的 CI 都能过。
 *
 * 做法：顶层非 test(...) 的代码全部搬进 <kit>（const/let/var/function 加 export，before(...) 变
 * export function setup()），test 块原文搬进分出来的文件；root/scratch 这类只在 setup 里赋值的
 * 状态靠 ESM 活绑定共享（kit 里 `export let`，用例文件里直接读同一个名字）。
 *
 * 切用例靠字符串/模板/注释感知的括号扫描，不用「列 0 的 }); 」这种行首猜测——这些文件里有大量
 * 内联 HTML 模板，行首碰巧是 `});` 会切坏。
 *
 * 分箱：用 --times 给实测日志（test-time-census.mjs 的输入），按真实耗时贪心装箱；--pin 先把绑死
 * 在某文件里的用例挑走。没有 --times 就按个数均分。
 *
 * 用法：
 *   node scripts/split-test-file.mjs --file src/x.test.mjs --kit x-test-kit.mjs
 *     [--times <census.txt>] [--pin name.test.mjs=<正则>]... [--rest-split 2 --rest-name x-part]
 *     [--rest x.test.mjs] [--dry]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';

const args = process.argv.slice(2);
const value = (name, fallback = '') => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : (args[at + 1] ?? fallback);
};
const list = (name) => {
  const out = [];
  for (let at = 0; at < args.length; at += 1) if (args[at] === `--${name}`) out.push(args[at + 1]);
  return out;
};

const dry = args.includes('--dry');
const file = resolve(value('file'));
const kitName = value('kit');
const restName = value('rest');
const restSplit = Number(value('rest-split', '0'));
const restPrefix = value('rest-name');
const timesFile = value('times');
const pins = list('pin').map((spec) => {
  const cut = spec.indexOf('=');
  return { name: spec.slice(0, cut), pattern: new RegExp(spec.slice(cut + 1), 'i'), tests: [] };
});
if (!file || !kitName || !(restName || (restSplit && restPrefix))) {
  throw new Error('--file --kit 必给；--rest，或 --rest-split N --rest-name prefix');
}

/* ---------- 括号扫描：跳过注释、'…'、"…"、`…`（含 ${} 嵌套） ---------- */

const skipRegex = (src, at) => {
  let scan = at + 1;
  let inClass = false;
  while (scan < src.length) {
    const char = src[scan];
    if (char === '\\') { scan += 2; continue; }
    if (char === '[') inClass = true;
    else if (char === ']') inClass = false;
    else if (char === '/' && !inClass) return scan + 1;
    else if (char === '\n') return scan;
    scan += 1;
  }
  return src.length;
};

/** `/` 后面跟的是正则还是除号：看上一个有效字符。 */
const regexAllowedAfter = /[(,=:[!&|?{};+\-*%~^<>]/;

const skipComment = (src, at) => {
  if (src[at + 1] === '/') {
    const end = src.indexOf('\n', at);
    return end === -1 ? src.length : end;
  }
  const end = src.indexOf('*/', at + 2);
  return end === -1 ? src.length : end + 2;
};

const skipString = (src, at) => {
  const quote = src[at];
  let scan = at + 1;
  while (scan < src.length) {
    if (src[scan] === '\\') { scan += 2; continue; }
    if (src[scan] === quote) return scan + 1;
    if (src[scan] === '\n') return scan;
    scan += 1;
  }
  return src.length;
};

const skipTemplate = (src, at) => {
  let scan = at + 1;
  while (scan < src.length) {
    if (src[scan] === '\\') { scan += 2; continue; }
    if (src[scan] === '`') return scan + 1;
    if (src[scan] === '$' && src[scan + 1] === '{') { scan = skipBraced(src, scan + 2); continue; }
    scan += 1;
  }
  return src.length;
};

/** 从 `(` / `{` 之后扫到配对的括号之后（里面可能还有字符串、模板、注释）。 */
const skipGroup = (src, at, open, close) => {
  let scan = at;
  let depth = 1;
  while (scan < src.length) {
    const char = src[scan];
    if (char === '/' && (src[scan + 1] === '/' || src[scan + 1] === '*')) { scan = skipComment(src, scan); continue; }
    if (char === '/' && regexAllowedAfter.test(src[scan - 1] ?? '(')) { scan = skipRegex(src, scan); continue; }
    if (char === "'" || char === '"') { scan = skipString(src, scan); continue; }
    if (char === '`') { scan = skipTemplate(src, scan); continue; }
    if (char === open) depth += 1;
    if (char === close) { depth -= 1; if (depth === 0) return scan + 1; }
    scan += 1;
  }
  return src.length;
};

/** 从 `{` 之后扫到配对的 `}` 之后（里面可能还有字符串、模板、注释）。 */
const skipBraced = (src, at) => skipGroup(src, at, '{', '}');

/** `test(` 的 `(` 之后扫到配对的 `)`，含紧随的 `;` 与换行。 */
const callEnd = (src, at) => {
  let scan = at;
  let depth = 0;
  let prev = '(';
  while (scan < src.length) {
    const char = src[scan];
    if (char === '/' && (src[scan + 1] === '/' || src[scan + 1] === '*')) { scan = skipComment(src, scan); continue; }
    if (char === '/' && regexAllowedAfter.test(prev)) { scan = skipRegex(src, scan); prev = '/'; continue; }
    if (char === "'" || char === '"') { scan = skipString(src, scan); prev = "'"; continue; }
    if (char === '`') { scan = skipTemplate(src, scan); prev = '`'; continue; }
    if (char === '(') depth += 1;
    if (char === ')') { depth -= 1; if (depth === 0) { scan += 1; break; } }
    if (char !== ' ' && char !== '\t' && char !== '\n') prev = char;
    scan += 1;
  }
  while (src[scan] === ';') scan += 1;
  if (src[scan] === '\n') scan += 1;
  return scan;
};

/** 顶层 `test(...)` 的字符区间。 */
function topLevelTests(src) {
  const found = [];
  let at = 0;
  let lineStart = true;
  let prev = ''; // 上一个有效字符，用来判断 `/` 是正则还是除号
  while (at < src.length) {
    const char = src[at];
    if (char === '\n') { lineStart = true; at += 1; continue; }
    if (char === '/' && (src[at + 1] === '/' || src[at + 1] === '*')) { at = skipComment(src, at); continue; }
    if (char === '/' && regexAllowedAfter.test(prev)) { at = skipRegex(src, at); lineStart = false; prev = '/'; continue; }
    if (char === "'" || char === '"') { at = skipString(src, at); lineStart = false; prev = "'"; continue; }
    if (char === '`') { at = skipTemplate(src, at); lineStart = false; prev = '`'; continue; }
    if (lineStart && src.startsWith('test(', at)) {
      const end = callEnd(src, at + 4);
      found.push({ start: at, end });
      at = end;
      lineStart = true;
      prev = ';';
      continue;
    }
    if (lineStart && src.startsWith('for (', at)) {
      // `for (…) test(…)` 这种一行注册多条用例的写法整块搬走；普通 for 循环照常放过
      const parensEnd = skipGroup(src, src.indexOf('(', at) + 1, '(', ')');
      let body = parensEnd;
      while (src[body] === ' ' || src[body] === '\t' || src[body] === '\n') body += 1;
      if (src.startsWith('test(', body)) {
        const end = callEnd(src, body + 4);
        found.push({ start: at, end });
        at = end;
        lineStart = true;
        prev = ';';
        continue;
      }
      at = parensEnd;
      lineStart = false;
      prev = ')';
      continue;
    }
    if (char !== ' ' && char !== '\t') { lineStart = false; prev = char; }
    at += 1;
  }
  return found;
}

const titleOf = (body) => {
  const hit = /^test\(\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(body);
  return hit ? hit[2] : null;
};

/* ---------- 实测耗时对齐 ---------- */

function attachTimes(tests) {
  if (!timesFile) return;
  const rows = readFileSync(timesFile, 'utf8').split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .map((line) => /(\S[^()]*?) \((\d+(?:\.\d+)?)ms\)$/.exec(line))
    .filter(Boolean)
    .map((hit) => ({ name: hit[1].replace(/^\S*?\s*/, (lead) => (/[\u4e00-\u9fff]/.test(lead) ? ' ' : lead)).trim(), ms: Number(hit[2]) }));
  let at = 0;
  for (const test of tests) {
    // 日志里混着嵌套用例的行，所以先在窗口里按名字认，认不到再按位置兜底。
    let pick = -1;
    for (let near = at; near < Math.min(at + 3, rows.length); near += 1) {
      const name = rows[near].name;
      if (name === test.name || test.name.includes(name) || name.includes(test.name)) { pick = near; break; }
    }
    const row = rows[pick === -1 ? at : pick];
    test.ms = row ? row.ms : 1000;
    at = pick === -1 ? at + 1 : pick + 1;
    if (at > rows.length) at = rows.length;
  }
}

/* ---------- 主流程 ---------- */

const source = readFileSync(file, 'utf8');
const spans = topLevelTests(source);
const tests = spans.map((span) => {
  const body = source.slice(span.start, span.end);
  return { name: titleOf(body) ?? `line ${source.slice(0, span.start).split('\n').length}`, body };
});
const code = spans.length
  ? source.slice(0, spans[0].start) + spans.map((span, at) => source.slice(span.end, spans[at + 1]?.start ?? source.length)).join('')
  : source;
attachTimes(tests);

if (args.includes('--list')) {
  const lineOf = (offset) => source.slice(0, offset).split('\n').length;
  for (const span of spans) {
    const body = source.slice(span.start, span.end);
    const last = body.trimEnd().split('\n').at(-1);
    console.log(`${lineOf(span.start)}–${lineOf(span.end)}  ${titleOf(body)?.slice(0, 50) ?? '(无标题)'}  …尾: ${last}`);
  }
  process.exit(0);
}

// 自检：行首 `test(` 加上 `for (…) test(…)` 这种一行注册多条用例的写法，要和切出来的区间数一致。
const declared = (source.match(/^test\(/gm) ?? []).length + (source.match(/^for \(.*\) test\(/gm) ?? []).length;
if (tests.length !== declared) throw new Error(`切出 ${tests.length} 个用例，但源码里的用例声明有 ${declared} 个：扫描没对齐`);
if (/^test\(/m.test(code)) throw new Error('剩下的代码里还有行首 test(：有调用例没被切出来');

/**
 * kit：非用例代码 → 模块。
 *
 * 两件事要做得精确，否则会改坏内联 HTML：① before(...) 换成 export function setup()；② 顶层声明加
 * export。这些文件里顶层辅助函数（page()/filmHtml()）内部有大段模板字符串，行首也长着 `const v = …`，
 * 所以必须按字符串/模板/注释感知的偏移来做，不能按行 grep。
 */
function asKit(text) {
  // ① before(...) → setup()（有的文件没有共享 setup，那就不造）
  const before = /^before\((async )?\(\) => \{/m.exec(text);
  let kitText = text;
  const exported = [];
  if (before) {
    const bodyOpen = before.index + before[0].length; // 紧跟 `{` 之后
    const bodyClose = skipBraced(text, bodyOpen) - 1; // 配对 `}` 的位置
    if (text[bodyClose] !== '}') throw new Error('before(...) 的配对括号没扫到');
    const tail = /^(\)?;?)/.exec(text.slice(bodyClose + 1))[0];
    kitText = `${text.slice(0, before.index)}export ${before[1] ? 'async ' : ''}function setup() {${text.slice(bodyOpen, bodyClose)}}${text.slice(bodyClose + 1 + tail.length)}`;
    exported.push('setup');
  }
  kitText = kitText.replace(/^import \{[^}]*\} from 'node:test';\n/m, ''); // kit 里不用 test/before

  // ② 顶层声明加 export（同一遍扫描顺带跳过字符串、模板、注释）
  let out = '';
  let at = 0;
  let depth = 0;
  let lineStart = true;
  let prev = '';
  while (at < kitText.length) {
    const char = kitText[at];
    if (char === '\n') { out += char; at += 1; lineStart = true; continue; }
    if (char === '/' && (kitText[at + 1] === '/' || kitText[at + 1] === '*')) {
      const end = skipComment(kitText, at);
      out += kitText.slice(at, end);
      at = end;
      continue;
    }
    if (char === '/' && regexAllowedAfter.test(prev)) {
      const end = skipRegex(kitText, at);
      out += kitText.slice(at, end);
      at = end;
      lineStart = false;
      prev = '/';
      continue;
    }
    if (char === "'" || char === '"') {
      const end = skipString(kitText, at);
      out += kitText.slice(at, end);
      at = end;
      lineStart = false;
      prev = "'";
      continue;
    }
    if (char === '`') {
      const end = skipTemplate(kitText, at);
      out += kitText.slice(at, end);
      at = end;
      lineStart = false;
      prev = '`';
      continue;
    }
    if (lineStart && depth === 0) {
      const rest = kitText.slice(at);
      const fn = /^(?:async )?function ([A-Za-z_$][\w$]*)/.exec(rest);
      const vars = /^(const|let|var) (.+)$/m.exec(rest.split('\n')[0]);
      if (fn) {
        exported.push(fn[1]);
        out += 'export ';
      } else if (vars && !/^[[{]/.test(vars[2])) {
        // 只登记 `=` 之前的名字：箭头函数的默认参数（`(name = 'Tiny', path = root) =>`）不是模块声明
        const head = vars[2].split('=')[0].replace(/;\s*$/, '');
        for (const piece of head.split(',')) {
          const named = /^\s*([A-Za-z_$][\w$]*)\s*$/.exec(piece);
          if (named) exported.push(named[1]);
        }
        out += 'export ';
      }
      lineStart = false;
    }
    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;
    if (char !== ' ' && char !== '\t') prev = char;
    out += char;
    at += 1;
  }
  return { text: out.replace(/\n{3,}$/, '\n'), exported: [...new Set(exported)] };
}

const kit = asKit(code);

const files = [];
for (const pin of pins) {
  files.push(pin);
  for (const test of tests) {
    if (pin.pattern.test(test.name) && !files.some((one) => one.tests.includes(test))) pin.tests.push(test);
  }
}
const rest = tests.filter((test) => !files.some((one) => one.tests.includes(test)));

const bins = [];
if (restSplit) {
  for (let at = 0; at < restSplit; at += 1) bins.push({ name: `${restPrefix}${restSplit > 1 ? `-${at + 1}` : ''}.test.mjs`, ms: 0, tests: [] });
  for (const test of [...rest].sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0))) {
    const bin = bins.reduce((least, one) => (one.ms < least.ms ? one : least));
    bin.ms += test.ms ?? 0;
    bin.tests.push(test);
  }
  for (const bin of bins) bin.tests.sort((a, b) => rest.indexOf(a) - rest.indexOf(b));
} else if (restName) {
  bins.push({ name: restName, tests: rest });
}

const summarize = (testsOfFile) => {
  const ms = testsOfFile.reduce((sum, test) => sum + (test.ms ?? 0), 0);
  return `${testsOfFile.length} 个用例${timesFile ? `，实测合计 ${(ms / 1000).toFixed(1)} s` : ''}`;
};
console.log(`切分 ${file}`);
console.log(`  非 test 代码 → ${kitName}（导出 ${kit.exported.length} 个）`);
for (const one of [...files, ...bins].filter((one) => one.tests.length)) console.log(`  ${basename(one.name)}: ${summarize(one.tests)}`);
const placed = [...files, ...bins].reduce((sum, one) => sum + one.tests.length, 0);
console.log(`  用例 ${tests.length} 个，落位 ${placed} 个`);
if (placed !== tests.length) throw new Error('有调用例没落位，先修分箱再写文件');
if (dry) process.exit(0);

const dir = dirname(file);
const sharedImports = source.split('\n').filter((line) => /^import /.test(line) && !/from 'node:test'/.test(line));
const write = (name, testsOfFile) => {
  const setupLine = kit.exported.includes('setup') ? ['before(setup);', ''] : [];
  const text = [
    "import { test, before } from 'node:test';",
    ...sharedImports,
    `import { ${kit.exported.join(', ')} } from './${basename(kitName)}';`,
    '',
    ...setupLine,
    testsOfFile.map((test) => test.body).join('\n'),
    '',
  ].join('\n');
  writeFileSync(join(dir, basename(name)), text);
  console.log(`写好 ${basename(name)}  ${summarize(testsOfFile)}`);
};
writeFileSync(join(dir, basename(kitName)), `${kit.text}\n`);
console.log(`写好 ${basename(kitName)}`);
for (const one of [...files, ...bins]) if (one.tests.length) write(one.name, one.tests);
