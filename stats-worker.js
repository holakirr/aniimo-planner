// One dedicated worker per card. No screenshot or OCR result leaves the device.
let pack,hasLoader=false;
try {
  importScripts('./assets/ocr/loader.js');
  hasLoader=typeof TesseractCore==='function';
} catch { /* Original bundle below also works without the compact loader. */ }
let frames;
self.onmessage=async({data})=>{
  try {
    const retry=Array.isArray(data.retry);
    if(!retry){
      // Tabs opened before the update send the frames array directly.
      frames=Array.isArray(data)?data:data.frames;
      pack=hasLoader?data.pack:null;
      if(!pack)importScripts('./assets/ocr/tesseract-core-lstm.wasm.js');
    }
    const languages=retry?['eng-best']:['eng','rus'];
    const core=await TesseractCore(pack?{wasmBinary:pack.wasm}:{});
    await Promise.all(languages.map(async lang=>{
      if(pack?.[lang]){
        core.FS.writeFile('/'+lang+'.traineddata',pack[lang]);
        return;
      }
      const response=await fetch('./assets/ocr/'+lang+'.traineddata');
      if(!response.ok) throw Error();
      core.FS.writeFile('/'+lang+'.traineddata',new Uint8Array(await response.arrayBuffer()));
    }));
    const api=new core.TessBaseAPI();
    if(api.Init(null,languages.join('+'),1,null)!==0) throw Error();
    const lines=[];
    for(const [index,frame] of frames.entries()) {
      if(retry && !data.retry.includes(index)){lines.push('');continue;}
      if(frame?.requiresCaption && !/form|форма/iu.test(lines.at(-1))){
        lines.push('');
        continue;
      }
      if(!frame){lines.push('');continue;}
      core.FS.writeFile('/input',new Uint8Array(frame.bytes));
      if(api.SetImageFile(1,0)===1) throw Error();
      api.SetVariable('tessedit_pageseg_mode',String(frame.mode));
      lines.push(api.GetUTF8Text());
      api.Clear();
    }
    api.End();
    self.postMessage(lines);
  } catch { self.postMessage(null); }
};
