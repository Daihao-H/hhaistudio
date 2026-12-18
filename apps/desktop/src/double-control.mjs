/**
 * 双 Ctrl 聚光灯（T5）：Worker 的 `keys.json` 只记组合键，单独的修饰键不落盘（实测 Ctrl+C 有、裸 Ctrl 没有），
 * Electron 的 globalShortcut 又不收裸修饰键。所以这一层自己做：录制期间由一个独立的 PowerShell 小进程轮询
 * `GetAsyncKeyState(VK_CONTROL)`，把按下的时刻按行交给主进程，这里只做纯逻辑——多久算「双击」、双击如何切换。
 *
 * 口径（与上游 Tools3000 的操作一致）：400 ms 内按下两次 Ctrl = 一次切换；开着时再双击一次就关。
 */

/** 双击的间隔上限：再慢就是两次独立按键。 */
export const DOUBLE_CONTROL_MS = 400;

/**
 * 听键的那只手上交给 PowerShell 的脚本文本（不走 .ps1 文件：安装包把这些源码打进 asar，PowerShell 读不了 asar 里的路径）。
 * 每 20 ms 问一次 `GetAsyncKeyState(VK_CONTROL)`，按下就写一行 `ctrl <epoch ms>`；只读状态，不注入、不拦截。
 */
export const SPOTLIGHT_SCRIPT = `
$ErrorActionPreference = 'Stop'
Add-Type -Namespace W -Name U32 -MemberDefinition '[DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);'
Write-Output "watching $([DateTimeOffset]::Now.ToUnixTimeMilliseconds())"
$down = $false
while ($true) {
  $pressed = ([W.U32]::GetAsyncKeyState(0x11) -band 0x8000) -ne 0
  if ($pressed -and -not $down) {
    $down = $true
    Write-Output "ctrl $([DateTimeOffset]::Now.ToUnixTimeMilliseconds())"
    [Console]::Out.Flush()
  } elseif (-not $pressed) {
    $down = $false
  }
  Start-Sleep -Milliseconds 20
}
`;

/**
 * 一串按下时刻（ms，同一时间轴）里，哪些是「双击」的那一下：第二个按下的时刻，且与上一个相隔不超过 `gap`。
 * 三次连按的第三下重新算第一下（不是一次双击）。
 * @param {number[]} presses
 * @param {{ gap?: number }} [how]
 * @returns {number[]}
 */
export function doubleControlTimes(presses, { gap = DOUBLE_CONTROL_MS } = {}) {
  const sorted = [...presses].filter((at) => Number.isFinite(at) && at >= 0).sort((a, b) => a - b);
  /** @type {number[]} */
  const found = [];
  let previous = null;
  for (const at of sorted) {
    if (previous !== null && at - previous <= gap) {
      found.push(at);
      /* 双击已经用掉这两下：再按一下要重新开始一组 */
      previous = null;
      continue;
    }
    previous = at;
  }
  return found;
}

/**
 * 双击的切换点 → 聚光灯的段。第一次双击打开，第二次关上；录到结束还开着就以结束时刻收尾。
 * @param {number[]} toggles ms
 * @param {number} untilMs 录制结束的时刻
 * @returns {{ fromMs: number, toMs: number }[]}
 */
export function spotlightSpans(toggles, untilMs) {
  /** @type {{ fromMs: number, toMs: number }[]} */
  const spans = [];
  let open = null;
  for (const at of [...toggles].sort((a, b) => a - b)) {
    if (open === null) {
      open = at;
      continue;
    }
    if (at > open) spans.push({ fromMs: Math.round(open), toMs: Math.round(at) });
    open = null;
  }
  if (open !== null && untilMs > open) spans.push({ fromMs: Math.round(open), toMs: Math.round(untilMs) });
  return spans;
}

/** 小进程认识的键行：现在只有 `ctrl`，别的话（`watching …` 这样的启动提示）不是按键。 */
const WATCHED_KEYS = new Set(['ctrl']);

/**
 * 小进程吐出的一行 → 按下的时刻（epoch ms）。只认 `<名字> <epochMs>` 且名字是认识的键；别的行不算。
 * @param {string} line
 * @returns {{ key: string, atMs: number } | null}
 */
export function readWatchLine(line) {
  const m = /^([a-z]+)\s+(\d{10,})$/.exec(String(line ?? '').trim().toLowerCase());
  if (!m || !WATCHED_KEYS.has(m[1])) return null;
  return { key: m[1], atMs: Number(m[2]) };
}

/**
 * 把时刻换算到录制开始起的毫秒，并切掉录制之外的那些。
 * @param {number[]} presses epoch ms
 * @param {{ startedAt: number, endedAt: number }} when
 * @returns {number[]} ms since the start of the recording
 */
export function pressesWithin(presses, { startedAt, endedAt }) {
  return presses
    .filter((at) => at >= startedAt && at <= endedAt)
    .map((at) => at - startedAt);
}
