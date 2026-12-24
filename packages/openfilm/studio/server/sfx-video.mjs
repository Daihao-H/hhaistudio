// @ts-check
/**
 * 视频 → 同步音效（V3.7 任务书 D3，接口契约 v2）：把时间轴上的一段画面交给火山方舟的 Seed Audio 1.5，
 * 让它读画面里的动作，生成与动作同步的拟音与自然环境声。
 *
 *   POST /api/sfx-video            { projectId, from, to, text?, requestId }
 *     → 200 { ok: true, requestId, path, dur, model, seconds, reused? }
 *     → 4xx/5xx { ok: false, code, error, requestId? }
 *   GET  /api/sfx-video/<requestId>
 *     → 200 { ok: true, requestId, status, answer? }
 *     → 404 { ok: false, code: 'unknown-request', error }
 *
 * requestId 是「一次用户动作」的唯一号：同一次重试/断线重连用同一个，用户主动「重新生成」用新的一个。
 * 这一次（V3.7）修的是「一次请求到底做了几次」：
 *   - 执行权在解析完 body 之后同步取得（held 这个 Map 是同步的）：同一个 requestId 只有一个请求能往下走，
 *     不再有「两个请求都通过了检查、都还没登记」的窗口（E1-02：可能重复提交云端、重复计费）。
 *   - 复用只认 requestId，不再按「工程+区间+文字」猜是不是同一段：同一段换了镜头、用户主动「重新生成」，
 *     拿到的都是新的一次（E1-01：错复用旧音效）。
 *   - 每一次请求的记录写在工程里（.film/sfx-video/<requestId>.json）：服务重启、断线重来之后还能查到
 *     上一次做成了什么，客户端先查，而不是再上一次云。
 *   - 取消分四种：提交前取消（cancelled：什么都没上传、没有计费）、提交后中断（unknown：云端可能还在跑、
 *     可能继续计费）、做完（done）、失败（failed）。状态不明时绝不自动重发（E1-04）。
 *
 * 为什么自己先渲染一段无声视频，而不是把工程里的素材直接丢给云端：任务书要的是「时间轴最终可见画面」
 * （多层合成、裁剪、变速、倒放、转场都按工程实际播放的结果），只有渲染器画出来的才是它
 * （src/render.mjs；silent 表示不带声音——音效由云端照着画面生成，混进原声只会打架）。
 *
 * 守卫的顺序要紧：工程、区间、密钥都在渲染之前查完。没有密钥就不渲染、不调用云端、不产生任何计费。
 * 临时视频用完就删（finally），日志和返回体里不出现密钥、Authorization 或签名 URL。
 */
