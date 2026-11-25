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
  | 'exitFullscreen'
  | 'dragHandle'
  | 'releaseToDock'
  | 'dock'
  | 'minimize'
  | 'close'
  | 'openInWindowHint';

const TEXT: Record<Language, Record<StageTextKey, string>> = {
  'zh-CN': {
    openInWindow: '在新窗口显示',
    shownOnSecondScreen: '画面已在独立窗口显示',
    recall: '召回',
    closed: '监看窗口已关闭，画面已回到主窗',
    monitor: '监看',
    monitorHint: '画面跟随主窗播放，编辑器仍留在主窗',
    zoomIn: '放大',
    zoomOut: '缩小',
    fullscreen: '全屏',
    exitFullscreen: '退出全屏',
    dragHandle: '拖动监看窗口',
    releaseToDock: '松开以回到主窗口',
    dock: '回到主窗口',
    minimize: '最小化',
    close: '关闭监看窗口',
    openInWindowHint: '拖出 Viewer，或按 Ctrl+Shift+M',
  },
  en: {
    openInWindow: 'Show in its own window',
    shownOnSecondScreen: 'Picture shown in its own window',
    recall: 'Bring back',
    closed: 'The monitor window closed; the picture is back here',
    monitor: 'Monitor',
    monitorHint: 'Follows the main window’s player; editing stays there',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    fullscreen: 'Full screen',
    exitFullscreen: 'Leave full screen',
    dragHandle: 'Drag the monitor window',
    releaseToDock: 'Release to return to the main window',
    dock: 'Return to main window',
    minimize: 'Minimize',
    close: 'Close monitor window',
    openInWindowHint: 'Drag out the Viewer, or press Ctrl+Shift+M',
  },
  ja: {
    openInWindow: '別ウィンドウで表示',
    shownOnSecondScreen: '映像は独立したウィンドウに表示中',
    recall: '呼び戻す',
    closed: 'モニターウィンドウが閉じました。映像はメインに戻っています',
    monitor: 'モニター',
    monitorHint: 'メインウィンドウの再生に追随します。編集はメインで行います',
    zoomIn: '拡大',
    zoomOut: '縮小',
    fullscreen: '全画面',
    exitFullscreen: '全画面を終了',
    dragHandle: 'モニターウィンドウをドラッグ',
    releaseToDock: '離すとメインウィンドウに戻ります',
    dock: 'メインウィンドウに戻る',
    minimize: '最小化',
    close: 'モニターウィンドウを閉じる',
    openInWindowHint: 'Viewer をドラッグするか、Ctrl+Shift+M を押します',
  },
  ko: {
    openInWindow: '새 창에서 보기',
    shownOnSecondScreen: '화면이 독립 창에 표시 중',
    recall: '다시 가져오기',
    closed: '모니터 창이 닫혔습니다. 화면이 메인 창으로 돌아왔습니다',
    monitor: '모니터',
    monitorHint: '메인 창의 재생을 따릅니다. 편집은 메인 창에서 합니다',
    zoomIn: '확대',
    zoomOut: '축소',
    fullscreen: '전체 화면',
    exitFullscreen: '전체 화면 종료',
    dragHandle: '모니터 창 드래그',
    releaseToDock: '놓으면 메인 창으로 돌아갑니다',
    dock: '메인 창으로 돌아가기',
    minimize: '최소화',
    close: '모니터 창 닫기',
    openInWindowHint: 'Viewer를 드래그하거나 Ctrl+Shift+M을 누르세요',
  },
  es: {
    openInWindow: 'Mostrar en su propia ventana',
    shownOnSecondScreen: 'La imagen se muestra en su propia ventana',
    recall: 'Recuperar',
    closed: 'Se cerró la ventana del monitor; la imagen vuelve aquí',
    monitor: 'Monitor',
    monitorHint: 'Sigue al reproductor de la ventana principal; la edición se queda allí',
    zoomIn: 'Ampliar',
    zoomOut: 'Reducir',
    fullscreen: 'Pantalla completa',
    exitFullscreen: 'Salir de pantalla completa',
    dragHandle: 'Arrastrar la ventana del monitor',
    releaseToDock: 'Suelta para volver a la ventana principal',
    dock: 'Volver a la ventana principal',
    minimize: 'Minimizar',
    close: 'Cerrar la ventana del monitor',
    openInWindowHint: 'Arrastra el Viewer o pulsa Ctrl+Shift+M',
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
