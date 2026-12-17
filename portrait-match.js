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
  return refs.map(prepare);
}

// A menu dims the whole grid. Estimate a common channel gain, keeping
// differences in colour between forms, and discount transparent pixels.
// Each catalogue patch is compared against hundreds of slots. Its
// transparency mask and energy are constant for the entire scan.
function prepare(ref){
  let n=0,energy=0;
  for(let i=0;i<ref.length;i++)if(ref[i]>=0){
    n++;
    energy+=ref[i]*ref[i];
  }
  return {ref,n,energy};
}

function error(sample,{ref,n,energy}){
  if(n<ref.length*.53 || !energy)return Infinity;
  let cross=0,sum=0;
  if(n===ref.length){
    for(let i=0;i<n;i++)cross+=sample[i]*ref[i];
  }else{
    for(let i=0;i<ref.length;i++)if(ref[i]>=0)cross+=sample[i]*ref[i];
  }
  const gain=Math.max(.56,Math.min(1.18,cross/energy));
  if(n===ref.length){
    for(let i=0;i<n;i++)sum+=Math.min(90,Math.abs(sample[i]-ref[i]*gain));
  }else{
    for(let i=0;i<ref.length;i++)if(ref[i]>=0)sum+=Math.min(90,Math.abs(sample[i]-ref[i]*gain));
  }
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

// A second item panel shifts the whole honeycomb horizontally. Infer
// the offset from power badges in multiple rows, excluding side tabs.
function shiftedCenter(boxes,w,h){
  const pitch=h*.1315,votes=[];
  for(const box of boxes){
    const y=(box.y+box.height-h*.261)/(h*.1465);
    const row=Math.round(y);
    if(row<0 || row>4 || Math.abs(y-row)>.15)continue;
    const cols=6-Math.abs(row-2);
    const x=box.x+box.width/2;
    const col=Math.round((x-w/2)/pitch+(cols-1)/2);
    if(col<0 || col>=cols)continue;
    votes.push({row,center:x-(col-(cols-1)/2)*pitch});
  }
  const aligned=votes.map(v=>votes.filter(b=>Math.abs(b.center-v.center)<h*.009))
    .sort((a,b)=>b.length-a.length)[0];
  if(!aligned || aligned.length<5 || new Set(aligned.map(v=>v.row)).size<2)return null;
  const centers=aligned.map(v=>v.center).sort((a,b)=>a-b);
  const center=centers[Math.floor(centers.length/2)];
  return Math.abs(center-w/2)>h*.01?center:null;
}

export async function regularBox(source,references,valid,boxes) {
  const {width:w,height:h}=source;
  if(w/h<1.29 || w/h>2.45) return [];
  const start=compactOrigin(boxes,w,h);
  let regular=await matchGrid(source,references,valid,null);
  if(valid() && regular.length<Math.max(4,boxes.length*.8)) {
    const shift=honeycombShift(boxes,w,h) || (boxes.length<4 ? digitShift(source) : 0);
    if(shift) {
      const moved=await matchGrid(source,references,valid,null,shift);
      if(moved.length>regular.length)regular=moved;
    }
  }
  if(valid() && start!==null && regular.length<Math.max(4,boxes.length*.8)){
    const compact=await matchGrid(source,references,valid,start);
    if(compact.length>regular.length)regular=compact;
  }
  // The item-use screen places the same honeycomb in the left half.
  // Never combine hits from different grids.
  if(valid() && regular.length<4 && w/h>=1.65){
    const left=await matchGrid(source,references,valid,null,0,w/4);
    if(left.length>=4)return left;
  }
  if(valid() && regular.length<4){
    const center=shiftedCenter(boxes,w,h);
    if(center!==null){
      const shifted=await matchGrid(source,references,valid,null,0,center);
      if(shifted.length>=4)return shifted;
    }
  }
  return regular;
}

async function matchGrid(source,references,valid,start,shift=0,center=source.width/2) {
  const {width:w,height:h}=source;
  if(w/h<1.29 || w/h>2.45) return [];
  const found=[];
  const active=shift===0 && center===w/2?selectedSlot(source):null;
  for(let row=0;row<5;row++) {
    const cols=start===null ? 6-Math.abs(row-2) : 6;
    const cy=start===null ? shift+h*(.188+row*.1465) : start+row*h*.1635;
    if(cy<h*.065 || cy>h*.922) continue;
    for(let col=0;col<cols;col++) {
      const cx=center+(col-(cols-1)/2)*h*.1315;
      const sample=patch(source,cx,cy,h*.080);
      if(Math.max(...sample)-Math.min(...sample)<55) continue;
      let ranks=rankSamples([sample],references);
      if(!ranks[1])continue;
      if(ranks[0].score>28 || ranks[1].score-ranks[0].score<5){
        if(!active || active.compact!==(start!==null) || active.row!==row || active.col!==col)continue;
        ranks=portraitRank(source,active,references);
        if(ranks[0].score>25 || ranks[1].score-ranks[0].score<7)continue;
      }
      const [best,second]=ranks;
      const size=Math.round(h*.115);
      found.push({x:Math.round(cx-size/2),y:Math.round(cy-h*.06),width:size,height:Math.round(h*.137),
        origin:start, shift, center, identity:best.entry, margin:second.score-best.score, suggestions:ranks.slice(0,4).map(r=>r.entry)});
    }
    await new Promise(resolve=>setTimeout(resolve,0));
    if(!valid()) return [];
  }
  return found.filter(b=>b.margin>9).length>=3 ? found : [];
}

// A party sidebar and the next-page arrow can look like power badges.
export function inBox(box,source,start,shift=0,center=source.width/2) {
  const h=source.height, x=box.x+box.width/2, y=box.y+box.height*.44;
  const first=start??(h*.188+shift), pitch=h*(start===null ? .1465 : .1635);
  const row=Math.round((y-first)/pitch);
  if(row<0 || row>=5 || Math.abs(y-first-row*pitch)>h*.045) return false;
  const cols=start===null ? 6-Math.abs(row-2) : 6;
  const col=(x-center)/(h*.1315)+(cols-1)/2;
  return col>=-.3 && col<=cols-.7 && Math.abs(col-Math.round(col))<.3;
}

// A selected box slot has a bright outer hexagon. Check both vertical
// edges and the sloped top independently of the creature's colour.
export function selectedSlot(source){
  const {width:w,height:h,data}=source;
  const light=(x,y)=>{
    const i=4*(Math.round(y)*w+Math.round(x));
    return Math.min(data[i],data[i+1],data[i+2]);
  };
  const scores=[];
  for(const compact of [false,true])for(let row=0;row<5;row++){
    const cols=compact ? 6 : 6-Math.abs(row-2);
    for(let col=0;col<cols;col++){
      const cx=w/2+(col-(cols-1)/2)*h*.1315;
      const cy=h*(compact ? .173+row*.1635 : .188+row*.1465);
      let hits=0,edges=0;
      for(const side of [-1,1]){
        for(let i=0;i<8;i++){
          const y=cy+(i*5-21)*h/900;
          let bright=0;
          for(let d=51;d<=58;d++)bright=Math.max(bright,light(cx+side*d*h/900,y));
          if(bright>205 && bright-light(cx+side*45*h/900,y)>12)hits++;
          if(bright>220 && bright-light(cx+side*64*h/900,y)>20)edges++;
          const x=cx+side*(i*5+5)*h/900;
          const top=cy+((i*5+5)*.57-69)*h/900;
          bright=0;
          for(let d=-4;d<=4;d++)bright=Math.max(bright,light(x,top+d*h/900));
          if(bright>205 && bright-light(x,top+10*h/900)>12)hits++;
        }
      }
      scores.push({cx,cy,hits:hits+edges,row,col,compact});
    }
  }
  scores.sort((a,b)=>b.hits-a.hits);
  const [best]=scores;
  const rival=scores.find(s=>Math.hypot(s.cx-best.cx,s.cy-best.cy)>h*.06);
  return best.hits>=21 && best.hits-rival.hits>=5?best:null;
}

export function portraitRank(source,slot,references){
  // The white selection rim lifts and enlarges the portrait a little.
  const samples=[-.011,-.006].map(dy=>
    patch(source,slot.cx-source.height/900,slot.cy+source.height*dy,source.height*.080));
  return rankSamples(samples,references);
}

// Some box portraits use a different pose than the catalogue. These
// quantized 9x9 RGB descriptors use the same centre as the selected slot.
// Only allow a close match, with the usual runner-up check at the caller.
const boxPoses=new Map([
  ['1036100','cb8ca5db4ca3ec4db4ec6ecaeeeb95a83db5db4ec4db4ec5dc6ddb863973c94dc5dc5ec4db3db4dc8976ba7b95db6ec7db6b83db8ec8a87ba8db6ed9edbedbdb8632dc9a97652dc8db8753dbadb8ca7db7bbaca8edaedbedaedbedbec9db4addba9ba8edcedcedcdc9cb7edb9eedccedcedcedcdb9ec9eeccee'], // Helion
  ['1037100','edcedccbba99eddeddfededcdcadccedceddeddedcfedeedcbb898edceedeedeededcedcbaacbb999eddeedeededdedcdccbaaaaa888567fededd345234766baa999eddcccedcbab9cc9aadcccbbcbba9acccdbbdccedcedccbba9a778cbb9cccbbccbcbbcbba9aa9aeddfee9ddfeedccdcccbbfeefeefeeded']  // Lunara
].map(([id,grid])=>[id,prepare(Int16Array.from(grid,c=>parseInt(c,16)*17))]));

function rankSamples(samples,references){
  return references.filter(r=>r.portraits).map(({entry,portraits})=>{
    let score=Infinity;
    for(const sample of samples)for(const ref of portraits)score=Math.min(score,error(sample,ref));
    const pose=boxPoses.get(entry.id);
    if(pose)for(const sample of samples){
      const alternate=error(sample,pose);
      if(alternate<=17)score=Math.min(score,alternate);
    }
    return {entry,score};
  }).sort((a,b)=>a.score-b.score);
}

// A selected portrait is enlarged and may have an inverted power label.
// Recover its position only on a confirmed grid. Leave the species for review.
export function highlightedGap(source,grid,occupied){
  const {height:h,width:w,data}=source;
  const {origin,shift,center}=grid;
  const light=(x,y)=>{
    const i=4*(Math.round(y)*w+Math.round(x));
    return Math.min(data[i],data[i+1],data[i+2]);
  };
  const gaps=[];
  for(let row=0;row<5;row++){
    const cols=origin===null ? 6-Math.abs(row-2) : 6;
    const cy=origin===null ? shift+h*(.188+row*.1465) : origin+row*h*.1635;
    for(let col=0;col<cols;col++){
      const cx=center+(col-(cols-1)/2)*h*.1315;
      if(cx<h*.07 || cx>w-h*.07 || cy<h*.08 || cy>h*.92 ||
         occupied.some(b=>Math.abs(b.x+b.width/2-cx)<h*.06 && Math.abs(b.y+b.height*.44-cy)<h*.06))continue;
      let sides=0;
      for(const sign of [-1,1]){
        let hits=0;
        for(let i=-5;i<=5;i++){
          const y=cy+i*h*.005;
          let edge=0;
          for(let d=Math.floor(h*.055);d<=Math.ceil(h*.064);d++)edge=Math.max(edge,light(cx+sign*d,y));
          if(edge>176 && edge-Math.min(light(cx+sign*h*.067,y),light(cx+sign*h*.071,y))>22)hits++;
        }
        if(hits>=8)sides++;
      }
      if(sides===2)gaps.push({x:Math.round(cx-h*.058),y:Math.round(cy-h*.066),
        width:Math.round(h*.116),height:Math.round(h*.14)});
    }
  }
  return gaps.length===1 ? gaps[0] : null;
}