import { mkdir, mkdtemp, open, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { revOf } from './film.mjs';
import { createReadStream } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { listProjects, projectById } from './projects.mjs';
import { providerKey, readSettings } from './keys.mjs';
import { listProviders } from './providers/index.mjs';
import { writeExclusive } from './land-exclusive.mjs';
import { MODEL as ARK_MODEL } from './providers/doubao-ark.mjs';
import { render } from '../../src/render.mjs';
import { writeAtomic } from './atomic.mjs';

/** @typedef {import('./providers/contract.mjs').Provider} Provider */
/** @typedef {import('./providers/contract.mjs').RunResult} RunResult */
/** @typedef {import('./http.mjs').Req} Req @typedef {import('./http.mjs').Res} Res */

/**
 * 这一条路由的依赖。测试换掉它们，就不必联网、不必渲染、不必真的计费。
 * @typedef {{
 *   provider?: Provider,
 *   project?: (id: string) => Promise<{ id?: string, path: string }>,
 *   projects?: () => Promise<{ path: string }[]>,
 *   key?: string,
 *   render?: typeof render,
 *   signal?: AbortSignal,
 * }} SfxVideoDeps
 */

/**
 * 一条请求记录下来的样子（工程里的 .film/sfx-video/<requestId>.json）。
 * 状态机只有五种：running（在跑）/ done（做完了）/ failed（没做成）/ cancelled（提交前取消）/ unknown（状态不明）。
 * @typedef {{
 *   requestId: string,
 *   projectId: string,
 *   root: string,
 *   from: number,
 *   to: number,
 *   text: string,
 *   provider?: string,
 *   model?: string,
 *   status: 'running' | 'done' | 'failed' | 'cancelled' | 'unknown',
 *   pictureVersion?: string,
 *   candidateSha256?: string,
 *   submitted?: boolean,
 *   path?: string,
 *   dur?: number,
 *   seconds?: number,
 *   code?: string,
 *   error?: string,
 *   http?: number,
 *   startedAt: number,
 *   endedAt?: number,
 * }} SfxRecord
 * root：工程在哪（不写进文件：工程搬了家之后记录跟着工程走，路径是工程里的相对路径）。
 */

/**
 * 一次请求正在做的样子（只存在内存里：进程重启后没有了，磁盘上的记录才是真相）。
 * @typedef {{ requestId: string, projectId: string, from: number, to: number, text: string, startedAt: number }} Held
 */

/** 方舟的服务名：只有它能把画面读成同步音效。 */
const ARK_ID = 'doubao-ark';
/** 测试缝：只在环境变量里生效，E2 用它换一个服务商（只换云端那一段，其余全是真的）。没有它时行为与从前完全一样。 */
const PROVIDER_ENV = 'OPENFILM_SFX_PROVIDER_ID';
/** 方舟收的视频：4–360 秒。短了没有东西可听，长了它不收。 */
const MIN_SEC = 4;
const MAX_SEC = 360;
/** 音效落在工程里的哪里（工程内相对路径）。 */
const OUT_DIR = 'assets/audio/sfx';
/** 每一次请求的记录落在工程里的哪里（工程内相对路径）：服务重启后靠它回答「上一次做成了什么」。 */
const RECORD_DIR = '.film/sfx-video';
/** 一次云端调用最多等多久（Seed Audio 读视频要几分钟）。 */
const TIMEOUT_MS = 1_200_000;
/** 方舟一次最多收多少字。 */
const MAX_TEXT = 10_000;
/**
 * 默认的要求：照着画面里的动作出声。
 * 通篇只写「有什么声音」——方舟的 Seed Audio 没有负面提示词参数（B-20 第六节），写成「无对白、无人声」
 * 这种否定句，模型常常照词生声（实测就出过对白和配乐）。
 */
const DEFAULT_PROMPT = '参考视频中的可见动作和环境，按动作发生的时间生成同步拟音与自然环境声。保持镜头间空间感，突出可见物体接触、脚步、衣料摩擦和空气流动。整段是一层干净的环境同期声，声音全部来自画面里看得见的物体。输出覆盖所选时段。';

/**
 * 正在做的请求：执行权。同一时刻同一个 requestId 只能有一个在这里（这是同步的 Map，取到执行权不用等）。
 * @type {Map<string, Held>}
 */
const held = new Map();
/**
 * 做过的请求：快路径。工程里的记录才是真相，这里只是省得每次都去读工程。
 * @type {Map<string, SfxRecord>}
 */
const known = new Map();
/** 快路径最多留多少条：不让它一直长下去。 */
const KNOWN_MAX = 500;

/**
 * 视频 → 同步音效这一条路由（契约 v2）。
 * @param {Req} req @param {Res} res @param {string[]} parts @param {SfxVideoDeps} [deps]
 */
export async function sfxVideoRoute(req, res, parts, deps = {}) {
  /* 查询：只读已记录的状态，永远不触发云端调用 */
  if (req.method === 'GET' && parts.length === 1) {
    try { return await statusRoute(res, parts[0], deps); }
    catch (e) { return fail(res, e, parts[0]); }
  }
  if (parts.length) return fail(res, new HttpError(404, 'no such request', { code: 'bad-request' }));
  if (req.method !== 'POST') return fail(res, new HttpError(405, '这个请求是 POST。', { code: 'bad-request' }));
  /* 这一次的请求号：报错的答复里带着它，客户端才知道是哪一次 */
  const mark = { requestId: '' };
  try { return await makeRoute(req, res, deps, mark); }
  catch (e) { return fail(res, e, mark.requestId); }
}

/**
 * 做一段音效（同一次请求的重放也走这里）。
 * @param {Req} req @param {Res} res @param {SfxVideoDeps} deps @param {{ requestId: string }} mark 这一次的请求号
 */
async function makeRoute(req, res, deps, mark) {
  const body = /** @type {{ projectId?: unknown, from?: unknown, to?: unknown, text?: unknown, revision?: unknown, requestId?: unknown }} */ (await readJson(req));
  const projectId = str(body?.projectId);
  if (!projectId) throw new HttpError(400, '没有给工程（projectId）。', { code: 'bad-request' });
  const requestId = str(body?.requestId);
  if (!requestId) throw new HttpError(400, '这次请求没有请求号（requestId）：客户端要为「用户的每一个动作」生成一个，重试/断线重连用同一个，「重新生成」用新的一个。', { code: 'no-request-id' });
  if (!/^[\w-]{1,64}$/.test(requestId)) throw new HttpError(400, '请求号（requestId）只能有字母、数字、- 和 _，最多 64 个字。', { code: 'bad-request' });
  mark.requestId = requestId;

  const from = Number(body?.from);
  const to = Number(body?.to);
  if (!Number.isFinite(from) || !Number.isFinite(to)) throw new HttpError(400, 'from 和 to 要是工程时间轴上的秒（数字）。', { code: 'bad-request' });
  if (from < 0) throw new HttpError(400, 'from 不能是负的。', { code: 'bad-request' });
  if (to <= from) throw new HttpError(400, 'to 要在 from 之后。', { code: 'bad-request' });
  const seconds = to - from;
  /* 超限当场拒绝：不静默截断，也不拆成两次计费 */
  if (seconds > MAX_SEC) throw new HttpError(400, `这一段 ${seconds.toFixed(1)} 秒太长了：请缩短到 ${MAX_SEC} 秒以内（不会自动截断，也不会拆成两次计费）。`, { code: 'too-long' });
  if (seconds < MIN_SEC) throw new HttpError(400, `这一段只有 ${seconds.toFixed(1)} 秒，太短了：请至少选 ${MIN_SEC} 秒。`, { code: 'too-short' });

  const extra = str(body?.text);
  const prompt = extra ? `${DEFAULT_PROMPT}\n补充要求：${extra}` : DEFAULT_PROMPT;
  if (Array.from(prompt).length > MAX_TEXT) throw new HttpError(400, `要求太多字了（${Array.from(prompt).length} 字）：请删到 ${MAX_TEXT} 字以内。`, { code: 'bad-request' });

  /* 执行权：读完 body 之后、下一个 await 之前就拿到。Map 是同步的，两个同 requestId 的请求只有一个能
     往下走，不再有「都查过没有、都在等」的窗口（E1-02：可能重复提交云端、重复计费）。 */
  const ask = { requestId, projectId, from, to, text: extra };
  const running = held.get(requestId);
  if (running) {
    if (!sameAsk(running, ask)) throw new HttpError(409, '同一个请求号（requestId）带来的是另一段内容：每一次「重新生成」都要用新的请求号。', { code: 'request-mismatch' });
    throw new HttpError(409, '这一次正在做音效，等它做完再试（同一个请求号不会做第二次，不会两次计费）。', { code: 'busy' });
  }
  const before = known.get(requestId);
  if (before) return await replay(res, before, ask);

  held.set(requestId, { ...ask, startedAt: Date.now() });
  try {
    const find = deps.project ?? /** @type {NonNullable<SfxVideoDeps['project']>} */ (/** @type {unknown} */ (projectById));
    const project = await find(projectId).catch(() => null);
    if (!project?.path) throw new HttpError(404, '没有这个工程。', { code: 'no-project' });
    const root = project.path;

    const provider = await pickProvider(deps);
    if (!provider) throw new HttpError(400, `这个版本的 Studio 里没有这次要用的服务（${wantedId()}）：换一个有它的服务再来。`, { code: 'no-provider' });
    /* 密钥按被选中的那个服务商查：换了服务商就用它的密钥 */
    const key = deps.key !== undefined ? deps.key : (providerKey(provider, await readSettings())?.key ?? '');
    if (!key.trim()) throw new HttpError(400, `还没有配置${whoIs(provider)}的密钥：到「设置 → 服务」里填 ${provider.env}（或者在环境变量里设 ${provider.env}），再试一次。`, { code: 'no-key' });

    /* 这个请求号以前跑过没有（服务重启过、工程里还留着记录）：先看它做过没有，别再上一次云 */
    const earlier = await findRecord(requestId, root, deps);
    if (earlier) return await replay(res, earlier, { ...ask, provider: provider.id });

    /** @type {SfxRecord} */
    const record = {
      requestId, projectId, root, from, to, text: extra,
      provider: provider.id, model: ARK_MODEL, status: 'running', submitted: false, startedAt: Date.now(),
    };
    /* 跑之前就写进工程：跑着的时候客户端查得到，服务重启后也还查得到 */
    await saveRecord(record);

    const gone = clientGone(req, res, deps);
    try {
      const dir = await mkdtemp(join(tmpdir(), 'of-sfx-video-'));
      try {
        const clip = join(dir, 'clip.mp4');
        /* 还没提交给云端就断开了：什么都没上传，没有计费 */
        if (gone.signal.aborted) throw new HttpError(409, '这一次在提交给云端之前就取消了：没有上传，没有计费。要再来一次，请用「重新生成」（新的请求号，那是一次新的生成）。', { code: 'cancelled' });
        record.pictureVersion = await pictureVersion(root);
        if (body?.revision && body.revision !== revOf(await readFile(join(root, 'film.html'), 'utf8'))) {
          throw new HttpError(409, '工程已改变，请重新确认要生成音效的画面。', { code: 'picture-changed' });
        }
        await draw(root, from, to, clip, deps);
        const digest = createHash('sha256');
        for await (const chunk of createReadStream(clip)) digest.update(chunk);
        record.candidateSha256 = digest.digest('hex');
        if (record.pictureVersion !== await pictureVersion(root)) {
          throw new HttpError(409, '渲染期间工程画面已变化，请重新确认选区。', { code: 'picture-changed' });
        }
        if (gone.signal.aborted) throw new HttpError(409, '这一次在提交给云端之前就取消了：没有上传，没有计费。要再来一次，请用「重新生成」（新的请求号，那是一次新的生成）。', { code: 'cancelled' });

        const name = `sfx-${Math.round(from)}-${Math.round(to)}`;
        const ctx = {
          key,
          model: undefined,
          root,
          /* 断了连接就把云端那一次也停掉：状态不明，但别让它白跑 */
          signal: AbortSignal.any([AbortSignal.timeout(TIMEOUT_MS), gone.signal]),
          say: () => {},
          /* 临时视频在工程外：这里的 read 只读它自己给的那个绝对路径 */
          read: async (/** @type {string} */ path) => new Uint8Array(await readFile(path)),
        };
        /* 从这一刻起可能已经在云端跑着了：中断了就只能说状态不明，绝不自动重发 */
        record.submitted = true;
        await saveRecord(record);
        /** @type {RunResult} */
        let result;
        try {
          result = await provider.run('seed-audio', { out: name, mode: 'video-sfx', text: prompt, video: clip, 'video-seconds': seconds }, ctx);
        } catch (e) { throw cloudError(e, true, gone.signal.aborted); }
        const sound = (result?.files ?? []).find((f) => typeof f?.path === 'string' && f.path.endsWith('.wav')) ?? result?.files?.[0];
        if (!sound?.bytes) throw new HttpError(502, '方舟没有给出可用的音效文件。', { code: 'no-result' });
        /* 落盘用既有的排他创建：同名不覆盖，两次运行各留各的 */
        await mkdir(join(root, OUT_DIR), { recursive: true });
        const written = await writeExclusive(join(root, OUT_DIR, `${name}.wav`), sound.bytes).catch(async (e) => {
          /* 写坏了不留半截的正式产物 */
          await dropPartial(join(root, OUT_DIR), name);
          throw e;
        });
        const receipt = /** @type {{ model?: unknown, audios?: { dur?: unknown }[] }} */ (result.receipt ?? {});
        const dur = Number(result.index?.find((row) => row?.src)?.dur) || Number(receipt.audios?.[0]?.dur) || seconds;
        const model = typeof receipt.model === 'string' ? receipt.model : ARK_MODEL;
        record.status = 'done';
        record.path = inProject(root, written);
        record.dur = dur;
        record.seconds = dur;
        record.model = model;
        record.endedAt = Date.now();
        await saveRecord(record);
        remember(record);
        /* 执行权先还回去，再写答复：答复一到，客户端可能马上重放同一个请求号，
           那时它该拿到上一次的结果（reused），不该被说成「还在做」（busy）。 */
        held.delete(requestId);
        return json(res, 200, { ok: true, requestId, path: record.path, dur, model, seconds: dur, reused: false });
      } finally {
        /* 临时视频不留着：它是工程的一段画面，不该被别处捡去 */
        await rm(dir, { recursive: true, force: true });
      }
    } catch (e) {
      /* 提交之前的毛病（画不出来、临时文件夹建不出来）是这一次自己的事，不是云端的 */
      const err = e instanceof HttpError ? e
        : record.submitted ? cloudError(e, true, gone.signal.aborted)
          : new HttpError(500, `这一次没有做成音效：${e instanceof Error ? e.message : String(e)}`, { code: 'failed' });
      const code = String(err.extra?.code ?? 'bad-request');
      record.status = code === 'cancelled' ? 'cancelled' : code === 'state-unknown' ? 'unknown' : 'failed';
      record.code = code;
      record.error = err.message;
      record.http = err.status;
      record.endedAt = Date.now();
      await saveRecord(record).catch(() => {});
      remember(record);
      /* 这一次有了结果（成、败、取消、状态不明）：执行权还回去，重放同一个请求号能问到它 */
      held.delete(requestId);
      throw err;
    }
  } finally {
    /* 执行权还回去：不管成功、失败还是取消，下一次同 requestId 的请求都能接着问 */
    held.delete(requestId);
  }
}

/**
 * 查一次请求做到哪一步了（只读记录：永远不调用云端）。
 * @param {Res} res @param {string} requestId @param {SfxVideoDeps} deps
 */
async function statusRoute(res, requestId, deps) {
  if (!/^[\w-]{1,64}$/.test(requestId)) throw new HttpError(404, '没有这个请求的记录。', { code: 'unknown-request' });
  const record = await findRecord(requestId, '', deps);
  if (!record) throw new HttpError(404, '没有这个请求的记录。', { code: 'unknown-request' });
  return json(res, 200, {
    ok: true,
    requestId,
    status: record.status,
    ...(record.status === 'done' && record.path
      ? { answer: { ok: true, path: record.path, dur: record.dur, model: record.model, seconds: record.seconds } }
      : {}),
  });
}

/**
 * 同一次请求又来了：按记录回答，绝不自动重发。
 * @param {Res} res @param {SfxRecord} record @param {{ requestId: string, projectId: string, from: number, to: number, text: string, provider?: string }} ask
 */
async function replay(res, record, ask) {
  if (!sameAsk(record, ask)) throw new HttpError(409, '同一个请求号（requestId）带来的是另一段内容：每一次「重新生成」都要用新的请求号。', { code: 'request-mismatch' });
  if (record.status === 'done') {
    /* 复用前先看产物还在不在、还能不能读成 wav：产物没了就让人重新生成（那是新的一次生成），不偷偷再上一次云 */
    if (!(await artifactOk(record))) {
      throw new HttpError(409, '这个请求做好的音效已经不在工程里了（文件没了，或者读不出来了）：请用「重新生成」再做一次（那是一次新的生成，会再计费一次）。', { code: 'artifact-missing' });
    }
    return json(res, 200, { ok: true, requestId: record.requestId, path: record.path, dur: record.dur, model: record.model, seconds: record.seconds, reused: true });
  }
  if (record.status === 'running') throw new HttpError(409, '这一次正在做音效，等它做完再试（同一个请求号不会做第二次，不会两次计费）。', { code: 'busy' });
  if (record.status === 'cancelled') throw new HttpError(409, '这一次在提交给云端之前就取消了：没有上传，没有计费。要再来一次，请用「重新生成」（新的请求号，那是一次新的生成）。', { code: 'cancelled' });
  if (record.status === 'unknown') throw new HttpError(502, '这一次的状态不明：它可能已经在云端跑过了，可能继续计费。请先在方舟控制台确认，或用「查询已有结果」看看有没有已经做好的音效。', { code: 'state-unknown' });
  throw new HttpError(record.http ?? 502, record.error ?? '这一次没有做成音效。', { code: record.code ?? 'cloud-failed' });
}

/**
 * 找一条请求的记录：内存里的快路径先问，然后是工程里的（真相）。
 * @param {string} requestId @param {string} root 优先找这个工程（空：哪儿都找） @param {SfxVideoDeps} deps
 */
async function findRecord(requestId, root, deps) {
  const fast = known.get(requestId);
  if (fast) return fast;
  const roots = [];
  if (root) roots.push(root);
  for (const other of await projectRoots(deps)) if (!roots.includes(other)) roots.push(other);
  for (const one of roots) {
    const record = await loadRecord(one, requestId);
    if (record) { remember(record); return record; }
  }
  return null;
}

/**
 * 把记录写进工程：先写临时文件再改名，不留半截的文件。
 * @param {SfxRecord} record
 */
async function saveRecord(record) {
  const dir = join(record.root, ...RECORD_DIR.split('/'));
  await mkdir(dir, { recursive: true });
  /* 工程搬了家之后记录跟着工程走，所以不写工程在哪：路径是工程里的相对路径 */
  const { root, ...rest } = record;
  await writeAtomic(join(dir, `${record.requestId}.json`), `${JSON.stringify(rest, null, 2)}\n`);
}

/**
 * 读工程里的一条记录。磁盘上写着「在跑」说明上一次是做着做着断的（这个进程没在做它）：
 * 那就当状态不明——可能已经提交给云端了、可能还在计费，绝不自动重发。
 * @param {string} root @param {string} requestId
 */
async function loadRecord(root, requestId) {
  try {
    const raw = JSON.parse(await readFile(join(root, ...RECORD_DIR.split('/'), `${requestId}.json`), 'utf8'));
    if (!raw || typeof raw !== 'object') return null;
    const record = /** @type {SfxRecord} */ ({ ...raw, root });
    if (record.status === 'running') record.status = record.submitted ? 'unknown' : 'cancelled';
    return record;
  } catch { return null; }
}

/**
 * 记住一条做过的记录（快路径）：不让它一直长下去。
 * @param {SfxRecord} record
 */
function remember(record) {
  known.set(record.requestId, record);
  while (known.size > KNOWN_MAX) {
    const oldest = known.keys().next().value;
    if (oldest === undefined) break;
    known.delete(oldest);
  }
}

/**
 * 工程都在哪儿（查记录时一个一个看过去）。
 * @param {SfxVideoDeps} deps
 */
async function projectRoots(deps) {
  try {
    const listed = deps.projects ? await deps.projects() : await listProjects();
    const paths = listed.map((p) => p?.path).filter((p) => typeof p === 'string' && Boolean(p));
    return /** @type {string[]} */ (paths);
  } catch { return []; }
}

/**
 * 产物还在吗、还是不是 wav：只有 wav 的头（RIFF…WAVE）算数。
 * @param {SfxRecord} record
 */
async function artifactOk(record) {
  if (!record.path || !record.root) return false;
  const abs = join(record.root, record.path);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile() || info.size < 44) return false;
  const handle = await open(abs, 'r').catch(() => null);
  if (!handle) return false;
  try {
    const head = Buffer.alloc(12);
    const read = await handle.read(head, 0, 12, 0);
    if (read.bytesRead < 12) return false;
    return head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE';
  } catch { return false; }
  finally { await handle.close().catch(() => {}); }
}

