/**
 * region-picker-preload.cjs — 覆盖层页面唯一的桥：报指针、报确认/取消，收主进程的选择状态。
 * 页面本身没有 Node，`contextIsolation` 打开；窗口的 DIP 原点由页面从 URL 查询串里读（主进程写进去的）。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('regionPicker', {
  down: (x, y, keys) => ipcRenderer.send('region-picker:down', { x, y, ...keys }),
  move: (x, y, keys) => ipcRenderer.send('region-picker:move', { x, y, ...keys }),
  up: (x, y, keys) => ipcRenderer.send('region-picker:up', { x, y, ...keys }),
  nudge: (dx, dy, big) => ipcRenderer.send('region-picker:nudge', { dx, dy, big }),
  confirm: () => ipcRenderer.send('region-picker:confirm'),
  /* 覆盖层上的「开始录制」：选好即开录，不用回面板 */
  record: () => ipcRenderer.send('region-picker:record'),
  cancel: () => ipcRenderer.send('region-picker:cancel'),
  onState: (listener) => {
    const handler = (_event, state) => listener(state);
    ipcRenderer.on('region-picker:state', handler);
    return () => ipcRenderer.removeListener('region-picker:state', handler);
  },
});
