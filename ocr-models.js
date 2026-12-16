import {layout} from './ocr-layout.js';

let pending;
async function load(signal){
  const url=new URL('./assets/ocr/fast.bin?v='+layout.hash.slice(0,16),import.meta.url);
  const response=await fetch(url,{signal});
  if(!response.ok)throw Error();
  const stream=response.body.pipeThrough(new DecompressionStream('gzip'));
  const buffer=await new Response(stream).arrayBuffer();
  if(buffer.byteLength!==layout.total)throw Error();
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
  if(Array.from(digest,n=>n.toString(16).padStart(2,'0')).join('')!==layout.hash)throw Error();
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
    const timeout=setTimeout(()=>controller.abort(),30000);
    pending=load(controller.signal).catch(()=>{pending=null;return null;})
      .finally(()=>clearTimeout(timeout));
  }
  return pending;
}
