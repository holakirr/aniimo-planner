// Median grayscale glyphs on a 10 x 16 grid, measured on previously labelled
// Home Warehouse and Food panels. Keep subpixel information for tiny labels.
const glyphs=Uint8Array.from(atob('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'),c=>c.charCodeAt(0));

function sample(digit,x,y) {
  if(x<0 || x>=10 || y<0 || y>=16) return 0;
  return glyphs[digit*160+y*10+x];
}

// Project the glyph onto the original pixel grid. At thumbnail resolutions
// each pixel covers several strokes, so integrate over the pixel area.
function render(digit,x,y,step) {
  let total=0;
  for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) {
    const u=4.5+(x+i*.4)*step,v=7.5+(y+j*.4)*step;
    const a=Math.floor(u),b=Math.floor(v),dx=u-a,dy=v-b;
    total+=(1-dy)*((1-dx)*sample(digit,a,b)+dx*sample(digit,a+1,b))+
      dy*((1-dx)*sample(digit,a,b+1)+dx*sample(digit,a+1,b+1));
  }
  return total/9;
}

export function readStrip(gray,w,h) {
  if(w<32 || w>140 || h<w*.18 || h>w*.36) return null;
  let left=w,right=0,top=h,bottom=0;
  const ink=new Float32Array(w*h);
  for(let y=1;y<h-1;y++) for(let x=Math.ceil(w*.09);x<w*.91;x++) {
    const k=y*w+x;
    ink[k]=Math.max(0,245-gray[k]);
    if(ink[k]<48) continue;
    left=Math.min(left,x); right=Math.max(right,x);
    top=Math.min(top,y); bottom=Math.max(bottom,y);
  }
  const span=right-left+1;
  if(span<=0 || Math.abs(left+right+1-w)>w*.11 ||
     bottom-top+1<w*.09 || bottom-top+1>w*.2) return null;
  const length=Math.max(1,Math.round(span/(w*.10)+.20));
  if(length<1 || length>8) return null;
  const results=new Map();
  for(const ratio of [.095,.1,.105]) {
    const pitch=w*ratio;
    for(let i=-3;i<=3;i++) for(let j=-2;j<=2;j++) {
      const first=(left+right-pitch*(length-1))/2+i*pitch*.08;
      const cy=(top+bottom)/2+j*pitch*.07;
      if(first-pitch*.6>left || first+pitch*(length-.4)<right) continue;
      let value='',cost=0,worst=0,margin=Infinity;
      for(let pos=0;pos<length;pos++) {
        const cx=first+pitch*pos;
        let best=Infinity,second=Infinity,choice;
        for(let digit=0;digit<10;digit++) {
          let dot=0,ref=0,obs=0;
          for(let y=Math.max(0,Math.ceil(cy-pitch*.85));y<=Math.min(h-1,cy+pitch*.85);y++)
            for(let x=Math.ceil(cx-pitch/2);x<cx+pitch/2;x++) {
              const a=ink[y*w+x],b=render(digit,x-cx,y-cy,10/pitch);
              dot+=a*b;ref+=b*b;obs+=a*a;
            }
          const error=1-dot/Math.sqrt(ref*obs||1);
          if(error<best) {second=best;best=error;choice=digit;}
          else second=Math.min(second,error);
        }
        margin=Math.min(margin,second-best);
        value+=choice;cost+=best;worst=Math.max(worst,best);
      }
      if(cost<(results.get(value)?.cost??Infinity)) results.set(value,{value,cost,worst,margin});
    }
  }
  const [winner,next]=[...results.values()].sort((a,b)=>a.cost-b.cost);
  if(!winner) return null;
  const gap=(next?.cost??1)-winner.cost;

  if(winner.worst>.12 || winner.cost/length>.08 || gap<.012 || winner.margin<.012 || /^0./.test(winner.value)) return null;
  return Number(winner.value);
}
