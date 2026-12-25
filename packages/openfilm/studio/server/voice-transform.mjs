// @ts-check
/**
 * 声音转化 over HTTP (src/voice-transform.mjs does the work; this is its API and its refusals):
 *
 *   GET  /api/voice-transform/options    { abilities, semitoneMin, semitoneMax, semitonePrecise, defaultTargetDb, denoiseLevels }
 *   GET  /api/voice-transform/voices     { voices: [{ id, name, seconds, engine }] }   — the person's own voice library
 *   GET  /api/voice-transform/transcript { project, rel } → { text }                 — the words of a clip (its .vtt)
 *   GET  /api/voice-transform/presets    { project } → { presets: [{ id, name, ability, params }] }
 *   POST /api/voice-transform/presets    { project, name, ability, params } → { preset }
 *   DELETE /api/voice-transform/presets/<id> { project } → { ok: true }
 *   POST /api/voice-transform/start      { project, rel | targets: [{ rel }], ability, … } → { taskId }
 *   GET  /api/voice-transform/tasks/<id> { taskId, state, phase, progress, message?, result?, results?, error?, errorCode? }
 *   POST /api/voice-transform/cancel     { taskId } → { ok: true }
 *
 * **Several at once**: `targets` is a list of clips to treat the same way (they are done one after another, never in
 * parallel — the engine takes one at a time). The answer is in `results`, one entry per clip; `result` is the first of
 * them, so a single clip is still answered the way it always was.
 *
 * **换音色 in a batch**: every clip is spoken again in its own words — its own transcript beside it
 * (`assets/audio/clip.mp3` → `assets/audio/clip.vtt`), which is what `GET /transcript` reads too. `text` in the request
 * is only the fallback for a clip that has no transcript of its own.
 *
 * What the person asked for is checked before a task exists: the project is a folder, the source is a file inside it
 * (`inProject`, so a `../` or a link out of the project is refused), the ability is one of the five, and the numbers
 * are inside their range (src/voice-transform.mjs `readAsk`). One task at a time; the second is a 409 with a sentence
 * that says what to do.
 *
 * **The voice is named in two different ways, and they are not mixed up**: `voiceId` is a voice of this computer's own
 * library (its sample is read from there), `voiceSample` is a file inside the project. Both end up as a path to a sample
 * of the voice to speak in — nothing else is accepted, so a request cannot point the engine at an arbitrary file.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { HttpError, json, readJson } from './http.mjs';
import { projectFolder, sourceFile } from './separation.mjs';
import { inProject } from './files.mjs';
import { parseVtt, transcriptPath } from './transcripts.mjs';
import { explain, LocalError } from '../../src/local-errors.mjs';
import { pickModel, speak } from '../../src/local-engines.mjs';
import { listVoices, readVoice, voiceSamplePath, voicesRoot } from '../../src/voices.mjs';
import { makeRefTextFinder } from '../../src/voice-clone-ref.mjs';
import { breezeEngine, breezeFound, breezePort, breezeSpeech, breezeTranscribe, ensureBreeze, LICENSE_CODE } from './breeze.mjs';
import { seedvcConvert, seedvcFound } from './seedvc.mjs';
import { readPresets, removePreset, savePreset } from '../../src/voice-presets.mjs';
import {
  ABILITIES, DEFAULT_TARGET_DB, DENOISE_LEVELS, SEMITONE_MAX, SEMITONE_MIN, SEMITONE_PRECISE,
  cancelVoiceTransform, readAsk, runFfmpeg, startVoiceTransform, voiceTransformTask,
} from '../../src/voice-transform.mjs';

/** The status a refusal gets, by the code src/local-errors.mjs gives it. @type {Record<string, number>} */
const STATUS = {
  'model-missing': 424, 'weights-missing': 424, 'weights-broken': 424, 'runtime-missing': 424,
  'busy': 409, 'cancelled': 408, 'bad-request': 400, 'out-of-memory': 424, 'timeout': 504,
  'engine-failed': 500, 'sample-bad': 422, 'ffmpeg-missing': 424, 'disk-full': 507, 'voice-missing': 400,
};

