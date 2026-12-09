import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {join,resolve,extname} from 'node:path';
import {tmpdir} from 'node:os';
import {storageChecks} from './ml-storage.mjs';
import {separationCheck} from './ml-separation.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const flags=new Set(process.argv.slice(2));
const backend=flags.has('--gpu')?'webgpu':'wasm';
const fixtureName=flags.has('--mandarin')?'mandarin.wav':'6930-75918-0000.wav';
const fixtureDir=process.env.AUDIO_FIXTURES||join(tmpdir(),'audio-intelligence-librispeech-fixtures');
const requests=[],browserRequests=[];
const types={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.json':'application/json','.wav':'audio/wav'};

const server=createServer(async(req,res)=>{
  try{
    const path=new URL(req.url,'http://localhost').pathname;
    requests.push({method:req.method,path});
    if(flags.has('--isolated')){
      res.setHeader('Cross-Origin-Opener-Policy','same-origin');
      res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
    }
    if(path==='/'){
      res.writeHead(200,{'Content-Type':'text/html'});
      res.end('<title>Model verification</title><script type="module">import * as ml from "/src/ml/index.js";window.ml=ml;</script>');return;
    }
    if(!/^\/(?:src\/ml|fixtures|model-mirror|vendor\/ml)\//.test(path)){res.writeHead(404).end();return;}
    const file=path.startsWith('/fixtures/')?join(fixtureDir,path.split('/').at(-1)):resolve(root,path.startsWith('/src/')?'.':'public','.'+path);
    let body=await readFile(file);
    // Test-only fault injection at the worker source, never compiled into the site.
    if(path==='/src/ml/worker.js' && flags.has('--fallback')){
      body=Buffer.concat([Buffer.from("GPUAdapter.prototype.requestDevice=async()=>{throw Error('Injected GPU startup failure.');};\n"),body]);
    }
    if(path==='/src/ml/worker.js' && flags.has('--run-failure')){
      body=Buffer.from(body.toString().replace('result=await execute(job);',"if(backend==='webgpu')throw Error('Injected inference failure.');result=await execute(job);"));
    }
    res.writeHead(200,{'Content-Type':types[extname(path)]||'application/octet-stream','Content-Length':body.length});res.end(body);
  }catch{res.writeHead(404).end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
  browser=await chromium.launch({
    channel:process.env.EDGE_PATH?undefined:'msedge',executablePath:process.env.EDGE_PATH,
    headless:true,args:backend==='wasm'?['--disable-webgpu','--disable-gpu']:[]
  });
  const context=await browser.newContext();
  context.on('request',req=>browserRequests.push({method:req.method(),url:req.url().replace(origin,'<test-origin>')}));
  const page=await context.newPage();
  await page.goto(origin);await page.waitForFunction(()=>!!window.ml);
  const env=await page.evaluate(async()=>{
    const adapter=await navigator.gpu?.requestAdapter();
    return {browser:navigator.userAgent,cores:navigator.hardwareConcurrency,isolated:crossOriginIsolated,
      gpu:!!navigator.gpu,adapter:adapter?{vendor:adapter.info.vendor,architecture:adapter.info.architecture}:null};
  });
  if(backend==='wasm'&&env.adapter)throw Error('GPU disable verification failed.');
  console.log(env);
  await page.evaluate(async()=>{
    await window.ml.manager.init();
    window.sample=async name=>{
      const ctx=new AudioContext({sampleRate:16000});
      try{
        const buffer=await ctx.decodeAudioData(await(await fetch('/fixtures/'+name)).arrayBuffer());
        return new Float32Array(buffer.getChannelData(0));
      }finally{await ctx.close();}
    };
  });
  const results=[];
  if(flags.has('--storage')){
    results.push(...await page.evaluate(storageChecks));
  } else if(flags.has('--separation')){
    results.push(await page.evaluate(separationCheck,backend));
  } else {
    let suite=[['segment','segmentation','maximum','en'],['embed','embedding','maximum','en'],
      ['asr','whisper-tiny','efficiency','en'],['asr','whisper-tiny','efficiency','auto'],['asr','whisper-base','maximum','en']];
    if(flags.has('--mandarin'))suite=[['asr','whisper-tiny','efficiency','auto'],['asr','whisper-base','maximum','zh']];
    if(flags.has('--isolated')||flags.has('--fallback')||flags.has('--run-failure'))suite=suite.slice(0,1);
    for(const [kind,id,mode,language] of suite){
      console.log('Testing '+id+' '+language);
      const item=await page.evaluate(async({kind,id,mode,language,fixtureName,backend})=>{
        try{
          await ml.manager.install(id);
          const audio=await sample(fixtureName);
          let partialCount=0;
          const value=await ml.infer(kind,audio,{mode,backend,language,onPartial:()=>partialCount++});
          const result=value.embedding?{dimension:value.embedding.length,norm:Math.hypot(...value.embedding)}:value;
          return {id,kind,language,duration:audio.length/16000,partialCount,result,state:ml.manager.state(id)};
        }catch(error){return {id,error:error.message,state:ml.manager.state(id)};}
      },{kind,id,mode,language,fixtureName,backend});
      if(item.result && kind==='asr'){
        const text=item.result.text.toLowerCase();
        if(flags.has('--mandarin')){
          if(item.result.language!=='zh'||!text.includes('今天'))item.error='Unexpected Mandarin language or initial phrase.';
        }else if(!/^concorde? returned to its place amidst the tents[.!]?$/i.test(text)||item.result.language!=='en'){
          item.error='Unexpected English transcript or language.';
        }
      }
      if(item.result&&kind==='segment'&&!item.result.frames.some(f=>f.speakers.length===1&&f.end-f.start>1))item.error='Expected single-reader interval missing.';
      if(item.result&&kind==='embed'&&(item.result.dimension!==256||!Number.isFinite(item.result.norm)))item.error='Invalid embedding.';
      if((flags.has('--fallback')||flags.has('--run-failure'))&&(item.state?.backend!=='wasm'||!item.state?.fallback))item.error='Missing WASM recovery.';
      if(flags.has('--isolated')&&!(item.state?.threads>1))item.error='Missing multithreaded execution.';
      results.push(item);
    }
  }
  console.log(JSON.stringify(results,null,2));
  await mkdir(join(root,'.ml-work'),{recursive:true});
  const key=[backend,...[...flags].filter(x=>x!=='--gpu').map(x=>x.slice(2))].join('-');
  await writeFile(join(root,'.ml-work','verification-'+key+'.json'),JSON.stringify({
    mode:backend,utc:new Date().toISOString(),env,fixture:fixtureName,results,serverRequests:requests,network:browserRequests
  },null,2));
  if(results.some(r=>r.error)||requests.some(r=>r.method!=='GET'))process.exitCode=1;
}finally{await browser?.close();server.close();server.closeAllConnections();}
