import {extname,resolve,isAbsolute} from 'node:path';

// Windows Explorer supplies absolute paths. Resolve relative paths against
// the caller's working directory, never the running editor's directory.
export function projectArguments(args,cwd) {
  return args.filter(s=>typeof s==='string' && !s.startsWith('-') &&
    !s.includes('\0') && !s.includes('://') && extname(s).toLowerCase()==='.hgc')
    .map(s=>isAbsolute(s)?resolve(s):resolve(cwd,s));
}

export function openQueue(open, report) {
  const pending=new Map();
  let ready=false, running=false;
  async function drain() {
    if (running) return;
    running=true;
    try {
      while (ready && pending.size) {
        const [id,file]=pending.entries().next().value;
        try { await open(file); }
        catch (error) { report(error); }
        finally { pending.delete(id); }
      }
    } finally { running=false; }
  }
  return {
    add(args,cwd) {
      for (const file of projectArguments(args,cwd)) {
        const id=process.platform==='win32'?file.toLowerCase():file;
        if (!pending.has(id)) pending.set(id,file);
      }
      return drain();
    },
    ready(value) { ready=value; return drain(); },
  };
}
