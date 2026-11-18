/* 一次性：把仓库 build/icon.ico 写进已安装的 HHAIStudio.exe（与 release.mjs windowsResources 同一套 resedit 逻辑） */
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire('D:/HHAiStudio/apps/desktop/scripts/release.mjs');
const ResEdit = await import('resedit');
const PE = await import('pe-library');

const exePath = String.raw`C:\Users\USER\AppData\Local\Programs\HHAIStudio\HHAIStudio.exe`;
const icoPath = String.raw`D:\HHAiStudio\apps\desktop\build\icon.ico`;
const bakPath = String.raw`C:\Users\USER\AppData\Local\Programs\HHAIStudio\HHAIStudio.exe.icon-bak-old`;

copyFileSync(exePath, bakPath);
console.log('backup ->', bakPath);

const exe = PE.NtExecutable.from(readFileSync(exePath), { ignoreCert: true });
const res = PE.NtExecutableResource.from(exe);
const icon = ResEdit.Data.IconFile.from(readFileSync(icoPath));
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icon.icons.map((item) => item.data));
res.outputResource(exe);
writeFileSync(exePath, Buffer.from(exe.generate()));
console.log('patched icon group 1 ->', exePath, 'icons:', icon.icons.length);
