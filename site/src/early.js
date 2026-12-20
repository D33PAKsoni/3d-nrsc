import { packs } from './packs.js';
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const critical = ['campus','explorer','navigation','airspace','environment-0','environment-1',
  'foliage-views','grass-blades','tuft-blades'];

// .bin files are pre-compressed payloads, even on plain hosts with no HTTP compression.
// Track wire bytes before decompression. A retry replaces the previous byte count.
export async function download(name, report, priority='high', source=packs[name]) {
  const {url,bytes} = source;
  for (let attempt=0; ; attempt++) {
    const controller = new AbortController();
    let timer;
    const arm = () => {
      clearTimeout(timer);
      timer=setTimeout(()=>controller.abort(),20000);
    };
    try {
      arm();
      const response=await fetch(url,{signal:controller.signal,priority,cache:attempt?'reload':'default'});
      if(!response.ok) throw new Error('HTTP '+response.status);
      let received=0;
      const meter = new TransformStream({
        transform(chunk, sink) {
          arm();
          received+=chunk.byteLength;
          report?.(name,received);
          sink.enqueue(chunk);
        }
      });
      const body=response.body.pipeThrough(meter);
      const zipped=url.endsWith('.bin');
      const data=await new Response(zipped ? body.pipeThrough(new DecompressionStream('gzip')) : body).arrayBuffer();
      if(received!==bytes) throw new Error('incomplete download');
      return data;
    } catch(error) {
      if(attempt || !navigator.onLine) throw new Error(name+' — '+error.message);
      await pause(420);
    } finally { clearTimeout(timer); }
  }
}

// Start independently of Three.js. Both tags import this module by the same URL,
// so the browser creates one set of promises even if its HTTP cache is disabled.
const received=new Map();
const pending=new Map();
const total=critical.reduce((n,key)=>n+packs[key].bytes,0);
let reporter, highWater=0;
function report(key,n) {
  received.set(key,n);
  const current=Array.from(received.values()).reduce((s,v)=>s+v,0);
  if(current>highWater) {
    highWater=current;
    if(reporter) reporter(highWater,total);
    else {
      const meter=document.getElementById('meter');
      if(meter && !document.getElementById('loadbar').hidden) {
        meter.textContent=(current/1e6).toFixed(1)+' / '+(total/1e6).toFixed(1)+' MB';
        document.getElementById('progress').value=5+72*current/total;
        document.getElementById('load-text').textContent='Downloading the campus';
      }
    }
  }
}
if(globalThis.DecompressionStream && globalThis.TransformStream) {
  for(const key of critical) {
    const task=download(key,report);
    task.catch(()=>{}); // Report failures in the startup UI when Three is ready.
    pending.set(key,task);
  }
}
export function takeDownloads(onProgress) {
  if(!pending.size) throw new Error('Please use a current browser with streaming decompression.');
  reporter=onProgress;
  reporter(highWater,total);
  const jobs=Array.from(pending);
  pending.clear();
  return jobs;
}
