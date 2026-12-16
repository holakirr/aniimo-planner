import {videoPicker} from './video-import.js';

export function videoOption(mode,onFiles){
  const option=document.createElement('details');
  option.className='video-option';
  const summary=document.createElement('summary');
  summary.textContent='Из записи экрана';
  option.append(summary);
  option.ontoggle=()=>{
    if(!option.open || option.childElementCount>1)return;
    const picker=videoPicker(mode,async files=>{
      await onFiles(files);
      option.open=false;
    });
    option.append(picker);
  };
  return option;
}