/**
 * 写坏了以后不留半截的正式产物：把这一段里读不成 wav 的文件删掉（好好的那一份不动）。
 * @param {string} dir @param {string} name
 */
async function dropPartial(dir, name) {
  const files = await readdir(dir).catch(() => []);
  for (const file of files) {
    if (!file.startsWith(name) || !file.endsWith('.wav')) continue;
    const abs = join(dir, file);
    const ok = await wavHeader(abs);
    if (!ok) await rm(abs, { force: true }).catch(() => {});
  }
}

/**
 * 一个文件的头是不是 wav。
 * @param {string} abs
 */
async function wavHeader(abs) {
  const handle = await open(abs, 'r').catch(() => null);
  if (!handle) return false;
  try {
    const head = Buffer.alloc(12);
    const read = await handle.read(head, 0, 12, 0);
    return read.bytesRead === 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WAVE';
  } catch { return false; }
  finally { await handle.close().catch(() => {}); }
}

/**
 * 是不是同一个请求：工程、区间、文字（还有选了的服务商）都得一样。
 * @param {{ projectId?: string, from?: number, to?: number, text?: string, provider?: string }} one
 * @param {{ projectId?: string, from?: number, to?: number, text?: string, provider?: string }} two
 */
function sameAsk(one, two) {
  if (one.projectId !== two.projectId) return false;
  if (one.from !== two.from || one.to !== two.to) return false;
  if ((one.text ?? '') !== (two.text ?? '')) return false;
  /* 模型跟着服务商走：换了服务商就不是同一次请求了 */
  if (one.provider && two.provider && one.provider !== two.provider) return false;
  return true;
}

