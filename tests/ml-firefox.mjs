import {createServer} from 'node:http';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {firefox,webkit} from 'playwright';
const root=fileURLToPath(new URL('../',import.meta.url));
const target=process.argv.includes('--webkit')?'webkit':'firefox';
const fixtureDir=process.env.AUDIO_FIXTURES || join(tmpdir(),'audio-intelligence-librispeech-fixtures');
const mime={'.js':'text/javascript','.mjs':'text/javascript','.json':'application/json','.wasm':'application/wasm','.wav':'audio/wav'};
const requests=[];
const server=createServer(async(req,res)=>{
  try{
    const p=new URL(req.url,'http://localhost').pathname;
    requests.push({method:req.method,url:p});
    if(p==='/'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<title>WASM inference verification</title><script type="module">import * as ml from "/src/ml/index.js";window.ml=ml;</script>');return;}
    if(!/^\/(?:src\/ml|vendor\/ml|model-mirror|fixtures)\//.test(p)){res.writeHead(404).end();return;}
    const file=p.startsWith('/fixtures/')?join(fixtureDir,p.split('/').at(-1)):p.startsWith('/src/ml/')?resolve(root,'.'+p):resolve(root,'public','.'+p);
    const data=await readFile(file);res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream','Content-Length':data.length});res.end(data);
  }catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
const browser=target==='webkit'?await webkit.launch({headless:true}):await firefox.launch({headless:true,firefoxUserPrefs:{'dom.webgpu.enabled':false}});
try{
  const page=await browser.newPage();
  const external=[];
  page.on('request',r=>{if(!r.url().startsWith(origin))external.push({method:r.method(),url:r.url()});});
  page.on('pageerror',e=>console.error('Page error:',e.message));
  await page.goto(origin);
  await page.waitForFunction(()=>!!window.ml);
  const env=await page.evaluate(()=>({ua:navigator.userAgent,gpu:!!navigator.gpu,isolated:crossOriginIsolated}));
  console.log(env);
  const results=[];
  for(const [kind,id,mode] of [['segment','segmentation','maximum'],['embed','embedding','maximum'],['asr','whisper-tiny','efficiency'],['asr','whisper-base','maximum']]){
    console.log('Checking '+id);
    const result=await page.evaluate(async({kind,id,mode})=>{
      try{
        await ml.manager.init();
        await ml.manager.install(id);
        const data=new DataView(await(await fetch('/fixtures/6930-75918-0000.wav')).arrayBuffer());
        // The verifier receives a known mono 16 kHz PCM16 WAV. Decoding the fixture here
        // permits a separate test of WASM on WebKit ports that omit Web Audio.
        let offset=12, audio;
        while(offset+8<=data.byteLength){
          const tag=String.fromCharCode(...[0,1,2,3].map(j=>data.getUint8(offset+j)));
          const size=data.getUint32(offset+4,true);
          if(tag==='data'){
            audio=Float32Array.from({length:size/2},(_,i)=>data.getInt16(offset+8+i*2,true)/32768);
            break;
          }
          offset+=8+size+(size%2);
        }
        if(!audio)throw Error('Invalid PCM fixture.');
        const r=await ml.infer(kind,audio,{mode,backend:'wasm',language:'en'});
        const state={...ml.manager.state(id)};
        ml.disposeModels();
        return {id,result:r.embedding?{dimension:r.embedding.length}:r,state};
      }catch(e){return {id,error:e.message};}
    },{kind,id,mode});
    results.push(result);console.log(JSON.stringify(result).slice(0,400));
  }
  await mkdir(join(root,'.ml-work'),{recursive:true});
  await writeFile(join(root,'.ml-work','verification-'+target+'.json'),JSON.stringify({env,platform:process.platform,version:browser.version(),results,requests,external},null,2));
  if(results.some(r=>r.error))process.exitCode=1;
}finally{await browser.close();server.close();server.closeAllConnections();}
