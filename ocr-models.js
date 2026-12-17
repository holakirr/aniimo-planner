import {sha256,verifiedAsset} from './model-assets.js';
import {layout} from './ocr-layout.js';

let pending;
const partURL=(i,hash)=>new URL('./assets/ocr/fast-'+i+'.bin?v='+hash.slice(0,16),import.meta.url);

async function download(signal){
  const group=new AbortController();
  const abort=()=>group.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort',abort,{once:true});
  try{
    async function part({size,hash},i){
      const bytes=await verifiedAsset(partURL(i,hash),hash,group.signal);
      if(bytes.byteLength!==size)throw Error();
      return bytes;
    }
    const parts=[];
    if(navigator.connection?.saveData || ['slow-2g','2g'].includes(navigator.connection?.effectiveType)){
      for(const [i,entry] of layout.parts.entries())parts.push(await part(entry,i));
    }else parts.push(...await Promise.all(layout.parts.map(part)));
    return new Blob(parts).stream();
  }finally{
    group.abort();
    signal.removeEventListener('abort',abort);
  }
}

async function load(signal){
  const stream=(await download(signal)).pipeThrough(new DecompressionStream('gzip'));
  const buffer=await new Response(stream).arrayBuffer();
  if(buffer.byteLength!==layout.total)throw Error();
  if(await sha256(buffer)!==layout.hash)throw Error();
  return {
    wasm:new Uint8Array(buffer,0,layout.wasm),
    eng:new Uint8Array(buffer,layout.wasm,layout.eng),
    rus:new Uint8Array(buffer,layout.wasm+layout.eng)
  };
}

// Share only immutable assets. Each card still gets an isolated OCR engine.
export function models(){
  if(!globalThis.DecompressionStream || !globalThis.crypto?.subtle)return Promise.resolve(null);
  if(!pending){
    // A stalled connection must not block all subsequent imports in this tab.
    const controller=new AbortController();
    const timeout=setTimeout(()=>controller.abort(),180000);
    pending=load(controller.signal).catch(()=>{pending=null;return null;})
      .finally(()=>clearTimeout(timeout));
  }
  return pending;
}
