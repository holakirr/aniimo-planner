// Validate before display filters or merging by ID can drop stored entries.
export function videoCollection(raw){
  const pets=raw===null?[]:JSON.parse(raw);
  if(!Array.isArray(pets) || pets.some(p=>!p || typeof p.id!=='string' || !p.id.trim() ||
    typeof p.formId!=='string' || !p.formId.trim() || typeof p.name!=='string') ||
    new Set(pets.map(p=>p.id)).size!==pets.length)throw Error('Повреждена коллекция');
  return pets;
}

function element(tag,text='') {
  const node=document.createElement(tag);
  if(tag==='button') node.type='button';
  node.textContent=text;
  return node;
}

function waitFor(video,event,signal) {
  return new Promise((resolve,reject)=>{
    const timer=setTimeout(fail,15000);
    function cleanup(){
      clearTimeout(timer);
      video.removeEventListener(event,done);
      video.removeEventListener('error',fail);
      signal.removeEventListener('abort',fail);
    }
    function done(){
      cleanup();
      resolve();
    }
    function fail(){
      cleanup();
      reject(new Error('Видео недоступно'));
    }
    video.addEventListener(event,done);
    video.addEventListener('error',fail);
    signal.addEventListener('abort',fail);
  });
}

async function seek(video,time,signal) {
  signal.throwIfAborted();
  if(video.currentTime===time && !video.seeking && video.readyState>=2) return;
  const ready=waitFor(video,'seeked',signal);
  video.currentTime=time;
  await ready;
}

// Compare reduced luminance maps. Edge energy favors readable text over motion blur.
function sample(video,ctx) {
  const {width:w,height:h}=ctx.canvas;
  ctx.drawImage(video,0,0,w,h);
  const rgba=ctx.getImageData(0,0,w,h).data;
  const pixels=new Uint8Array(w*h);
  let energy=0;
  for(let i=0;i<pixels.length;i++){
    const j=i*4;
    pixels[i]=(rgba[j]+2*rgba[j+1]+rgba[j+2])/4;
    if(i>=w && i%w) energy+=(pixels[i]-pixels[i-1])**2+(pixels[i]-pixels[i-w])**2;
  }
  return {time:video.currentTime,pixels,sharpness:energy/pixels.length};
}

function similar(a,b) {
  let changed=0;
  for(let i=0;i<a.length;i++){
    if(Math.abs(a[i]-b[i])>18 && ++changed>a.length*.045) return false;
  }
  return true;
}

// The selected pet can change while the grid and most of the UI stay still.
function samePanel(a,b) {
  let changes=0;
  for(let y=10;y<108;y++) for(let x=162;x<219;x++){
    const i=y*224+x;
    if(Math.abs(a[i]-b[i])>18 && ++changes>70)return false;
  }
  return true;
}

// Ignore opaque title slides covering both the grid and the card header.
// Manual sampling keeps every group, including dark frames.
function obscured(pixels){
  let dark=0,header=0;
  for(let y=15;y<99;y+=2)for(let x=40;x<184;x+=2)if(pixels[y*224+x]<48)dark++;
  for(let y=19;y<45;y++)for(let x=165;x<205;x++)if(pixels[y*224+x]<48)header++;
  if(dark<=1800 || header<=440)return false;
  // Require a rectangular overlay with long edges on all four sides.
  // Brightness alone cannot distinguish a dim card from a title slide.
  function border(width,height,stride,step,side){
    const from=Math.floor(height/6),to=height-from;
    for(let d=3;d<width/4;d++){
      const x=side<0 ? d : width-1-d;
      let hits=0;
      for(let y=from;y<to;y++){
        const i=x*stride+y*step;
        if(pixels[i]<55 && pixels[i+side*3*stride]>72)hits++;
      }
      if(hits>(to-from)*.7)return true;
    }
    return false;
  }
  return [-1,1].every(side=>border(224,126,1,224,side) && border(126,224,224,1,side));
}

