/**
 * The words of the agent-collaboration surfaces (the timeline's lock, the shadow's pin, the staging queue).
 *
 * They live here, not in the i18n bundle, because that bundle is being changed by another task. Every language is still
 * written out, so the keys below are all that task has to move over.
 */
import { useLanguage, type Language } from '../i18n/index.ts';

export type AgentCollabKey =
  | 'lockTitle'
  | 'lockBody'
  | 'lockedHint'
  | 'forceUnlock'
  | 'more'
  | 'shadowTitle'
  | 'shadowStale'
  | 'queueTitle'
  | 'queueApplyAll'
  | 'queueApplyOne'
  | 'queueDiscard'
  | 'queueDiscardAll'
  | 'queueClose'
  | 'queueHint'
  | 'queueQueued'
  | 'queueExternal'
  | 'queueNotClip'
  | 'queueMissingMedia'
  | 'queueMissingTrack'
  | 'queueLockedTrack'
  | 'queueBadTime'
  | 'queueApplied'
  | 'queueEmpty'
  | 'cursorsTitle'
  | 'cursorsHint'
  | 'cursorsCount'
  | 'cursorsCountHint';

const TEXT: Record<Language, Record<AgentCollabKey, string>> = {
  'zh-CN': {
    lockTitle: '智能体正在修改',
    lockBody: '结构编辑已锁定，正在改的片段请看时间轴预览',
    lockedHint: '智能体正在修改 film.html，结构编辑暂不可用',
    forceUnlock: '强制解锁',
    more: '更多',
    shadowTitle: '智能体预览',
    shadowStale: '未能对齐最新一步，等待下一次写入',
    queueTitle: '待应用',
    queueApplyAll: '全部应用',
    queueApplyOne: '应用',
    queueDiscard: '丢弃',
    queueDiscardAll: '全部丢弃',
    queueClose: '关闭',
    queueHint: '智能体结束后可按顺序应用',
    queueQueued: '已加入待投放队列',
    queueExternal: '只能排队工程内的素材',
    queueNotClip: '这个素材不能放进时间轴',
    queueMissingMedia: '素材已不在工程中',
    queueMissingTrack: '目标轨道已不存在',
    queueLockedTrack: '目标轨道已锁定',
    queueBadTime: '时间点无效',
    queueApplied: '已应用待投放队列',
    queueEmpty: '队列为空',
    cursorsTitle: '智能体执行光标',
    cursorsHint: '智能体改写时间线时，用彩色光标显示正在编辑的位置；仅作演示，不影响剪辑',
    cursorsCount: '同时显示的光标数',
    cursorsCountHint: '同时可见的光标上限，1 到 6 个',
  },
  en: {
    lockTitle: 'Agent is writing',
    lockBody: 'Structure editing is locked; watch the timeline preview',
    lockedHint: 'The agent is writing film.html, so structure editing is paused',
    forceUnlock: 'Unlock anyway',
    more: 'More',
    shadowTitle: 'Agent preview',
    shadowStale: 'Could not follow the latest step; waiting for the next write',
    queueTitle: 'Waiting to apply',
    queueApplyAll: 'Apply all',
    queueApplyOne: 'Apply',
    queueDiscard: 'Discard',
    queueDiscardAll: 'Discard all',
    queueClose: 'Close',
    queueHint: 'Applied in order when the agent finishes',
    queueQueued: 'Added to the waiting queue',
    queueExternal: 'Only media in this project can wait in the queue',
    queueNotClip: 'This cannot go on the timeline',
    queueMissingMedia: 'The media is no longer in the project',
    queueMissingTrack: 'The target track is gone',
    queueLockedTrack: 'The target track is locked',
    queueBadTime: 'The time is not valid',
    queueApplied: 'The waiting queue was applied',
    queueEmpty: 'The queue is empty',
    cursorsTitle: 'Agent execution cursors',
    cursorsHint: 'Colored cursors show where the agent is editing the timeline; display only, editing is unaffected',
    cursorsCount: 'Cursors shown at once',
    cursorsCountHint: 'Maximum cursors visible at the same time, from 1 to 6',
  },
  ja: {
    lockTitle: 'エージェントが編集中',
    lockBody: '構造編集はロック中です。タイムラインのプレビューをご覧ください',
    lockedHint: 'エージェントが film.html を編集中のため、構造編集はできません',
    forceUnlock: '強制解除',
    more: 'その他',
    shadowTitle: 'エージェントのプレビュー',
    shadowStale: '最新の手順に追いつけません。次の書き込みを待っています',
    queueTitle: '適用待ち',
    queueApplyAll: 'すべて適用',
    queueApplyOne: '適用',
    queueDiscard: '破棄',
    queueDiscardAll: 'すべて破棄',
    queueClose: '閉じる',
    queueHint: 'エージェントの完了後、順番に適用されます',
    queueQueued: '待機キューに追加しました',
    queueExternal: 'このプロジェクト内の素材だけがキューに入れられます',
    queueNotClip: 'これはタイムラインに置けません',
    queueMissingMedia: '素材がプロジェクトにありません',
    queueMissingTrack: '対象トラックがありません',
    queueLockedTrack: '対象トラックはロックされています',
    queueBadTime: '時刻が無効です',
    queueApplied: '待機キューを適用しました',
    queueEmpty: 'キューは空です',
    cursorsTitle: 'エージェント実行カーソル',
    cursorsHint: 'エージェントがタイムラインを書き換えるとき、編集中の場所を色付きカーソルで表示します。表示のみで編集には影響しません',
    cursorsCount: '同時に表示するカーソル数',
    cursorsCountHint: '同時に表示するカーソルの上限（1〜6）',
  },
  ko: {
    lockTitle: '에이전트가 수정 중',
    lockBody: '구조 편집이 잠겼습니다. 타임라인 미리보기를 보세요',
    lockedHint: '에이전트가 film.html을 쓰는 동안에는 구조 편집을 할 수 없습니다',
    forceUnlock: '강제 해제',
    more: '더 보기',
    shadowTitle: '에이전트 미리보기',
    shadowStale: '최신 단계를 따라가지 못했습니다. 다음 쓰기를 기다리는 중',
    queueTitle: '적용 대기',
    queueApplyAll: '모두 적용',
    queueApplyOne: '적용',
    queueDiscard: '버리기',
    queueDiscardAll: '모두 버리기',
    queueClose: '닫기',
    queueHint: '에이전트가 끝나면 순서대로 적용됩니다',
    queueQueued: '대기 큐에 넣었습니다',
    queueExternal: '이 프로젝트의 소재만 대기시킬 수 있습니다',
    queueNotClip: '타임라인에 놓을 수 없습니다',
    queueMissingMedia: '소재가 더 이상 프로젝트에 없습니다',
    queueMissingTrack: '대상 트랙이 없습니다',
    queueLockedTrack: '대상 트랙이 잠겨 있습니다',
    queueBadTime: '시간이 올바르지 않습니다',
    queueApplied: '대기 큐를 적용했습니다',
    queueEmpty: '큐가 비어 있습니다',
    cursorsTitle: '에이전트 실행 커서',
    cursorsHint: '에이전트가 타임라인을 수정할 때 편집 중인 위치를 색상 커서로 표시합니다. 표시용이며 편집에는 영향이 없습니다',
    cursorsCount: '동시에 표시할 커서 수',
    cursorsCountHint: '동시에 보이는 커서의 상한, 1~6개',
  },
  es: {
    lockTitle: 'El agente está editando',
    lockBody: 'La edición de estructura está bloqueada; mira la vista previa de la línea de tiempo',
    lockedHint: 'El agente está escribiendo film.html, así que la edición de estructura está en pausa',
    forceUnlock: 'Desbloquear igualmente',
    more: 'Más',
    shadowTitle: 'Vista previa del agente',
    shadowStale: 'No se pudo seguir el último paso; esperando la siguiente escritura',
    queueTitle: 'Pendiente de aplicar',
    queueApplyAll: 'Aplicar todo',
    queueApplyOne: 'Aplicar',
    queueDiscard: 'Descartar',
    queueDiscardAll: 'Descartar todo',
    queueClose: 'Cerrar',
    queueHint: 'Se aplica en orden cuando el agente termina',
    queueQueued: 'Añadido a la cola de espera',
    queueExternal: 'Solo el material de este proyecto puede esperar en la cola',
    queueNotClip: 'Esto no puede ir en la línea de tiempo',
    queueMissingMedia: 'El material ya no está en el proyecto',
    queueMissingTrack: 'La pista de destino ya no existe',
    queueLockedTrack: 'La pista de destino está bloqueada',
    queueBadTime: 'El tiempo no es válido',
    queueApplied: 'Se aplicó la cola de espera',
    queueEmpty: 'La cola está vacía',
    cursorsTitle: 'Cursores de ejecución del agente',
    cursorsHint: 'Unos cursores de colores muestran dónde edita el agente; solo es visual y no afecta a la edición',
    cursorsCount: 'Cursores visibles a la vez',
    cursorsCountHint: 'Máximo de cursores visibles al mismo tiempo, de 1 a 6',
  },
};

/** The words of one key, in a language. */
export function agentCollabText(language: Language, key: AgentCollabKey): string {
  return TEXT[language][key];
}

/** The same, for a component: follows the Studio's language. */
export function useAgentCollabText(): (key: AgentCollabKey) => string {
  const language = useLanguage();
  return (key) => agentCollabText(language, key);
}
