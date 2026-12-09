import {ModelManager} from './manager.js';
import {models, modelFor, languages, requiredModels} from './metadata.js';
export {models,languages,requiredModels};
const root=new URL(import.meta.env?.BASE_URL || './',document.baseURI).href;
export const manager=new ModelManager(root);
const workers=new Map();
let sequence=0;

export function canInfer(kind,{mode='efficiency'}={}){
  return !!manager.state(modelFor(kind,mode))?.installed;
}
function terminate(id){
  const proc=workers.get(id);
  if(!proc) return;
  workers.delete(id);
  proc.worker.terminate();
  for(const job of proc.jobs.values()) job.reject(new DOMException('Inference stopped.','AbortError'));
  proc.jobs.clear();
  manager.update(id,{loaded:false,backend:null,status:manager.state(id).installed?'Ready':'Not Installed'});
}
manager.onUnload=terminate;
export function disposeModels(){for(const id of [...workers.keys()]) terminate(id);}

function send(proc,job){
  const options={...job.options};
  if(proc.fallback){options.backend='wasm';options.fallback=proc.fallback;}
  // Retain one bounded window until success so a fresh runtime can replay it.
  proc.worker.postMessage({root,runId:job.runId,model:proc.model,kind:job.kind,audio:job.audio,options});
}
function attach(proc){
  const id=proc.model.id;
  const worker=new Worker(new URL('./worker.js',import.meta.url),{type:'module',name:'Audio Intelligence '+id});
  proc.worker=worker;
  worker.onmessage=({data})=>{
    if(proc.worker!==worker || workers.get(id)!==proc) return;
    const job=proc.jobs.get(data.runId);
    if(data.type==='fallback'){
      // ONNX Runtime can retain a failed WebGPU initialization in module state.
      // A new worker guarantees the CPU retry has a clean runtime and WASM heap.
      worker.terminate();
      proc.fallback=data.reason;
      manager.update(id,{status:'Loading',backend:'wasm',fallback:data.reason,loaded:false});
      attach(proc);
      for(const pending of proc.jobs.values()){pending.partial?.('');send(proc,pending);}
      return;
    }
    if(data.changes) manager.update(id,data.changes);
    if(data.type==='partial') job?.partial?.(data.text);
    if(data.type==='result'||data.type==='error'){
      proc.jobs.delete(data.runId);
      if(data.error){
        manager.update(id,{status:'Failed',error:data.error});
        job?.reject(Error(data.error));
      }else job?.resolve(data.result);
    }
  };
  worker.onerror=e=>{
    if(proc.worker!==worker || workers.get(id)!==proc) return;
    const message=e.message||'Inference worker stopped.';
    for(const job of proc.jobs.values()) job.reject(Error(message));
    terminate(id);
    manager.update(id,{status:'Failed',error:message});
  };
}
function getWorker(model,mode,backend){
  const id=model.id,current=workers.get(id);
  if(current && current.mode===mode && current.backend===backend) return current;
  if(current) terminate(id);
  const proc={model,mode,backend,fallback:null,jobs:new Map()};
  attach(proc);
  workers.set(id,proc);
  return proc;
}
export async function infer(kind,audio,{mode='efficiency',backend='auto',language='en',onPartial}={}){
  const id=modelFor(kind,mode), model=models.find(item=>item.id===id);
  if(!canInfer(kind,{mode})) throw Error(model.name+' must be installed in Models before inference.');
  if(!(audio instanceof Float32Array)||!audio.length || audio.length>(kind==='segment'?10:kind==='separate'?8:30)*16000)
    throw Error('Supply a nonempty 16 kHz mono window within the model duration limit.');
  const proc=getWorker(model,mode,backend);
  if(proc.jobs.size>=4) throw Error('The inference queue is full.');
  const runId=++sequence;
  return new Promise((resolve,reject)=>{
    const job={runId,kind,audio:audio.slice(),options:{mode,backend,language},resolve,reject,partial:onPartial};
    proc.jobs.set(runId,job);
    send(proc,job);
  });
}