/**
 * 这次用哪个服务商。默认是火山方舟（只有它能把画面读成同步音效）。
 * OPENFILM_SFX_PROVIDER_ID 是测试缝：只在环境变量里生效，E2 用它换一个服务商（只换云端那一段，其余全是真的）；
 * 没有这个环境变量时，行为与从前完全一样。
 * @param {SfxVideoDeps} deps
 */
async function pickProvider(deps) {
  if (deps.provider) return deps.provider;
  const asked = (process.env[PROVIDER_ENV] ?? '').trim();
  const id = wantedId();
  const found = listProviders().find((p) => p.id === id);
  if (found) return found;
  /* 测试缝：环境变量指着 providers/ 下的一个模块时，用它当这一次的服务商 */
  if (asked && /^[a-z0-9-]+$/i.test(id)) {
    const module = await import(`./providers/${id}.mjs`).catch(() => null);
    const one = /** @type {any} */ (module)?.default;
    if (one && typeof one.run === 'function') return /** @type {Provider} */ (one);
  }
  return null;
}

/**
 * 这次要用的服务商是谁（测试缝指着的那个，没有就是火山方舟）。
 */
const wantedId = () => (process.env[PROVIDER_ENV] ?? '').trim() || ARK_ID;

/**
 * 服务商的名字：方舟在界面上叫火山方舟，别的用自己的名字。
 * @param {Provider} provider
 */
