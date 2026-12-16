// The regular box is a centred honeycomb with 4, 5, 6, 5 and 4 cells.
// Only accept this layout when multiple distinct cells corroborate it.
function patch({data,width},cx,cy,span) {
  const values=[];
  for(let y=-4;y<=4;y++) for(let x=-4;x<=4;x++) {
    const i=4*(Math.floor(cy+span*y/9)*width+Math.floor(cx+span*x/9));
    const valid=data[i+3]>=160;
    for(let k=0;k<3;k++) values.push(valid?data[i+k]:-1);
  }
  return Int16Array.from(values);
}

export function portraitSamples(image) {
  const refs=[];
  for(const size of [.42,.465]) for(const dx of [0,.013,.026]) for(const dy of [-.037,-.023,-.01])
    refs.push(patch(image,image.width*(.5+dx),image.height*(.5+dy),image.width*size));
  for(const dx of [.5,.52,.54]) for(const dy of [.425,.445])
    refs.push(patch(image,image.width*dx,image.height*dy,image.width*.49));
  for(const dx of [.53,.55]) for(const dy of [.52,.54]) refs.push(patch(image,image.width*dx,image.height*dy,image.width*.407));
  return refs;
}

// A menu dims the whole grid. Estimate a common channel gain, keeping
// differences in colour between forms, and discount transparent pixels.
function error(sample,ref) {
  let n=0,cross=0,energy=0;
  for(let i=0;i<ref.length;i++) if(ref[i]>=0) {
    cross+=sample[i]*ref[i];
    energy+=ref[i]*ref[i];
    n++;
  }
  if(n<ref.length*.53 || !energy) return Infinity;
  const gain=Math.max(.56,Math.min(1.18,cross/energy));
  let sum=0;
  for(let i=0;i<ref.length;i++) if(ref[i]>=0)
    sum+=Math.min(90,Math.abs(sample[i]-ref[i]*gain));
  return sum/n/gain + (1-n/ref.length)*10;
}

// Six-column results can scroll. Derive the vertical phase from the
// power badges, then verify the inferred positions against the portraits.
function compactOrigin(boxes,w,h) {
  const pitch=h*.1635;
  const aligned=boxes.filter(b=>{
    const col=(b.x+b.width/2-w/2)/(h*.1315)+2.5;
    return col>-.25 && col<5.25 && Math.abs(col-Math.round(col))<.2;
  });
  const starts=aligned.map(b=>b.y+b.height-h*.074);
  const phases=starts.map(y=>starts.map(v=>v-pitch*Math.round((v-y)/pitch))
    .filter(v=>Math.abs(v-y)<h*.009));
  const cluster=phases.sort((a,b)=>b.length-a.length)[0];
  if(!cluster || cluster.length<4) return null;
  let start=cluster.reduce((sum,v)=>sum+v,0)/cluster.length;
  while(start-pitch>=h*.065) start-=pitch;
  return start;
}

// A vertical shift preserves the alternating full and half-column offsets.
// Require independent power badges in at least two rows before moving the grid.
function honeycombShift(boxes,w,h) {
  const votes=[];
  for(const box of boxes) {
    for(let row=0;row<5;row++) {
      const cols=6-Math.abs(row-2);
      const col=(box.x+box.width/2-w/2)/(h*.1315)+(cols-1)/2;
      if(col<-.2 || col>cols-.8 || Math.abs(col-Math.round(col))>.2)continue;
      const shift=box.y+box.height-h*(.261+row*.1465);
      if(Math.abs(shift)<=h*.13)votes.push({row,shift});
    }
  }
  const aligned=votes.map(v=>votes.filter(b=>Math.abs(b.shift-v.shift)<h*.008))
    .sort((a,b)=>b.length-a.length)[0];
  if(!aligned || aligned.length<4 || new Set(aligned.map(v=>v.row)).size<2)return 0;
  const shift=Math.round(aligned.reduce((n,v)=>n+v.shift,0)/aligned.length);
  return Math.abs(shift)>h*.008 ? shift : 0;
}

