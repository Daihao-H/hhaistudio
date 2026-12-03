/**
 * 导入这一块（从 `SfxLibraryPanel` 里拿出来，A1-03 拆分的一部分）。
 *
 * 三个入口共用一套动作：
 *  1. 工具条「导入文件」：系统的多选文件对话框；没有对话框（501）就退到「选文件夹整包导入」；
 *  2. 左栏右键「从这里导入」：同一个对话框，落点由左栏给；
 *  3. 系统文件拖进来：拖到素材区（落点是当前目录）或拖到左栏某个目录。
 *
 * 落点规则：当前浏览的目录属于哪个根，就导入到那个根的当前目录；
 * 全库视图（没有当前目录）落到第一个根。规则只在这里写一次，三个入口不会各算一套。
 *
 * 状态（在途 / 拖入高亮）留在本 hook 里；错误与提示交给面板统一挂状态条。
 */
import React from 'react';
import { api } from '@/api';
import { useT } from '@/i18n';
import { importAssets, pickFiles, type LibraryScope, type SfxRoot } from './api';
import { isFileDrag, nativePathOf } from './sfxDrag';

export interface SfxImportOptions {
  scope: LibraryScope;
  roots: readonly SfxRoot[];
  /** 当前浏览的目录（'' 是全库） */
  folder: string;
  /** 这个目录属于哪个根（null = 全库） */
  folderRoot: string | null;
  onProblem: (message: string | null) => void;
  onNote: (message: string | null) => void;
  /** 导入完成后：面板把列表重取一遍 */
  onChanged: () => void;
}

export function useSfxImport(options: SfxImportOptions) {
  const t = useT();
  const { scope, roots, folder, folderRoot, onProblem, onNote, onChanged } = options;
  const [importing, setImporting] = React.useState(false);
  const [fileOver, setFileOver] = React.useState(false);

  const importRoot = () => (folderRoot && roots.some((one) => one.path === folderRoot) ? folderRoot : roots[0]?.path ?? '');
  const importFolderAt = (root: string) => (folderRoot === root ? folder : '');

  const runImport = (root: string, at: string, paths: string[], keepStructure: boolean) => {
    onProblem(null);
    onNote(null);
    setImporting(true);
    void importAssets(root, at, paths, { keepStructure, onDuplicate: 'skip' }, scope).then((done) => {
      onNote(t('audioWork.sfxLib.imported')
        .replace('{imported}', String(done.imported))
        .replace('{skipped}', String(done.skipped))
        .replace('{failed}', String(done.failed.length)));
      if (done.failed.length) onProblem(done.failed[0].error);
      onChanged();
    }, (error) => onProblem(error instanceof Error ? error.message : t('audioWork.sfxLib.genericError')))
      .finally(() => setImporting(false));
  };

  /* 工具条上的「导入文件」：系统的多选文件对话框；没有它（501）就退到「选一个文件夹，整包导入」 */
  const chooseImport = () => {
    const root = importRoot();
    if (!root) {
      onProblem(t('audioWork.sfxLib.importNoRoot'));
      return;
    }
    const at = importFolderAt(root);
    onProblem(null);
    onNote(null);
    void pickFiles(t('audioWork.sfxLib.importFiles')).then((paths) => {
      if (paths.length) runImport(root, at, paths, false);
    }).catch(() => {
      void api.pickFolder(t('audioWork.sfxLib.importFiles')).then((pickedAt) => {
        if (pickedAt) runImport(root, at, [pickedAt], true);
      }).catch(() => onNote(t('audioWork.sfxLib.importNoPicker')));
    });
  };

  /* 左栏右键「从这里导入」：同一个系统对话框，落点由左栏给 */
  const importInto = (root: string, at: string) => {
    onProblem(null);
    onNote(null);
    void pickFiles(t('audioWork.sfxLib.importFolderHere')).then((paths) => {
      if (paths.length) runImport(root, at, paths, false);
    }).catch(() => onNote(t('audioWork.sfxLib.importNoPath')));
  };

  /* 从系统拖进来的文件 / 文件夹：拿不到绝对路径（浏览器）就提示改用「导入文件」 */
  const importDropped = (e: React.DragEvent, root: string, at: string) => {
    e.preventDefault();
    e.stopPropagation();
    setFileOver(false);
    const paths = Array.from(e.dataTransfer.files).map(nativePathOf).filter(Boolean);
    if (!paths.length) {
      onNote(t('audioWork.sfxLib.importNoPath'));
      return;
    }
    runImport(root, at, paths, true);
  };

  /* 素材区是拖放目标（那一块在 SfxAssetGrid 里）：这三个动作在这儿，落点在那儿 */
  const dragFilesOver = (e: React.DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!fileOver) setFileOver(true);
  };
  const dragFilesLeave = (e: React.DragEvent) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
    setFileOver(false);
  };
  const dropFiles = (e: React.DragEvent) => {
    if (!isFileDrag(e.dataTransfer)) return;
    const root = importRoot();
    if (!root) {
      e.preventDefault();
      onProblem(t('audioWork.sfxLib.importNoRoot'));
      return;
    }
    importDropped(e, root, importFolderAt(root));
  };

  return { importing, fileOver, chooseImport, importInto, importDropped, dragFilesOver, dragFilesLeave, dropFiles };
}
