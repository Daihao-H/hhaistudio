import {createHash} from 'node:crypto';
import {deflateRawSync,inflateRawSync} from 'node:zlib';
import {materialize,sequenceOf,maxParts,maxMotions} from './hgc-sequence.mjs';

const magic=Buffer.from('HGC3\0');
const checksum=bytes=>createHash('sha256').update(bytes).digest();
const maxDocument=32*1024*1024;

// The public digest still describes the bytes an editor will see. A separate
// checksum covers the compressed representation, including non-rendered fields.
export function encodeSnapshot(data) {
  const [film,...files]=JSON.parse(data.toString('utf8'));
  const native=sequenceOf(Buffer.from(film[1],'base64'));
  if (!native?.exact || Buffer.byteLength(native.sequence)>maxDocument) return data;
  const document=Buffer.from(JSON.stringify({timeline:JSON.parse(native.sequence),files}));
  const compressed=deflateRawSync(document,{level:3});
  return Buffer.concat([magic,checksum(compressed),compressed]);
}

export function decodeSnapshot(payload,digest,version) {
  if (!(payload instanceof Uint8Array)) throw Error('快照缺失或已损坏');
  const bytes=Buffer.from(payload.buffer,payload.byteOffset,payload.byteLength);
  if (version===3 && bytes.subarray(0,magic.length).equals(magic)) {
    const compressed=bytes.subarray(magic.length+32);
    if (!checksum(compressed).equals(bytes.subarray(magic.length,magic.length+32))) throw Error('快照已损坏');
    const document=inflateRawSync(compressed,{maxOutputLength:maxDocument*5});
    const {timeline,files}=JSON.parse(document.toString('utf8'));
    if (timeline?.version!==1 || !Array.isArray(timeline.tracks) || !Array.isArray(files) || files.length>108+maxParts+maxMotions)
      throw Error('不支持的工程结构');
    const sequence=JSON.stringify(timeline);
    if (Buffer.byteLength(sequence)>maxDocument) throw Error('时间线过大');
    const film=materialize(sequence);
    if (film.length>maxDocument) throw Error('时间线过大');
    const parts=[['film.html',film.toString('base64')],...files];
    if (checksum(JSON.stringify(parts)).toString('hex')!==digest) throw Error('快照损坏或时间线无法准确还原');
    return {parts,timeline};
  }
  if (checksum(bytes).toString('hex')!==digest) throw Error('版本已变化或快照损坏');
  return {parts:JSON.parse(bytes.toString('utf8')),timeline:null};
}