// A dim overlay can hide the outline of a badge. Its digits still produce
// short horizontal runs of alternating light and dark pixels in each column.
function digitShift({width:w,height:h,data}) {
  const support=new Map();
  for(let row=0;row<5;row++) {
    const cols=6-Math.abs(row-2);
    for(let col=0;col<cols;col++) {
      const cx=w/2+(col-(cols-1)/2)*h*.1315;
      const cy=Math.floor(h*(.245+row*.1465));
      for(let d=-Math.floor(h*.12);d<=h*.12;d++) {
        const y=cy+d;
        if(y<1 || y>=h-1)continue;
        let strength=0;
        for(let x=Math.round(cx-h*.009);x<=cx+h*.033;x++) {
          const i=4*(y*w+x)+1;
          strength+=Math.abs(data[i]-data[i-4]);
        }
        if(strength>h*.55)support.set(d,(support.get(d)||0)+1);
      }
    }
  }
  let best=0,score=0;
  for(const [d,n] of support) {
    const total=n*2+(support.get(d-1)||0)+(support.get(d+1)||0);
    if(total>score){best=d;score=total;}
  }
  return score>=40 && Math.abs(best)>2 ? best : 0;
}

export async function regularBox(source,references,valid,boxes) {
  const {width:w,height:h}=source;
  if(w/h<1.38 || w/h>2.45) return [];
  const start=compactOrigin(boxes,w,h);
  let regular=await matchGrid(source,references,valid,null);
  if(valid() && regular.length<Math.max(4,boxes.length*.8)) {
    const shift=honeycombShift(boxes,w,h) || (boxes.length<4 ? digitShift(source) : 0);
    if(shift) {
      const moved=await matchGrid(source,references,valid,null,shift);
      if(moved.length>regular.length)regular=moved;
    }
  }
  if(!valid() || start===null || regular.length>=Math.max(4,boxes.length*.8)) return regular;
  const compact=await matchGrid(source,references,valid,start);
  return compact.length>regular.length ? compact : regular;
}

async function matchGrid(source,references,valid,start,shift=0) {
  const {width:w,height:h}=source;
  if(w/h<1.38 || w/h>2.45) return [];
  const found=[];
  for(let row=0;row<5;row++) {
    const cols=start===null ? 6-Math.abs(row-2) : 6;
    const cy=start===null ? shift+h*(.188+row*.1465) : start+row*h*.1635;
    if(cy<h*.065 || cy>h*.922) continue;
    for(let col=0;col<cols;col++) {
      const cx=w/2+(col-(cols-1)/2)*h*.1315;
      const sample=patch(source,cx,cy,h*.080);
      if(Math.max(...sample)-Math.min(...sample)<55) continue;
      const ranks=[];
      for(const {entry,portraits} of references) if(portraits) {
        let score=Infinity;
        for(const ref of portraits) score=Math.min(score,error(sample,ref));
        ranks.push({entry,score});
      }
      ranks.sort((a,b)=>a.score-b.score);
      const [best,second]=ranks;
      if(!second) continue;
      if(best.score>28 || second.score-best.score<5) continue;
      const size=Math.round(h*.115);
      found.push({x:Math.round(cx-size/2),y:Math.round(cy-h*.06),width:size,height:Math.round(h*.137),
        origin:start, shift, identity:best.entry, margin:second.score-best.score, suggestions:ranks.slice(0,4).map(r=>r.entry)});
    }
    await new Promise(resolve=>setTimeout(resolve,0));
    if(!valid()) return [];
  }
  return found.filter(b=>b.margin>9).length>=3 ? found : [];
}

// A party sidebar and the next-page arrow can look like power badges.
export function inBox(box,source,start,shift=0) {
  const h=source.height, x=box.x+box.width/2, y=box.y+box.height*.44;
  const first=start??(h*.188+shift), pitch=h*(start===null ? .1465 : .1635);
  const row=Math.round((y-first)/pitch);
  if(row<0 || row>=5 || Math.abs(y-first-row*pitch)>h*.045) return false;
  const cols=start===null ? 6-Math.abs(row-2) : 6;
  const col=(x-source.width/2)/(h*.1315)+(cols-1)/2;
  return col>=-.3 && col<=cols-.7 && Math.abs(col-Math.round(col))<.3;
}