/** @param {unknown} e */
function answer(e) {
  if (e instanceof HttpError) return e;
  const err = explain(e);
  return new HttpError(STATUS[err.code] ?? 500, err.message, {
    code: err.code,
    ...(err.action ? { action: err.action } : {}),
  });
}

/**
 * The sample of the voice to speak in: one of this computer's own voices (`voiceId`), or a file inside the project
 * (`voiceSample`). An empty string when neither was given — the ability that needs one says so by itself.
 * @param {string} project @param {Record<string, unknown>} body
 * @returns {string}
 */
function voiceSampleOf(project, body) {
  const id = typeof body.voiceId === 'string' ? body.voiceId.trim() : '';
  if (id) {
    const at = voiceSamplePath(id);
    if (!at) {
      throw new HttpError(400, '这个音色不在本机音色库里了。', { code: 'bad-request', action: '重新选一个音色，或重新上传样本。' });
    }
    return at;
  }
  const given = typeof body.voiceSample === 'string' ? body.voiceSample.trim() : '';
  if (!given) return '';
  /* 工程里的一个文件：和别的素材一样，不许指向工程外面 */
  return sourceFile(project, given);
}

/**
 * The engine that says the words in the wanted voice.
 *
 * **Breeze TTS 2 first**: this computer has VoiceLab (Breeze's own pack), and it is the one that reads a sample
 * and speaks in that voice — with the sample's own words as the reference, and the person's "语气" as a direction
 * it can follow. When VoiceLab is not there, the other cloning models this computer has are tried instead — the
 * person gets the voice engine they installed, not the one we wished for.
 *
 * Breeze clones from a sample **and** the sentence in it, so the words are needed: the voice's own record has them
 * (`meta.json`), and a sample without them is transcribed by VoiceLab's own faster-whisper (once per voice).
 * @type {import('../../src/voice-transform.mjs').VoiceTransformDeps}
 */
