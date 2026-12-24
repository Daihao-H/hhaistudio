// @ts-check
/**
 * What a failure a person can act on says: one line in Chinese, and what to do next. Every local run (a model, an engine,
 * a voice) ends in one of these, so Studio shows a sentence the person can act on — never a stack, never a command line.
 *
 *   code             what it is                                what the person does next
 *   model-missing    the model is not installed               设置 → 服务 → 本机服务 → 安装
 *   weights-missing  the weights are not on this computer     设置 → 服务 → 本机服务 → 填写权重目录
 *   weights-broken   the weights are there but cannot be read 重新下载这个模型的权重
 *   engine-missing   the engine is not on this computer       安装引擎，或用环境变量指向它
 *   engine-crashed   the engine died on this build/model      需要 Vulkan 显卡；更新驱动后重试
 *   engine-failed    the engine ran and said no               看日志里的最后几行
 *   runtime-missing  the engine's own runtime is missing      装好它的运行环境（Python 等）
 *   ffmpeg-missing   ffmpeg is not on this computer           装好 ffmpeg，或让应用用自己的那一份
 *   voice-missing    no voice was named for this run          在音色库里选一个音色
 *   sample-bad       the sample audio cannot be used          换一个 5 到 60 秒、干净的人声样本
 *   bad-request      what was asked for is not whole          把缺的那一项补上，再试一次
 *   too-long         the audio is longer than allowed         换短一点的音频
 *   out-of-memory    not enough memory                         关掉别的程序，或换更小的模型
 *   timeout          it took too long                         调小时长，或换更快的引擎
 *   cancelled        the person stopped it                     （不用做什么）
 *   unknown          something else                            看日志
 *
 * `explain` turns whatever was thrown into one of these; the text it keeps is the last of what the engine said, never the
 * whole of it.
 */

/** A failure a person can act on. */
export class LocalError extends Error {
  /**
   * @param {string} code what it is (see the table above)
   * @param {string} message one line in Chinese
   * @param {string} [action] what to do next (one line, in Chinese)
   * @param {{ detail?: string }} [extra] the engine's own last words, kept for the log
   */
  constructor(code, message, action = '', extra = {}) {
    super(message);
    this.name = 'LocalError';
    this.code = code;
    this.action = action;
    /** @type {string} */
    this.detail = extra.detail ?? '';
  }
}

/** The last `n` lines of what an engine said, in one line, for the log. @param {string} said @param {number} [n] */
export const lastLines = (said, n = 3) => String(said ?? '').trim().split(/\r?\n/).filter(Boolean).slice(-n).join(' ').slice(0, 600);

/**
 * What a failure is, in words the person can act on. Thrown errors that already are a LocalError are kept as they are.
 * @param {unknown} e
 * @returns {LocalError}
 */
