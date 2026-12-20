import { packs } from '../site/src/packs.js';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
export function asset(name) {
  const key=name.replace(/\.bin$/,'');
  const file=gunzipSync(readFileSync(new URL('../site/'+packs[key].url,import.meta.url)));
  return file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength);
}
