// ACE 预热时长补丁（P0-3）：把厂商写死的「预热跑一整窗 30.7 秒」改成可调，
// 由 HHAIStudio 启动服务时用 ACEMUSIC_WARMUP_SECONDS 指定秒数；未设＝厂商原行为。
//
// 打两处：模型库里的可搬运行时（新机器拷贝的源头）与本机 %LOCALAPPDATA% 里的运行副本
// （现在的进程实际跑这份）。幂等：重复跑不会叠加。
// 厂商运行时升级后需要重跑本脚本（engine.py 被覆盖时补丁会丢）。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const HASH = 'cfa520d88ea3246fe60605a87e6f67fcf5a1a7321899d1ea6bcd29f6cc689627';
const roams = [
  join('F:\\', 'HMXK', 'ACE-Music-V1-Flash', 'runtime', HASH, 'src', 'acemusic', 'engine.py'),
  join(homedir(), 'AppData', 'Local', 'acemusic', 'runtime', HASH, 'src', 'acemusic', 'engine.py'),
];

const MARK = '# HHAI warmup length';

const helper = `

${MARK}
def hhai_warmup_seconds():
    """HHAIStudio 的缩短预热：给了 ACEMUSIC_WARMUP_SECONDS 就只试唱这么长（秒）。
    0 或没设＝厂商原本的整窗预热；能省的是「语言模型按整窗长度出 token」的那一段。"""
    raw = os.environ.get("ACEMUSIC_WARMUP_SECONDS", "")
    try:
        value = float(raw)
    except (TypeError, ValueError):
        return 0.0
    return value if 0 < value < 600 else 0.0
`;

const framesOld = `            frames = WINDOW_FRAMES + HOP if self.args.fixed_window else WINDOW_FRAMES`;
const framesNew = `            frames = WINDOW_FRAMES + HOP if self.args.fixed_window else WINDOW_FRAMES
            ${MARK}：只试唱一小段，够把网络跑热、显存分配定下来即可
            warm_seconds = hhai_warmup_seconds()
            if warm_seconds > 0:
                frames = max(HOP + 64, int(round(warm_seconds * FRAME_RATE)))`;

const checkOld = `    def check_warmup(self, session):
        """The models are ready only after the warm-up song produced both expected windows."""
        expected = (`;
const checkNew = `    def check_warmup(self, session):
        """The models are ready only after the warm-up song produced both expected windows."""
        ${MARK}：缩短预热只要求它完整跑完并产出过音频，窗口形状由秒数决定，不再比整窗表
        if hhai_warmup_seconds() > 0:
            decoded = [(event["start"], event["end"]) for event in session.events if event["event"] == "decoder"]
            if session.status == "complete" and decoded:
                return
            detail = next(
                (event["message"] for event in session.events if event["event"] == "error"),
                decoded,
            )
            raise RuntimeError(f"warmup {session.status}, produced {detail}")
        expected = (`;

let patched = 0;
for (const file of roams) {
  if (!existsSync(file)) {
    console.log(`skip (missing): ${file}`);
    continue;
  }
  let text = readFileSync(file, 'utf8');
  const before = text;
  if (!text.includes(MARK)) {
    const anchor = 'from .timeline import CONTEXT, FRAME_RATE, HOP, SAMPLES_PER_FRAME, WINDOW_FRAMES';
    if (!text.includes(anchor)) throw new Error(`anchor missing in ${file}`);
    text = text.replace(anchor, anchor + helper);
    text = text.replace(framesOld, framesNew);
    text = text.replace(checkOld, checkNew);
  }
  if (text === before) {
    console.log(`already patched: ${file}`);
  } else {
    writeFileSync(file, text, 'utf8');
    console.log(`patched: ${file}`);
  }
  patched += 1;
}
console.log(`done, ${patched} file(s) seen`);