async function scan(video,signal,status,limit,mode,file,auto) {
  const cards=mode==='cards';
  const canvas=element('canvas');
  canvas.width=224;
  canvas.height=126;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  const count=Math.min(480,Math.max(1,Math.ceil(video.duration*(cards?5:3))));
  const groups=[];
  const times=Array.from({length:count},(_,i)=>(i+.5)*video.duration/count);
  function visit(source,i){
    status.textContent='Проверяю кадры ('+(i+1)+' из '+count+').';
    const frame=sample(source,ctx);
    frame.time=times[i];
    if(frame.sharpness<12) return;
    const match=groups.find(g=>similar(g.pixels,frame.pixels) && (!cards || samePanel(g.pixels,frame.pixels)));
    if(match){
      // A repeated page later in the clip must not reorder overlapping rows.
      if(match.last!==i-1) return;
      match.last=i;
      match.hits++;
      if(frame.sharpness<=match.sharpness) return;
      Object.assign(match,frame);
    }else{
      frame.last=i;
      frame.hits=1;
      groups.push(frame);
    }
    (match || frame).thumbnail=canvas.toDataURL('image/jpeg',.85);
  }
  if(globalThis.VideoDecoder && count>=16){
    try{
      const {sequential}=await import('./video-decode.js');
      if(!await sequential(file,video,times,signal,visit))groups.length=0;
    }catch{groups.length=0;}
  }
  if(!groups.length)for(let i=0;i<count;i++){
    await seek(video,times[i],signal);
    visit(video,i);
  }
  const peak=Math.max(0,...groups.map(g=>g.sharpness));
  // Prefer pauses when available. For continuous scrolling, spread picks across the clip.
  let readable=groups.filter(g=>g.sharpness>=peak*(cards ? .18 : .38));
  if(auto && cards){
    const visible=readable.filter(g=>!obscured(g.pixels));
    if(visible.length)readable=visible;
  }
  const pauses=readable.filter(g=>g.hits>1);
  // Keep brief cards even when another page was open for much longer.
  if(cards && pauses.length<limit){
    const brief=readable.filter(g=>g.hits===1);
    return pauses.concat(spread(brief,limit-pauses.length)).sort((a,b)=>a.time-b.time);
  }
  return spread(pauses.length>=2 ? pauses : readable,limit);
}

function spread(pool,limit){
  const size=Math.min(limit,pool.length);
  return Array.from({length:size},(_,i)=>{
    const start=Math.floor(i*pool.length/size);
    const end=Math.floor((i+1)*pool.length/size);
    return pool.slice(start,end).reduce((a,b)=>a.sharpness>b.sharpness ? a : b);
  });
}

