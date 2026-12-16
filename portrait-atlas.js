import {layout,files} from './portrait-layout.js';

const pending=new Map();
async function load(key){
  if(!globalThis.DecompressionStream || !globalThis.crypto?.subtle)return null;
  const {hash,length}=files[key];
  const url=new URL('./assets/portrait-'+key+'.bin?v='+hash.slice(0,16),import.meta.url);
  const response=await fetch(url);
  if(!response.ok)return null;
  const bytes=await response.arrayBuffer();
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  if(Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('')!==hash)return null;
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buffer=await new Response(stream).arrayBuffer();
  return buffer.byteLength===length?buffer:null;
}

export function preparePortraits(key){
  if(!pending.has(key))pending.set(key,load(key).catch(()=>null));
  return pending.get(key);
}

// Card and grid canvases use different scaling settings. Never substitute
// one for the other. A missing or stale file falls back to original images.
export async function atlasPixels(entry,mode='box'){
  if(entry.image!=='assets/pets/'+entry.id+'.webp' || !Object.hasOwn(layout,entry.id))return null;
  const key=mode==='card'?'card':'box';
  const buffer=await preparePortraits(key);
  if(!buffer)return null;
  const [offset,w,h,index]=layout[entry.id];
  if(mode==='card')return {width:80,height:80,data:new Uint8ClampedArray(buffer,index*25600,25600)};
  const square=mode==='square';
  const start=square && (w!==80 || h!==80)?offset+w*h*4:offset;
  const width=square?80:w,height=square?80:h;
  return {width,height,data:new Uint8ClampedArray(buffer,start,width*height*4)};
}
