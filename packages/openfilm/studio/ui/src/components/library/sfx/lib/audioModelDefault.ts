/**
 * 面板在「用户还没选过模型」时先落在哪个模型上。
 *
 * 音乐里 ace_step 尊重请求的秒数，yue2 则自己决定整首长度（`--duration-seconds` 被引擎忽略）。所以本机同时有两者时
 * 先落在 ace_step；只有 yue2 时仍用它（选中后界面照旧提示时长不可指定）。其他类别（音效等）先落在第一个。
 *
 * 只看本机真正可用的 id（下载好的与文件夹里扫到的）；一个也没有时由调用方给出兜底。
 * @param kind 声音类别（`music` / `sfx`）
 * @param ids 本机可用的模型 id，按候选顺序
 */
export function preferredAudioModel(kind: string, ids: readonly string[]): string {
  const first = ids[0] ?? '';
  if (kind !== 'music') return first;
  /* 库 id（`ace-step-1.5-turbo`）与文件夹权重名（`ace_step_...`）都认 */
  return ids.find((id) => /ace[-_]?step/i.test(id)) ?? first;
}