const deps = {
  speak: async ({ text, sample, out, emotion, seed, instruction, presetId, cfgScale, signal }) => {
    /* 描述式音色与 Breeze 预设：只有 Breeze TTS 2 会做。
       没有它就说清楚，**不静默退回克隆** —— 退回去做出来的是另一个人的声音（用户以为是自己描述的那个）。 */
    if (instruction || presetId) {
      if (!breezeFound()) {
        throw new LocalError(
          'runtime-missing',
          '这台电脑上还没有 Breeze TTS 2，描述式音色做不了。',
          '在 设置 → 服务 → 本机服务 里装好并启动 Breeze TTS 2，再试一次。',
        );
      }
      const { port } = await ensureBreeze({ signal });
      /* 描述与语气合成 VoiceLab 的一条指令（它只有这一个字段）：
         描述式 = 描述本身；预设 + 语气 = 克隆那个预设的音色再导戏。 */
      const said = presetId
        ? [emotion ?? ''].filter(Boolean).join(' ')
        : [instruction ?? '', emotion ?? ''].filter(Boolean).join(' ');
      await breezeSpeech({
        port,
        text,
        ...(said ? { instruction: said } : {}),
        ...(presetId ? { presetId } : {}),
        /* 引导强度：描述式与预设（导戏）都吃这一档。
           不传就是 breeze.mjs 自己的默认 1.0 —— 那也是 VoiceLab 的默认值。
           实测 4.0 会把声音推成「电话音」（基频冲到 400 Hz 以上，能量全挤在电话频带）。 */
        ...(typeof cfgScale === 'number' ? { cfgScale } : {}),
        ...(typeof seed === 'number' ? { seed } : {}),
        ...(signal ? { signal } : {}),
        out,
        timeoutMs: 300_000,
      });
      return out;
    }
    if (breezeFound()) {
      const { port } = await ensureBreeze({ signal });
      const refText = await refTextOf(sample, port, signal);
      if (!refText) {
        throw new LocalError('bad-request', 'Breeze TTS 2 需要知道这段参考录音里说了什么。', '在这个音色的参考文本里写下它说的话，或换一个音色引擎。');
      }
      await breezeSpeech({
        port,
        text,
        refAudio: sample,
        refText,
        /* Breeze 的「语气」就是一句自然语言的表演指令（IndexTTS 的情感向量是另一回事，这里不用） */
        ...(emotion ? { instruction: emotion } : {}),
        ...(typeof seed === 'number' ? { seed } : {}),
        ...(signal ? { signal } : {}),
        out,
        timeoutMs: 300_000,
      });
      return out;
    }
    const model = await pickModel('clon', 'indextts2').catch(() => pickModel('clon'));
    const made = await speak({
      text,
      out,
      voice: sample,
      model: model.id,
      ...(emotion ? { emotion } : {}),
      ...(typeof seed === 'number' ? { seed } : {}),
      ...(signal ? { signal } : {}),
    });
    return made.path;
  },
  convert: async ({ source, segment, target, out, strength, signal }) => {
    /* 变声只有 Seed-VC v2 会做：没有它就说清楚，不拿别的东西凑 ——
       别的引擎做的是「再念一遍」（换音色），不是变声；拿它冒充，做出来的就不是那个人了。 */
    if (!seedvcFound()) {
      throw new LocalError(
        'runtime-missing',
        '这台电脑上还没有 Seed-VC，变声做不了。',
        '在 设置 → 服务 → 本机服务 里装好并启动 Seed-VC v2，再试一次。',
      );
    }
    /* 先把这条片段在源文件里的那一段剪出来（没有就整段源文件）：变声是整段音频换音色，
       引擎只吃文件，不认「第几秒到第几秒」。 */
    const work = dirname(out);
    const cut = segment && segment.len > 0 ? segment : null;
    const piece = cut ? join(work, 'convert-piece.wav') : source;
    if (cut) {
      await runFfmpeg(['-ss', String(cut.in), '-t', String(cut.len), '-i', source, '-vn', '-c:a', 'pcm_s16le', '-ar', '22050', '-ac', '1', piece]);
    }
    const raw = join(work, 'convert-raw.wav');
    await seedvcConvert({
      source: piece,
      target,
      out: raw,
      ...(typeof strength === 'number' ? { strength } : {}),
      ...(signal ? { signal } : {}),
    });
    /* 变声后的长度就是原来那一段的长（表演是原人的），不用再配长；只把格式统一成工程里用的那种 */
    await runFfmpeg(['-i', raw, '-vn', '-c:a', 'pcm_s16le', '-ar', '44100', '-ac', '2', out]);
    return out;
  },
};

/**
 * What a sample says: the voice's own record first, then VoiceLab's own ears. One voice is asked once.
 * @param {string} sample
 * @param {number} port
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<string>}
 */
async function refTextOf(sample, port, signal) {
  const said = await refTextFinder(sample, port, signal);
  return said;
}

/** The finder, one per port (the port comes from the prefs and can be changed between two runs). */
const refTextFinders = new Map();

/**
 * The finder for a port: it remembers what it transcribed, so a batch in the same voice transcribes once.
 * @param {string} sample
 * @param {number} port
 * @param {AbortSignal | undefined} signal
 * @returns {Promise<string>}
 */
function refTextFinder(sample, port, signal) {
  let finder = refTextFinders.get(port);
  if (!finder) {
    finder = makeRefTextFinder({
      root: () => voicesRoot(),
      readVoice: (id) => readVoice(id),
      transcribe: async (at) => {
        const said = await breezeTranscribe({ audio: at, port, ...(signal ? { signal } : {}) });
        return said.text;
      },
    });
    refTextFinders.set(port, finder);
  }
  return finder(sample);
}

/**
 * The words a clip says, from the transcript beside it (`assets/audio/clip.mp3` → `assets/audio/clip.vtt`).
 *
 * **No transcript is not an error**: the clip simply has no words yet, so the answer is an empty text and the panel
 * asks the person for the line instead of failing.
 * @param {string} project @param {string} rel
 * @returns {string}
 */