async function exportFrames(video,frames,signal,status) {
  const canvas=element('canvas');
  const scale=Math.min(1,4096/Math.max(video.videoWidth,video.videoHeight));
  canvas.width=Math.round(video.videoWidth*scale);
  canvas.height=Math.round(video.videoHeight*scale);
  const ctx=canvas.getContext('2d');
  const transfer=new DataTransfer();
  for(const frame of frames){
    status.textContent='Готовлю снимки ('+(transfer.items.length+1)+' из '+frames.length+').';
    await seek(video,frame.time,signal);
    ctx.drawImage(video,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',.97));
    if(!blob || blob.size>20*1024*1024) throw new Error('Ошибка экспорта');
    transfer.items.add(new File([blob],'frame-'+Math.round(frame.time*1000)+'.jpg',{type:blob.type}));
  }
  return transfer.files;
}

if(!customElements.get('aniimo-video-picker')){
  customElements.define('aniimo-video-picker',class extends HTMLElement {
    disconnectedCallback(){this.clearVideo?.();}
  });
}

export function videoPicker(mode,onFiles,automatic=false) {
  const limit=mode==='stock' ? 5 : 50;
  const root=element('aniimo-video-picker');
  const input=element('input');
  input.type='file';
  input.accept='video/*';
  input.hidden=true;
  const choose=element('button','Выбрать видео');
  choose.onclick=()=>input.click();
  const hint=element('small', 'Видео останется на устройстве. '+(mode==='cards'
    ? 'Задержись на каждой карточке на секунду.'
    : 'При прокрутке делай паузы на секунду и оставляй один ряд с прошлого кадра.'));
  const status=element('small');
  status.setAttribute('role','status');
  const cancel=element('button','Убрать видео');
  const editor=element('div');
  const video=element('video');
  video.muted=true;
  video.playsInline=true;
  video.preload='auto';
  const add=element('button','Добавить текущий кадр');
  const list=element('div');
  list.className='video-frames';
  const submit=element('button','Распознать кадры');
  editor.append(video,add,list,submit);
  root.append(input,choose,hint);
  const manual=element('input');
  if(automatic){
    manual.type='checkbox';
    const label=element('label');
    label.append(manual,' Проверить кадры перед распознаванием');
    root.append(label);
  }
  root.append(status,editor,cancel);
  let controller,url,frames;

  function clear(){
    controller?.abort();
    if(url){
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
      url=null;
    }
    frames=[];
    list.replaceChildren();
    editor.hidden=cancel.hidden=true;
    choose.disabled=false;
    status.textContent='';
  }
  root.clearVideo=cancel.onclick=clear;
  clear();

  function render(){
    frames.sort((a,b)=>a.time-b.time);
    list.replaceChildren();
    for(const frame of frames){
      const item=element('div');
      const time=frame.time.toFixed(2)+' с';
      const view=element('button',time);
      const img=element('img');
      img.alt='';
      img.src=frame.thumbnail;
      view.prepend(img);
      view.onclick=()=>{
        video.pause();
        video.currentTime=frame.time;
      };
      const remove=element('button','Убрать');
      remove.setAttribute('aria-label','Убрать кадр '+time);
      remove.onclick=()=>{
        frames=frames.filter(f=>f!==frame);
        render();
      };
      item.append(view,remove);
      list.append(item);
    }
    status.textContent='Выбрано '+frames.length+' из '+limit+'. Проверь кадры. '+
      (frames.length===limit ? 'Чтобы добавить другой кадр, убери один из выбранных.' : 'Пропущенные можно добавить вручную.');
    submit.disabled=!frames.length;
    add.disabled=frames.length>=limit;
    video.controls=true;
    editor.hidden=false;
  }

  input.onchange=async()=>{
    const file=input.files[0];
    input.value='';
    if(!file) return;
    clear();
    controller=new AbortController();
    const {signal}=controller;
    cancel.hidden=false;
    status.textContent='Открываю видео…';
    try{
      const ready=waitFor(video,'loadeddata',signal);
      video.src=url=URL.createObjectURL(file);
      await ready;
      if(!Number.isFinite(video.duration) || video.duration<=0) throw new Error('Нет длительности');
      const result=await scan(video,signal,status,limit,mode,file,automatic && !manual.checked);
      await seek(video,result[0]?.time || 0,signal);
      if(signal.aborted) return;
      frames=result;
      render();
      if(automatic && !manual.checked && frames.length)await submit.onclick();
    }catch{
      if(signal.aborted) return;
      clear();
      status.textContent='Не удалось прочитать видео. Попробуй MP4 (H.264) или выбери снимки.';
    }
  };

  add.onclick=()=>{
    video.pause();
    if(video.seeking || video.readyState<2){
      status.textContent='Дождись загрузки кадра и попробуй ещё раз.';
      return;
    }
    if(frames.some(f=>Math.abs(f.time-video.currentTime)<.01)){
      status.textContent='Этот кадр уже выбран.';
      return;
    }
    const canvas=element('canvas');
    canvas.width=224;
    canvas.height=126;
    const frame=sample(video,canvas.getContext('2d'));
    frame.thumbnail=canvas.toDataURL('image/jpeg',.85);
    frames.push(frame);
    render();
  };

  submit.onclick=async()=>{
    const {signal}=controller;
    video.pause();
    video.controls=false;
    editor.hidden=true;
    choose.disabled=true;
    try{
      const files=await exportFrames(video,frames,signal,status);
      if(signal.aborted) return;
      cancel.hidden=true;
      status.textContent='Передаю кадры на распознавание…';
      await onFiles(files);
      if(!signal.aborted) clear();
    }catch{
      if(signal.aborted) return;
      cancel.hidden=false;
      choose.disabled=false;
      render();
      status.textContent='Не удалось обработать кадры. Выбери меньше кадров или попробуй другой файл.';
    }
  };
  return root;
}