const whoIs = (/** @type {Provider} */ provider) => provider.id === ARK_ID ? '火山方舟' : (provider.name || provider.id);

/**
 * 客户端断开连接时：这一次要停下来。断开之前还没提交给云端 = 取消；提交之后 = 状态不明（可能还在计费）。
 * @param {Req} req @param {Res} res @param {SfxVideoDeps} deps
 */
function clientGone(req, res, deps) {
  const control = new AbortController();
  const stop = () => { if (!control.signal.aborted) control.abort(); };
  if (res.destroyed || req.aborted) stop();
  if (deps.signal) {
    if (deps.signal.aborted) stop();
    else deps.signal.addEventListener('abort', stop, { once: true });
  }
  /* 真服务器：请求被客户端掐了（body 没读完） */
  const on = /** @type {any} */ (req)?.on;
  if (typeof on === 'function') {
    try { req.on('aborted', stop); } catch { /* 不是真的请求：没有这件事 */ }
  }
  /* 连接断了（答复还没写出去）：客户端已经不在了 */
  const onRes = /** @type {any} */ (res)?.on;
  if (typeof onRes === 'function') {
    try {
      res.on('close', () => { if (!res.writableEnded) stop(); });
    } catch { /* 不是真的答复：没有这件事 */ }
  }
  return { signal: control.signal };
}

