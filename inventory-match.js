// Opaque sample positions and RGB565 descriptors from the public item index
// (https://aniimo.guide/en/items). The lookup runs locally, without user images.
let signatures;
export async function materialSamples(catalog) {
  if(!signatures) signatures=fetch(new URL('./inventory-signatures.json',import.meta.url))
    .then(r=>r.json()).catch(()=>{signatures=null;return {};});
  const data=await signatures;
  return catalog.filter(e=>e.type==='stock' && data[e.id]).map(entry=>{
    const bytes=atob(data[entry.id]),points=[];
    for(let i=0;i<bytes.length;i+=3) {
      const cell=bytes.charCodeAt(i), high=bytes.charCodeAt(i+1),low=bytes.charCodeAt(i+2);
      const x=cell%16, y=cell>>4;
      const weight=entry.id.startsWith('4000') && y>=6 && y<=12 && x>=4 && x<=11 ? 4 : 1;
      points.push({x,y,r:(high&248)+4,g:((high&7)<<5)+(low>>3&28)+2,b:((low&31)<<3)+4,weight});
    }
    return {entry,points};
  });
}

export function additionalMatches(source,strip,refs) {
  const {width,data}=source;
  const cx=strip.left+strip.width/2,cy=strip.top-strip.width*.5;
  const best=new Map();
  for(const scale of [.86,.91,.96,1]) for(const dx of [-2,-1,0,1,2]) for(const dy of [-2,-1,0,1,2]) {
    const offsets=[];
    for(let i=0;i<16;i++) {
      const d=(i-7.5)*strip.width*scale/16;
      offsets.push([cx+d+dx-.5,cy+d+dy-.5]);
    }
    const rgb=new Float32Array(256*3);
    for(let i=0;i<256;i++) {
      const x=offsets[i%16][0],y=offsets[i>>4][1];
      const ix=Math.floor(x),iy=Math.floor(y),u=x-ix,v=y-iy;
      if(ix<0 || ix+1>=width || iy<0 || iy+1>=source.height) continue;
      for(let k=0;k<3;k++) {
        const a=(iy*width+ix)*4+k,b=a+width*4;
        rgb[i*3+k]=(1-v)*((1-u)*data[a]+u*data[a+4])+v*((1-u)*data[b]+u*data[b+4]);
      }
    }
    for(const {entry,points} of refs) {
      let sum=0,n=0;
      for(const {x,y,r,g,b,weight} of points) {
        const pos=(x+y*16)*3;
        sum+=weight*(Math.abs(rgb[pos]-r)+Math.abs(rgb[pos+1]-g)+Math.abs(rgb[pos+2]-b));
        n+=weight;
      }
      const score=sum/(3*n);
      if(score<(best.get(entry.id)?.score??35)) best.set(entry.id,{entry,score});
    }
  }
  return [...best.values()].sort((a,b)=>a.score-b.score);
}