function transcriptText(project, rel) {
  const at = inProject(project, transcriptPath(rel));
  if (!at) return '';
  let body = '';
  try { body = readFileSync(at, 'utf8'); } catch { return ''; }
  const read = parseVtt(body);
  return joinWords(read.lines.map((line) => line.text));
}

/** 中日韩的字符：它们之间不加空格（transcripts.mjs 的 joinParts 就是这么接的）。 */
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;

/** 批量换音色时给 readAsk 的一段占位文字：台词是每条各自的转写，不是一句。 */
const VOICE_TEXT_PLACEHOLDER = '（台词来自各自的转写）';

/**
 * Pieces of text joined as they are written: a space between words, none next to CJK.
 * @param {readonly string[]} parts
 * @returns {string}
 */
function joinWords(parts) {
  let out = '';
  for (const part of parts) out += out && !CJK.test(out.slice(-1)) && !CJK.test(part.slice(0, 1)) ? ` ${part}` : part;
  return out;
}

/**
 * The API above.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 * @param {{ speak?: (asked: { text: string, sample: string, out: string, emotion?: string, seed?: number, signal: AbortSignal, instruction?: string, presetId?: string }) => Promise<string>, convert?: (asked: { source: string, segment: { in: number, len: number } | null, target: string, out: string, strength?: number, signal: AbortSignal }) => Promise<string> }} [over]
 *   换一句话的口子：测试里换一个不会启动引擎的替身（起引擎要读 6 GB 权重，测试不该付这个钱）
 */