/**
 * 云端出了什么事，说成人话。状态不明的（网络断了、超时了、客户端断了）绝不自动重发：那次可能已经在云端跑过了，
 * 再来一次就是两次计费，要人去方舟控制台看过再决定。
 * @param {unknown} e @param {boolean} submitted @param {boolean} gone
 */
function cloudError(e, submitted, gone) {
  const why = e instanceof Error ? e.message : String(e);
  /* 还没提交：什么都没跑，不计费 */
  if (!submitted && /nothing was (uploaded|submitted)/i.test(why)) return new HttpError(400, `方舟没有收到这次请求：${why}`, { code: 'refused' });
  if (gone && submitted) {
    return new HttpError(502, `这次请求在提交给云端之后中断了（${why}）：这一次可能已经在云端跑过了，可能继续计费；请先在方舟控制台确认，或用「查询已有结果」看看有没有已经做好的音效。`, { code: 'state-unknown' });
  }
  if (/abort|cancel|timed out|timeout|fetch failed|ECONNRESET|ECONNREFUSED|socket hang up|network/i.test(why)) {
    return new HttpError(502, `${why}（这一次可能已经在云端跑过了，可能继续计费：请先在方舟控制台确认，或用「查询已有结果」看看有没有已经做好的音效。）`, { code: 'state-unknown' });
  }
  return new HttpError(502, `方舟没有做出音效：${why}`, { code: 'cloud-failed' });
}

