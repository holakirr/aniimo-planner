// One dedicated worker per card. No screenshot or OCR result leaves the device.
importScripts('./assets/ocr/tesseract-core-lstm.wasm.js');
let frames;
self.onmessage=async({data})=>{
  try {
    const retry=Array.isArray(data.retry);
    if(!retry)frames=data;
    const languages=retry?['eng-best']:['eng','rus'];
    const core=await TesseractCore();
    await Promise.all(languages.map(async lang=>{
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
