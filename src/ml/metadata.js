import catalogue from './models.json' with {type:'json'};
import codes from './languages.json' with {type:'json'};

export const models = catalogue;
const names = new Intl.DisplayNames(['en'], {type:'language'});
const displayNames = {ba:'Bashkir',bo:'Tibetan',jw:'Javanese',nn:'Norwegian Nynorsk'};
export const languages = [{code:'en',name:'English'}, {code:'auto',name:'Auto Detect'},
  ...codes.filter(code=>code!=='en').map(code=>({code,name:displayNames[code] || names.of(code) || code})).sort((a,b)=>a.name.localeCompare(b.name,'en'))];
export const requiredModels = mode => [mode==='maximum'?'whisper-base':'whisper-tiny','segmentation','embedding'];
export function modelFor(kind, mode) {
  if(kind==='asr') return mode==='maximum'?'whisper-base':'whisper-tiny';
  if(kind==='segment') return 'segmentation';
  if(kind==='embed') return 'embedding';
  if(kind==='separate') return 'separation';
  throw Error('Unknown inference task.');
}
export function cacheName(root){return 'audio-intelligence-models:'+new URL(root).pathname;}
export function fileKey(root,model,file){return new URL('model-mirror/'+model.version+'/'+file.path,root).href;}
export function hubURL(model,file){return 'https://huggingface.co/'+model.repo+'/resolve/'+model.version+'/'+file.path;}
export async function checksum(buffer){
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',buffer));
  return Array.from(bytes,byte=>byte.toString(16).padStart(2,'0')).join('');
}
