import {createHash} from 'node:crypto';
import {constants,createReadStream} from 'node:fs';
import {copyFile,lstat,mkdir} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';

// Local Gyan 8.1.1 essentials distribution tested with driver 581.94.
// Copy only the hardware encoder executable and its upstream notices.
const files=[
  ['bin/ffmpeg.exe','ffmpeg.exe','228d7a8556258de907fdb55f36850078ebc7680b84ec30d84ea02e99bec1d1eb'],
  ['LICENSE','LICENSE','8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903'],
  ['README.txt','README.txt','af90ccd9d705c74cadb9c36918664353de0533eade19f7ccd5cbe6081c262001'],
];

export async function stageNvenc(argv,runtime,platform,arch){
  const flags=argv.filter(a=>a==='--nvenc-from'||a.startsWith('--nvenc-from='));
  if (!flags.length) return false;
  const source=flags[0].slice('--nvenc-from='.length);
  if (flags.length!==1 || !isAbsolute(source) || platform!=='win32' || arch!=='x64')
    throw Error('Expected one --nvenc-from=<absolute Gyan 8.1.1 essentials folder> on win32-x64');
  const dest=join(runtime,'nvenc');
  await mkdir(dest);
  for (const [name,target,expected] of files){
    const file=join(source,name),out=join(dest,target);
    if (!(await lstat(file)).isFile()) throw Error('Invalid NVENC payload '+name);
    await copyFile(file,out,constants.COPYFILE_EXCL);
    const hash=createHash('sha256');
    for await (const chunk of createReadStream(out)) hash.update(chunk);
    if (hash.digest('hex')!==expected) throw Error('NVENC payload hash mismatch '+name);
  }
  return true;
}
