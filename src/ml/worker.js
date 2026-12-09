import {cacheName, fileKey, hubURL, checksum} from './metadata.js';

let runtime,engine,active,cache,root,model,threads,lastFallback,cacheIssue;
const nativeFetch=globalThis.fetch.bind(globalThis);
function restrictRuntimeReads(){
  // Transformers may probe for optional configs. Serve a local miss for these.
  // A missing or corrupt cached model can never trigger a second download here.
  self.fetch=(resource,options)=>{
    const url=new URL(typeof resource==='string'||resource instanceof URL ? resource : resource.url,root);
    if(url.origin===new URL(root).origin && url.href.startsWith(new URL('vendor/ml/',root).href))
      return nativeFetch(resource,options);
    return Promise.resolve(new Response(null,{status:404}));
  };
}
async function load(backend,mode){
  if(engine && active===backend) return;
  if(engine) await release();
  const started=performance.now();
  postMessage({type:'state',changes:{status:'Loading',backend,loaded:false}});
  runtime ||= await import(/* @vite-ignore */ new URL('vendor/ml/transformers.min.js',root).href);
  restrictRuntimeReads();
  const {env}=runtime;
  threads=self.crossOriginIsolated && typeof SharedArrayBuffer==='function' && mode==='maximum'
    ? Math.max(1,Math.floor((navigator.hardwareConcurrency||2)/2)) : 1;
  env.backends.onnx.wasm.wasmPaths=new URL('vendor/ml/',root).href;
  env.backends.onnx.wasm.numThreads=threads;
  env.backends.onnx.wasm.proxy=false;
  env.allowRemoteModels=false;
  env.allowLocalModels=true;
  env.useBrowserCache=false;
  env.useCustomCache=true;
  cache ||= await caches.open(cacheName(root));
  env.customCache={
    async match(request){
      const file=model.files.find(item=>
        hubURL(model,item)===request || '/models/'+model.repo+'/'+item.path===request);
      if(!file) return undefined;
      const key=fileKey(root,model,file);
      try{
        const response=await cache.match(key);
        if(!response) throw Error('The verified entry was removed from browser storage.');
        if(response.headers.get('X-Audio-SHA256')!==file.sha256 || Number(response.headers.get('Content-Length'))!==file.bytes)
          throw Error('Model metadata failed its integrity check.');
        // Read one immutable cache entry, then let the runtime stream a fresh response.
        // Returning new Response(bytes) would retain another copy of a large ONNX graph.
        const bytes=await response.arrayBuffer();
        if(bytes.byteLength!==file.bytes || await checksum(bytes)!==file.sha256){
          await cache.delete(key);
          throw Error('Model bytes failed their SHA-256 check.');
        }
        return await cache.match(key);
      }catch(error){
        cacheIssue=file.path+' — '+(error.message||String(error));
        return undefined;
      }
    },
    put(){throw Error('Only the model manager can write model files.');}
  };
  const options={device:backend,dtype:model.dtype,revision:model.version,local_files_only:true};
  const repo=model.repo;
  if(model.id.startsWith('whisper')){
    const [tokenizer,processor]=await Promise.all([
      runtime.AutoTokenizer.from_pretrained(repo,options),runtime.AutoProcessor.from_pretrained(repo,options)
    ]);
    engine={tokenizer,processor,model:await runtime.WhisperForConditionalGeneration.from_pretrained(repo,options)};
  } else if(model.id==='separation'){
    engine={model:await runtime.PreTrainedModel.from_pretrained(repo,{
      ...options,config:{model_type:'custom'},subfolder:'',model_file_name:'convtasnet_sepnoisy_16k'
    })};
  } else {
    const isSeg=model.id==='segmentation';
    const processor=await (isSeg?runtime.AutoProcessor:runtime.AutoFeatureExtractor).from_pretrained(repo,options);
    engine={processor,model:await (isSeg?runtime.AutoModelForAudioFrameClassification:runtime.AutoModel).from_pretrained(repo,options)};
  }
  active=backend;
  postMessage({type:'state',changes:{status:'Running',loaded:true,backend,threads,loadMs:performance.now()-started}});
}
async function release(){
  try{await engine?.model.dispose();}finally{engine=undefined;active=undefined;}
}
async function recognize(audio,language,runId){
  const {processor,model:whisper,tokenizer}=engine;
  const inputs=await processor(audio);
  let detected=null;
  if(language==='auto'){
    // The v3 generate helper defaults missing language to English. Whisper predicts language
    // from its first decoder step when prompted only with the start-of-transcript token.
    const config=whisper.generation_config;
    const entries=Object.entries(config.lang_to_id);
    const mask=(_ids,scores)=>{
      let best=-Infinity,bestToken=0;
      for(const [,token] of entries) if(scores.data[token]>best){best=scores.data[token];bestToken=token;}
      scores.data.fill(-Infinity); scores.data[bestToken]=0;
      return scores;
    };
    const tokens=await whisper.generate({...inputs,decoder_input_ids:[config.decoder_start_token_id],
      max_new_tokens:1,begin_suppress_tokens:[],suppress_tokens:[],forced_decoder_ids:null,logits_processor:[mask]});
    const token=Number(tokens.data[tokens.size-1]);
    detected=entries.find(([,value])=>value===token)?.[0]?.slice(2,-2);
    if(!detected) throw Error('Whisper could not resolve a supported language.');
    language=detected;
    tokens.dispose?.();
  }
  let partial='';
  const streamer=new runtime.TextStreamer(tokenizer,{skip_prompt:true,callback_function:text=>{
    partial+=text;
    postMessage({type:'partial',runId,text:partial.trimStart()});
  }});
  const tokens=await whisper.generate({...inputs,language,task:'transcribe',do_sample:false,
    max_new_tokens:Math.min(440,Math.max(32,Math.ceil(audio.length/16000*12))),streamer});
  const text=tokenizer.batch_decode(tokens,{skip_special_tokens:true})[0].trim();
  tokens.dispose?.();
  return {text,language:detected||language,languageSource:detected?'detected':'selected'};
}
async function segment(audio){
  const actual=audio.length/16000;
  // The powerset model was trained on 10-second chunks. Pad only at the end and
  // return exclusively the time interval belonging to the actual observation.
  const padded=new Float32Array(160000);
  padded.set(audio);
  const inputs=await engine.processor(padded);
  const {logits}=await engine.model(inputs);
  const regions=engine.processor.post_process_speaker_diarization(logits,padded.length)[0];
  const labels=[[],[0],[1],[2],[0,1],[0,2],[1,2]];
  const frames=regions.filter(r=>r.start<actual).map(r=>({
    start:r.start,end:Math.min(actual,r.end),speakers:labels[r.id],probability:r.confidence
  }));
  logits.dispose?.();
  return {frames,localIds:true};
}
async function execute(job){
  const {audio,kind,runId,options}=job;
  if(kind==='asr') return recognize(audio,options.language||'en',runId);
  if(kind==='segment') return segment(audio);
  if(kind==='separate'){
    const input=new runtime.Tensor('float32',audio,[1,audio.length]);
    const output=await engine.model({mixture:input});
    const tensor=Object.values(output)[0], stride=tensor.dims[2];
    if(tensor.dims.length!==3||tensor.dims[1]!==2||!stride) throw Error('Unexpected separator output.');
    const count=Math.min(stride,audio.length);
    const sources=[tensor.data.slice(0,count),tensor.data.slice(stride,stride+count)];
    if(sources.some(pcm=>!pcm.every(Number.isFinite))) throw Error('The separator returned invalid audio.');
    tensor.dispose?.();input.dispose?.();
    return {sources};
  }
  const inputs=await engine.processor(audio);
  const result=await engine.model(inputs);
  const vector=result.embeddings||result.last_hidden_state||Object.values(result)[0];
  const embedding=Float32Array.from(vector.data);
  if(!embedding.length || !embedding.every(Number.isFinite)) throw Error('The voice embedding was invalid.');
  vector.dispose?.();
  return {embedding};
}
let preferred,available;
async function run(job){
  root=job.root;
  model=job.model;
  const {runId,options,audio}=job;
  if(preferred!==options.backend){
    preferred=options.backend;
    available=preferred==='wasm'?'wasm':undefined;
    lastFallback=options.fallback||null;
  }
  if(!available){
    if(model.id==='whisper-tiny'){
      available='wasm';
      lastFallback='The Tiny 8-bit pack uses WASM. Its WebGPU output failed transcription validation.';
    }
  }
  if(!available){
    const adapter=await navigator.gpu?.requestAdapter().catch(()=>null);
    available=adapter?'webgpu':'wasm';
    if(!adapter) lastFallback='WebGPU adapter unavailable. Using WASM.';
  }
  try{
    let result,started;
    const backend=available;
    cacheIssue=null;
    try{
      if(active!==backend && navigator.locks){
        // Allocate each graph under a shared origin lock. Ready models can still run in parallel.
        await navigator.locks.request(cacheName(root)+':initialize',()=>load(backend,options.mode));
      }else await load(backend,options.mode);
      postMessage({type:'state',changes:{status:'Running',fallback:lastFallback}});
      started=performance.now();
      result=await execute(job);
    }catch(error){
      if(backend!=='webgpu') throw error;
      postMessage({type:'fallback',runId,reason:'WebGPU failed. Using WASM. '+String(error.message||error)});
      return;
    }
    const latencyMs=performance.now()-started;
    postMessage({type:'result',runId,result,changes:{status:'Ready',latencyMs,rtf:latencyMs/(audio.length/16),backend:available,threads,
      fallback:lastFallback,loaded:true,error:''}});
  }catch(error){
    const detail=cacheIssue?'Model cache read failed for '+cacheIssue:(error.message||String(error));
    postMessage({type:'error',runId,error:detail.replace(/[.!]+$/,'')+'. Check available memory and the model cache, then retry.'});
  }
}
let tail=Promise.resolve();
self.onmessage=({data})=>{
  tail=tail.then(()=>run(data)).catch(error=>postMessage({type:'error',runId:data.runId,error:error.message||String(error)}));
};