export function explain(e) {
  if (e instanceof LocalError) return e;
  const said = e instanceof Error ? e.message : String(e);
  const detail = e instanceof Error && e.stack ? e.stack : said;
  /* the engine's own words are the last line of what it said: they are kept for the log, not for the screen */
  if (/HHAI_AUDIOCPP_DIR|audiocpp is not on this computer/i.test(said)) {
    return new LocalError('engine-missing', '本机没有装音频引擎（audio.cpp）。', '安装它，或用环境变量 HHAI_AUDIOCPP_DIR 指向它所在的目录。', { detail });
  }
  if (/HHAI_SFX_WEIGHTS|No .* weights on this computer/i.test(said)) {
    return new LocalError('weights-missing', '本机没有找到这个模型的权重文件。', '到 设置 → 服务 → 本机服务 里填写权重目录，或把 GGUF 放进权重目录。', { detail });
  }
  /* 权重在，但读不出来（下载了一半、版本不对、不是 GGUF） */
  if (/failed to (load|open|read|map).*\.gguf|invalid (gguf|magic)|unexpected (file )?size|bad magic|not a (valid )?gguf|gguf.*corrupt|corrupt.*gguf/i.test(said)) {
    return new LocalError('weights-broken', '这个模型的权重文件读不出来（可能没下完，或版本不对）。', '把这个模型的权重删掉，重新下载一次。', { detail });
  }
  /* ffmpeg 不在这台机器上（既不在 PATH，也不在应用自带的 runtime 里） */
  if (/ffmpeg-missing|ffmpeg.*not found|ffmpeg.*not on the PATH|ENOENT.*ffmpeg/i.test(said)) {
    return new LocalError('ffmpeg-missing', '本机没有找到 ffmpeg（处理音频和图片要用的那个程序）。', '装好 ffmpeg 并放进 PATH，或让应用用上它自带的 runtime\\ffmpeg。', { detail });
  }
  /* ffmpeg 在，但它自己报错（样本读不出来、编码不认）：src/shared.mjs 抛的是 `ffmpeg: <stderr>`，
     此前任何分支都不认，落 unknown */
  if (/^ffmpeg:/i.test(said)) {
    return new LocalError('engine-failed', '音频处理没有完成（ffmpeg 报错）。', '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail });
  }
  /* onnxruntime 的 WebAssembly 运行时不在（抠图与转写要用它） */
  if (/ort\.wasm|onnxruntime|\.wasm(\b|['"])|Failed to fetch.*wasm|Cannot find module.*wasm/i.test(said)) {
    return new LocalError('runtime-missing', '本机缺少本地模型的运行组件（onnxruntime 的 WebAssembly）。', '到 设置 → 服务 → 本机服务 里重新安装这个模型，把运行组件一起装上。', { detail });
  }
  if (/崩溃|ACCESS_VIOLATION|0xC0000005|crashed/i.test(said)) {
    return new LocalError('engine-crashed', '这个模型在当前引擎上跑不起来（引擎崩溃）。', '换用 CUDA 版引擎，或改用别的模型家族。', { detail });
  }
  /* Windows：进程根本没起来 —— 缺 DLL（0xC0000135 / STATUS_DLL_NOT_FOUND）或位数不对（0xC000007B）。
     这跟「CPU 指令集」是两件事，别把一句 Vulkan 显卡的建议当成结论。 */
  if (/0xc0000135|0xc000007b|STATUS_DLL_NOT_FOUND|vulkan-1\.dll|缺运行库/i.test(said)) {
    return new LocalError('runtime-missing', '引擎启动不起来：这台电脑缺它要的运行库（多为 Vulkan 运行库或 VC++ 运行库）。', '装最新的显卡驱动（NVIDIA/AMD 驱动都自带 Vulkan 运行库），再装一次 VC++ 2015-2022 x64 运行库，然后重试。', { detail });
  }
  if (/out of memory|OutOfMemory|CUDA out of memory|显存/i.test(said)) {
    return new LocalError('out-of-memory', '显存（或内存）不够，这次没能做完。', '关掉占显存的程序，或换一个更小的模型。', { detail });
  }
  if (/timeout|timed out|超时/i.test(said)) {
    return new LocalError('timeout', '这次做得太久了，已经停下。', '把时长调短一些，或换一个更快的引擎。', { detail });
  }
  /* 引擎没吐 JSON 时的兜底文案（"the model stopped: ..."）不是用户取消：真正的取消由调用方显式抛
     LocalError('cancelled')（local-run/local-models 的子进程信号分支）。这里只认明确的取消信号，
     否则含 stopped 的真实引擎/权重错误会被一律吞成「这次生成被停掉了」。 */
  if (/the model stopped|engine.*(?:stopped|did not answer|no answer)/i.test(said)) {
    return new LocalError('engine-failed', '引擎没有给出这次生成的结果。', '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail });
  }
  if (/cancelled|已取消|取消|aborted/i.test(said)) {
    return new LocalError('cancelled', '这次生成被停掉了。', '（不用做什么；改了参数可以再来一次。）', { detail });
  }
  if (/No local model|not installed|install one in Studio/i.test(said)) {
    return new LocalError('model-missing', '本机还没有安装这类模型。', '到 设置 → 服务 → 本机服务 里安装。', { detail });
  }
  if (/python|runtime|ModuleNotFound|No module named/i.test(said)) {
    return new LocalError('runtime-missing', '引擎缺了它自己的运行环境。', '把它的运行环境装好（Python 与依赖），再试一次。', { detail });
  }
  return new LocalError('unknown', '这次没有做成，引擎也没有说清原因。', '看日志里的最后几行（~/.hhai-studio/logs/local-models.log）。', { detail });
}

/**
 * The same, as the thing the API answers with: what went wrong, in one line, and what to do next.
 * @param {unknown} e
 */
export function asAnswer(e) {
  const err = explain(e);
  return { error: err.message, code: err.code, action: err.action };
}
