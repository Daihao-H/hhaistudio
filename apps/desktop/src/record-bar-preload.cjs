/**
 * record-bar-preload.cjs — 悬浮控制条唯一的桥：收主进程推来的状态，回报「暂停/继续」与「停止」。
 * 条上没有文件、没有 Node：`contextIsolation` 打开、`sandbox` 打开，页面只认这三个函数。
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('recordBar', {
  stop: () => ipcRenderer.send('record-bar:stop'),
  /* 不带参数：翻面由主进程按当前状态定，条不自己记是停着还是在录 */
  pause: () => ipcRenderer.send('record-bar:pause'),
  onState: (listener) => {
    const handler = (_event, state) => listener(state);
    ipcRenderer.on('record-bar:state', handler);
    return () => ipcRenderer.removeListener('record-bar:state', handler);
  },
});
