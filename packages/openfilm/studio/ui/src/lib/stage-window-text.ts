/**
 * The words of the stage window (W2: the picture on a second screen).
 *
 * They live here, not in the i18n bundle, because that bundle is being changed by another task. Every language is still
 * written out, so the keys below are all that task has to move over.
 */
import { useLanguage, type Language } from '../i18n/index.ts';

export type StageTextKey =
  | 'openInWindow'
  | 'shownOnSecondScreen'
  | 'recall'
  | 'closed'
  | 'monitor'
  | 'monitorHint'
  | 'zoomIn'
  | 'zoomOut'
  | 'fullscreen'
  | 'exitFullscreen';

const TEXT: Record<Language, Record<StageTextKey, string>> = {
  'zh-CN': {
    openInWindow: '在新窗口显示',
    shownOnSecondScreen: '画面已在第二屏显示',
    recall: '召回',
    closed: '监看窗口已关闭，画面已回到主窗',
    monitor: '监看',
    monitorHint: '画面跟随主窗播放，编辑器仍留在主窗',
    zoomIn: '放大',
    zoomOut: '缩小',
    fullscreen: '全屏',
    exitFullscreen: '退出全屏',
  },
  en: {
    openInWindow: 'Show in its own window',
    shownOnSecondScreen: 'Picture shown on the second screen',
    recall: 'Bring back',
    closed: 'The monitor window closed; the picture is back here',
    monitor: 'Monitor',
    monitorHint: 'Follows the main window’s player; editing stays there',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fullscreen: 'Full screen',
    exitFullscreen: 'Leave full screen',
  },
  ja: {
    openInWindow: '別ウィンドウで表示',
    shownOnSecondScreen: '映像はセカンドスクリーンに表示中',
    recall: '呼び戻す',
    closed: 'モニターウィンドウが閉じました。映像はメインに戻っています',
    monitor: 'モニター',
    monitorHint: 'メインウィンドウの再生に追随します。編集はメインで行います',
    zoomIn: '拡大',
    zoomOut: '縮小',
    fullscreen: '全画面',
    exitFullscreen: '全画面を終了',
  },
  ko: {
    openInWindow: '새 창에서 보기',
    shownOnSecondScreen: '화면이 두 번째 스크린에 표시 중',
    recall: '다시 가져오기',
    closed: '모니터 창이 닫혔습니다. 화면이 메인 창으로 돌아왔습니다',
    monitor: '모니터',
    monitorHint: '메인 창의 재생을 따릅니다. 편집은 메인 창에서 합니다',
    zoomIn: '확대',
    zoomOut: '축소',
    fullscreen: '전체 화면',
    exitFullscreen: '전체 화면 종료',
  },
  es: {
    openInWindow: 'Mostrar en su propia ventana',
    shownOnSecondScreen: 'La imagen se muestra en la segunda pantalla',
    recall: 'Recuperar',
    closed: 'Se cerró la ventana del monitor; la imagen vuelve aquí',
    monitor: 'Monitor',
    monitorHint: 'Sigue al reproductor de la ventana principal; la edición se queda allí',
    zoomIn: 'Ampliar',
    zoomOut: 'Reducir',
    fullscreen: 'Pantalla completa',
    exitFullscreen: 'Salir de pantalla completa',
  },
};

/** The words of one key, in a language. */
export function stageText(language: Language, key: StageTextKey): string {
  return TEXT[language][key];
}

/** The same, for a component: follows the Studio's language. */
export function useStageText(): (key: StageTextKey) => string {
  const language = useLanguage();
  return (key) => stageText(language, key);
}