/**
 * 工程里的相对路径：工程自己看这个路径，正斜杠 everywhere。
 * @param {string} root @param {string} abs
 */
const inProject = (/** @type {string} */ root, /** @type {string} */ abs) => relative(root, abs).split(sep).join('/');

/**
 * 一个字符串：不是字符串就算没有。
 * @param {unknown} value
 */
const str = (/** @type {unknown} */ value) => typeof value === 'string' ? value.trim() : '';

/**
 * 答不上来的时候：说清楚是哪一次、错在哪儿。
 * @param {Res} res @param {unknown} e @param {string} [requestId]
 */
function fail(res, e, requestId) {
  const status = e instanceof HttpError ? e.status : 500;
  const code = e instanceof HttpError ? String(e.extra?.code ?? 'bad-request') : 'failed';
  const error = e instanceof Error ? e.message : String(e);
  try {
    return json(res, status, { ok: false, code, error, ...(requestId ? { requestId } : {}) });
  } catch {
    /* 客户端已经走了：答复写不出去就算了，状态在工程里 */
    return undefined;
  }
}

/**
 * The rate the project plays at (its own settings), or null when it has none: the renderer then uses its default.
 * @param {string} root
 */
async function projectRate(root) {
  try {
    const raw = await readFile(join(root, '.film', 'settings.json'), 'utf8');
    const fps = Number(JSON.parse(raw)?.fps);
    return Number.isFinite(fps) && fps > 0 ? fps : null;
  } catch { return null; }
}

