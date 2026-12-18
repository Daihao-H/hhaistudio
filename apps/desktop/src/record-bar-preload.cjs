/**
 * record-bar-preload.cjs — 悬浮控制条唯一的桥：收主进程推来的状态，回报「停止」。
 * 条上没有文件、没有 Node：`contextIsolation` 打开、`sandbox` 打开，页面只认这两个函数。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recordBar', {
  stop: () => ipcRenderer.send('record-bar:stop'),
  onState: (listener) => {
    const handler = (_event, state) => listener(state);
    ipcRenderer.on('record-bar:state', handler);
    return () => ipcRenderer.removeListener('record-bar:state', handler);
  },
});