export async function voiceTransformRoute(req, res, parts, over = {}) {
  try {
    /* what the panel offers: the five ways, and the numbers each of them takes */
    if (parts.length === 1 && parts[0] === 'options' && req.method === 'GET') {
      /* 换音色 will be done by Breeze TTS 2 when this computer has VoiceLab; else by the local engines.
         The panel says which one, so the person knows what they are about to hear. */
      const clone = breezeFound() ? breezeEngine() : null;
      return json(res, 200, {
        abilities: ABILITIES,
        semitoneMin: SEMITONE_MIN,
        semitoneMax: SEMITONE_MAX,
        semitonePrecise: SEMITONE_PRECISE,
        defaultTargetDb: DEFAULT_TARGET_DB,
        denoiseLevels: DENOISE_LEVELS,
        cloneEngine: clone ? { id: clone.id, name: clone.name, license: clone.license, licenseCode: LICENSE_CODE } : null,
      });
    }
    /* this computer's own voices: the ones a clip can be spoken in */
    if (parts.length === 1 && parts[0] === 'voices' && req.method === 'GET') {
      const voices = listVoices().map((voice) => ({
        id: voice.id,
        name: voice.name,
        seconds: voice.duration ?? null,
        engine: voice.engine ?? null,
      }));
      return json(res, 200, { voices });
    }
    /* the words of a clip: what the person would have it say again (换音色要念的台词) */
    if (parts.length === 1 && parts[0] === 'transcript' && req.method === 'GET') {
      const query = new URL(req.url ?? '', 'http://studio').searchParams;
      const project = projectFolder(query.get('project'));
      const rel = query.get('rel') ?? '';
      sourceFile(project, rel);
      return json(res, 200, { text: transcriptText(project, rel) });
    }
    /* the project's own presets: a way + its numbers, kept beside the project */
    if (parts.length === 1 && parts[0] === 'presets' && req.method === 'GET') {
      const query = new URL(req.url ?? '', 'http://studio').searchParams;
      const project = projectFolder(query.get('project'));
      return json(res, 200, { presets: readPresets(project) });
    }
    if (parts.length === 1 && parts[0] === 'presets' && req.method === 'POST') {
      const body = /** @type {Record<string, unknown> | null} */ (await readJson(req));
      const project = projectFolder(body?.project);
      const preset = savePreset(project, {
        name: typeof body?.name === 'string' ? body.name : '',
        ability: typeof body?.ability === 'string' ? body.ability : '',
        params: body?.params && typeof body.params === 'object' ? body.params : {},
      });
      return json(res, 200, { preset });
    }
    if (parts.length === 2 && parts[0] === 'presets' && req.method === 'DELETE') {
      const body = /** @type {Record<string, unknown> | null} */ (await readJson(req));
      const project = projectFolder(body?.project);
      removePreset(project, parts[1]);
      return json(res, 200, { ok: true });
    }
    if (parts.length === 1 && parts[0] === 'start' && req.method === 'POST') {
      const body = /** @type {Record<string, unknown> | null} */ (await readJson(req));
      const project = projectFolder(body?.project);
      /* 一次处理多条：`targets` 给的是好几段对白（工程里的相对路径）；不给时仍是这一段。
         每条还可以带自己的台词（`text`）：人在对话框里改过的那一份，只有它该念的字。 */
      const wanted = Array.isArray(body?.targets)
        ? body.targets.map((one) => (one && typeof one === 'object'
          ? {
            rel: String(/** @type {any} */ (one).rel ?? ''),
            text: String(/** @type {any} */ (one).text ?? '').trim(),
            /* 这一条在源文件里的那一段（秒）：换音色要正好念这一段 */
            segment: /** @type {any} */ (one).segment ?? null,
          }
          : { rel: '', text: '', segment: null }))
        : [{ rel: typeof body?.rel === 'string' ? body.rel : '', text: '', segment: null }];
      if (!wanted.length) {
        throw new HttpError(400, '没有给要处理的音频。', { code: 'bad-request', action: '选工程里的一段音频再试。' });
      }
      const list = wanted.map((one) => ({ ...one, source: sourceFile(project, one.rel) }));
      const asked = { ...(body ?? {}) };
      /* 换音色与变声：先把「用哪个音色」变成一个样本文件，再交给参数校验 */
      if (asked.ability === 'voice' || asked.ability === 'convert') asked.voiceSample = voiceSampleOf(project, asked);
      /* 一次多条时，台词是每条各自的转写（各自念各自的那句），`text` 只是没有转写时的兜底。
         readAsk 要求 voice 有文字（单条的老规矩），所以批量且没给 text 时先给它一段占位的过这一关，
         校验完再拿掉——拿掉之后核心模块就知道「连兜底也没有」。 */
      const many = list.length > 1;
      const voiceBatch = many && asked.ability === 'voice';
      const givenText = String(asked.text ?? '').trim();
      const ask = readAsk(voiceBatch && !givenText ? { ...asked, text: VOICE_TEXT_PLACEHOLDER } : asked);
      if (voiceBatch && !givenText) delete ask.text;
      return json(res, 200, {
        taskId: startVoiceTransform({
          project, rel: list[0].rel, source: list[0].source, ask,
          /* 每条的台词是它自己旁边的转写文件：核心模块不认转写文件的名字，那一层的事 */
          deps: {
            ...deps,
            ...(typeof over.speak === 'function' ? { speak: over.speak } : {}),
            ...(typeof over.convert === 'function' ? { convert: over.convert } : {}),
            text: async ({ rel }) => transcriptText(project, rel),
          },
          targets: list,
        }),
      });
    }
    if (parts.length === 2 && parts[0] === 'tasks' && req.method === 'GET') {
      const task = voiceTransformTask(parts[1]);
      if (!task) throw new HttpError(404, '没有这个声音转化任务。', { code: 'bad-request' });
      return json(res, 200, task);
    }
    if (parts.length === 1 && parts[0] === 'cancel' && req.method === 'POST') {
      const body = /** @type {{ taskId?: unknown } | null} */ (await readJson(req));
      const taskId = typeof body?.taskId === 'string' ? body.taskId : '';
      if (!taskId) throw new HttpError(400, '没有给 taskId。', { code: 'bad-request' });
      if (!cancelVoiceTransform(taskId)) throw new HttpError(404, '没有这个声音转化任务。', { code: 'bad-request' });
      return json(res, 200, { ok: true });
    }
    throw new HttpError(404, 'no such voice transform request', { code: 'bad-request' });
  } catch (e) {
    throw answer(e);
  }
}