/**
 * 画这一段：时间轴上看得见的画面，无声。画不出来就是这一段没有画面。
 * @param {string} root @param {number} from @param {number} to @param {string} out @param {SfxVideoDeps} deps
 */
async function draw(root, from, to, out, deps) {
  const paint = deps.render ?? render;
  /* the rate the project plays at: the picture is rendered at it, or the sound lands off by a frame every second */
  const rate = await projectRate(root);
  try {
    await paint([root, `${from}-${to}`], /** @type {any} */ ({ out, silent: true, root, ...(rate ? { fps: rate } : {}) }));
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    /* 「这一段没有画面」跟「渲染器坏了」是两回事，分开说 */
    if (/nothing to render|no duration|has no end/i.test(why)) throw new HttpError(400, `这一段没有画面可以画（${why}）。`, { code: 'no-picture' });
    throw new HttpError(500, `这一段没有渲染出来：${why}`, { code: 'render-failed' });
  }
  const info = await stat(out).catch(() => null);
  if (!info?.isFile() || info.size === 0) throw new HttpError(400, '这一段没有画面可以画（渲染出来是空的）。', { code: 'no-picture' });
}


/** @param {string} root */
async function pictureVersion(root) {
  const hash = createHash('sha256');
  for (const name of ['film.html', '.film/settings.json']) {
    const data = await readFile(join(root, name)).catch(error => {
      if (error.code === 'ENOENT') return null;
      throw error;
    });
    hash.update(name).update(String(data?.length ?? -1));
    if (data) hash.update(data);
  }
  return hash.digest('hex');
}
