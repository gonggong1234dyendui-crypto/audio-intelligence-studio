// Run directly after preparing model mirrors. Set AUDIO_FIXTURES to a directory
// of the three 16 kHz mono LibriSpeech WAV conversions listed in docs/audio.md.
import {createServer} from 'vite';
import {chromium} from 'playwright';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
const fixtures=process.env.AUDIO_FIXTURES||join(tmpdir(),'audio-intelligence-librispeech-fixtures');
const files=['6930-75918-0000.wav','2277-149896-0033.wav','3660-172183-0012.wav'];
const errors=[],requests=[];
const server=await createServer({logLevel:'error',server:{port:0,host:'127.0.0.1',watch:null,hmr:false},
  plugins:[{name:'audio-tests',configureServer(server){server.middlewares.use(async(req,res,next)=>{
    if(req.url==='/test-page'){res.setHeader('Content-Type','text/html');res.end('<title>Local analysis regression</title>');return;}
    const file=files.find(f=>req.url==='/fixtures/'+f);
    if(!file)return next();
    try {res.setHeader('Content-Type','audio/wav');res.end(await readFile(join(fixtures,file)));}catch{res.writeHead(404).end();}
  });}}]});
await server.listen();
const origin='http://127.0.0.1:'+server.httpServer.address().port;
const browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless:true,args:['--disable-gpu','--disable-webgpu','--use-fake-device-for-media-stream','--disable-background-timer-throttling',
    '--use-file-for-fake-audio-capture='+resolve('public/samples/two-readers.wav')]});
try {
  const context=await browser.newContext();
  context.on('request',req=>requests.push({method:req.method(),url:req.url()}));
  const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin+'/test-page');
  const hardware=await page.evaluate(async()=>({userAgent:navigator.userAgent,cores:navigator.hardwareConcurrency,
    gpuAdapter:!!(await navigator.gpu?.requestAdapter()),isolated:crossOriginIsolated}));
  if(hardware.gpuAdapter)throw Error('WASM-only test requires a disabled GPU.');
  await page.evaluate(async captureOnly=>{
    const ml=await import('/src/ml/index.js');
    const {AudioStudio,exportSession}=await import('/src/audio/studio.js');
    const {emptySession,updateSession}=await import('/src/audio/session.js');
    const {SessionSpeakers,classifyWindow}=await import('/src/audio/diarization.js');
    Object.assign(window,{ml,AudioStudio,exportSession,emptySession,updateSession,SessionSpeakers,classifyWindow});
    window.opts={mode:'efficiency',backend:'wasm',language:'en',consent:true,retain:false};
    await ml.manager.init();
    if(!captureOnly)for(const id of ['segmentation','embedding','whisper-tiny'])await ml.manager.install(id);
  },process.argv.includes('--capture'));
  if(process.argv.includes('--capture')){
    await context.grantPermissions(['microphone'],{origin});
    const result=await page.evaluate(async()=>{
      const s=new AudioStudio(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
      await s.startMicrophone({...opts,retain:true});
      await sleep(450);const first=s.stream.getAudioTracks()[0];
      // Inject the device-loss event delivered by a browser after unplugging.
      first.dispatchEvent(new Event('ended'));
      const unplugPaused=s.session.status==='paused' && first.readyState==='ended';
      await s.resume();await sleep(450);
      const next=s.stream.getAudioTracks()[0];
      next.dispatchEvent(new Event('mute'));
      const mutedPaused=s.session.status==='paused' && next.readyState==='ended';
      await s.resume();await sleep(450);
      const middle=s.stream.getAudioTracks()[0];
      await s.setDevice(s.options.deviceId || '');
      const changed=middle.readyState==='ended' && s.stream.getAudioTracks()[0]!==middle;
      await sleep(450);const last=s.stream.getAudioTracks()[0];
      dispatchEvent(new PageTransitionEvent('pagehide'));
      const releaseOnHide=s.session.status==='paused' && last.readyState==='ended';
      await s.stop();
      const retainedBytes=s.rawWav()?.size || 0;
      s.clear();const cleared=s.rawWav()===null;
      return {unplugPaused,mutedPaused,changed,releaseOnHide,retainedBytes,cleared};
    });
    await mkdir('.qa',{recursive:true});await writeFile('.qa/audio-capture.json',JSON.stringify({result,errors},null,2));
    console.log(JSON.stringify(result));if(Object.values(result).some(v=>!v)||errors.length)process.exitCode=1;
  }else if(process.argv.includes('--soak')) {
    await context.grantPermissions(['microphone'],{origin});
    const result=await page.evaluate(async()=>{
      const s=new AudioStudio(ml),started=performance.now();
      let maxQueue=0,maxDelay=0,maxHeap=0,maxLag=0,changes=0;
      const heapStart=performance.memory?.usedJSHeapSize ?? null;
      s.addEventListener('change',()=>{
        changes++;maxQueue=Math.max(maxQueue,s.session.performance.queue);
        maxDelay=Math.max(maxDelay,s.session.performance.delay || 0);
        maxHeap=Math.max(maxHeap,performance.memory?.usedJSHeapSize || 0);
        if(s.session.status==='running')maxLag=Math.max(maxLag,(performance.now()-started)/1000-s.session.duration);
      });
      await s.startMicrophone(opts);
      await new Promise(done=>setTimeout(done,120000));
      await s.stop();
      return {wallSeconds:(performance.now()-started)/1000,processedSeconds:s.session.duration,
        transcriptCount:s.session.transcripts.length,speakers:s.session.stats.speakerCount,regions:s.session.regions.length,
        maxQueue,skipped:s.session.performance.skipped,maxProcessingDelay:maxDelay,maxCaptureLag:maxLag,
        heapStart,maxHeap,heapEnd:performance.memory?.usedJSHeapSize ?? null,changes,
        retained:s.rawWav()!==null,notices:s.session.notices};
    });
    await mkdir('.qa',{recursive:true});await writeFile('.qa/audio-soak.json',JSON.stringify({hardware,result,errors,external:requests.filter(r=>!r.url.startsWith(origin))},null,2));
    console.log(JSON.stringify(result));
    if(result.processedSeconds<105||!result.transcriptCount||result.retained||errors.length)process.exitCode=1;
  } else if(process.argv.includes('--separation')) {
    const result=await page.evaluate(async()=>{
      const timeline=[];
      let enabled=false;
      const infer=async(kind,audio,options)=>{
        const event={kind,start:performance.now(),seconds:audio.length/16000};
        timeline.push(event);
        try{return await ml.infer(kind,audio,options);}finally{event.end=performance.now();}
      };
      const studio=new AudioStudio({infer,canInfer:(kind,options)=>enabled&&ml.canInfer(kind,options)});
      await studio.startSample(opts);
      while(studio.session.status!=='stopped'||studio.session.finalizing)await new Promise(r=>setTimeout(r,100));
      for(const id of ['whisper-base','separation'])await ml.manager.install(id);
      enabled=true;
      try{await studio.reanalyze({mode:'maximum',backend:'wasm',separateOverlap:true});}
      catch(error){
        const cache=await caches.open('audio-intelligence-models:/');
        const keys=await cache.keys();
        return {failure:error.message,cacheCount:keys.length,keys:keys.map(k=>new URL(k.url).pathname),
          states:ml.models.map(m=>({id:m.id,status:ml.manager.state(m.id).status,error:ml.manager.state(m.id).error})),
          quota:await navigator.storage.estimate(),timing:timeline};
      }
      const s=studio.session,rows=s.transcripts.filter(row=>row.separated);
      const parallel=timeline.some((a,i)=>timeline.some((b,j)=>i!==j&&a.kind!==b.kind&&a.start<b.end&&b.start<a.end));
      const vtt=exportSession(s,'VTT').text;
      const out={stats:s.stats,rows,parallel,timing:timeline.map(e=>({kind:e.kind,ms:Math.round(e.end-e.start),seconds:e.seconds})),
        distinctIds:new Set(rows.map(r=>r.id)).size===rows.length,anonymous:rows.every(r=>r.speaker===null),
        exportedSourceA:vtt.includes('estimated source A'),exportedSourceB:vtt.includes('estimated source B')};
      studio.dispose();return out;
    });
    await mkdir('.qa',{recursive:true});await writeFile('.qa/audio-separated.json',JSON.stringify({hardware,result,errors},null,2));
    console.log(JSON.stringify(result));
    if(result.failure||result.rows.length<2||!result.distinctIds||!result.anonymous||!result.parallel||!result.exportedSourceA||!result.exportedSourceB||errors.length)process.exitCode=1;
  } else {
  const scenarios=await page.evaluate(async(files)=>{
    const context=new OfflineAudioContext(1,1,16000);
    const voices=await Promise.all(files.map(async file=>{
      const b=await context.decodeAudioData(await(await fetch('/fixtures/'+file)).arrayBuffer());
      const samples=b.getChannelData(0);let peak=0;for(const x of samples)peak=Math.max(peak,Math.abs(x));
      return samples.map(x=>x/peak*0.4);
    }));
    async function scenario(label,events,noise=0) {
      const pcm=new Float32Array(160000);
      const isolated=voices.map(()=>new Float32Array(pcm.length));
      for(const [speaker,sec,rate=1] of events){
        const voice=voices[speaker], start=Math.floor(sec*16000);
        for(let i=0;i<voice.length/rate && start+i<pcm.length;i++){
          const sample=voice[Math.floor(i*rate)];
          isolated[speaker][start+i]+=sample;pcm[start+i]+=sample;
        }
      }
      let seed=8419;
      for(let i=0;i<pcm.length && noise;i++){seed=(Math.imul(seed,1664525)+1013904223)>>>0;pcm[i]+=(seed/2**31-1)*noise;}
      const session=emptySession(), profiles=new SessionSpeakers(), startAt=performance.now();
      session.regions=await classifyWindow({infer:ml.infer,canInfer:ml.canInfer,pcm,start:0,options:opts,
        session,profiles,current:()=>true,report:(_s,e)=>{throw e;}});
      updateSession(session);profiles.clear();
      let expectedOverlap=0, predictedOverlap=0, intersect=0,quietCorrect=0, expectedSpeech=0, predictedSpeech=0,voiceIntersect=0;
      for(let pos=0;pos<pcm.length;pos+=320) {
        const truth=isolated.filter(track=>{
          let energy=0;for(let i=pos;i<pos+320;i++)energy+=track[i]**2;
          return energy/320 > 10**(-47/10);
        }).length;
        const stamp=(pos+160)/16000, region=session.regions.find(r=>r.start<=stamp && r.end>stamp);
        const prediction=region?.activeCount || 0;
        if(truth>1)expectedOverlap++;if(prediction>1)predictedOverlap++;if(truth>1 && prediction>1)intersect++;
        if(truth)expectedSpeech++;if(prediction)predictedSpeech++;if(truth && prediction)voiceIntersect++;
        if(!truth&&!prediction)quietCorrect++;
      }
      const sec=frames=>+(frames*.02).toFixed(2);
      return {label,knownReaders:new Set(events.map(e=>e[0])).size,estimated:session.stats.speakerCount,
        assigned:session.stats.speakers.length,modelMaximum:session.stats.maxConcurrent,
        referenceOverlap:sec(expectedOverlap),modelOverlap:sec(predictedOverlap),matchingOverlap:sec(intersect),
        referenceSpeech:sec(expectedSpeech),modelSpeech:sec(predictedSpeech),matchingSpeech:sec(voiceIntersect),
        uncertainSeconds:+session.stats.uncertain.toFixed(2),latencyMs:Math.round(performance.now()-startAt)};
    }
    const outcomes=[];
    for(const args of [
      ['Silence',[]],['One reader',[[0,.6]]],['Alternating',[[0,.3],[1,4.3]]],
      ['One reader twice',[[0,.2],[0,4.5]]],['Partial overlap',[[0,.6],[1,2.2]]],
      ['Full overlap',[[0,.6],[1,.6]]],['Three readers simultaneously',[[0,.6],[1,.6],[2,.6]]],
      ['Partial overlap + noise',[[0,.6],[1,2.2]],.035],['Fast and slow turns',[[0,.4,1.25],[1,4.2,.8]]],
      ['Noise alone',[],.035]
    ])outcomes.push(await scenario(...args));
    return outcomes;
  },files);
  console.log(JSON.stringify(scenarios,null,2));
  await mkdir('.qa',{recursive:true});await writeFile('.qa/audio-scenarios.json',JSON.stringify(scenarios,null,2));
  const sample=await page.evaluate(async()=>{
    const studio=new AudioStudio(ml),opts=window.opts;
    window.testStudio=studio;
    const localErrors=[];
    let changes=0,partials=0;
    studio.addEventListener('error',e=>localErrors.push(e.detail));
    studio.addEventListener('signal',()=>changes++);
    studio.addEventListener('change',()=>{if(studio.session.transcripts.some(t=>t.status==='partial'))partials++;});
    await studio.startSample(opts);
    const sleep=ms=>new Promise(r=>setTimeout(r,ms));
    await sleep(550);await studio.pause();const pausedDuration=studio.session.duration;
    await sleep(300);const stayedPaused=studio.session.duration===pausedDuration;await studio.resume();
    for(let i=0;i<1800 && (studio.session.status!=='stopped'||studio.session.finalizing);i++)await sleep(100);
    const live=studio.session;
    if(live.status!=='stopped'||live.finalizing)throw Error('Import did not finish.');
    const liveStats={...live.stats},liveRows=live.transcripts.map(t=>({...t}));
    await studio.reanalyze();
    const reviewStats={...live.stats},reviewRows=live.transcripts.map(t=>({...t}));
    const exports=Object.fromEntries(['TXT','CSV','JSON','SRT','VTT','SUMMARY'].map(fmt=>[fmt,exportSession(live,fmt).text.length]));
    if(!reviewRows.length || !changes)throw Error('Expected actual signal and transcription.');
    const row=live.transcripts[0], edit='Local manual correction';
    studio.editTranscript(row.id,edit);studio.assignTranscript(row.id,19);
    const before=JSON.stringify(live.transcripts);
    const pending=studio.reanalyze();studio.cancelReview();await pending;
    const cancelPreserved=before===JSON.stringify(live.transcripts);
    const sized=studio.rawWav()?.size;
    studio.clear();
    return {stayedPaused,changes,partials,liveStats,liveRows,reviewStats,reviewRows,exports,localErrors,cancelPreserved,
      rawWavBytes:sized,cleared:studio.session.duration===0 && studio.rawWav()===null && !studio.profiles.profiles.size};
  });
  await writeFile('.qa/audio-sample.json',JSON.stringify(sample,null,2));
  // Empty granted set explicitly denies unlisted permissions at this origin.
  await context.grantPermissions([],{origin});
  const denied=await page.evaluate(async()=>{
    try{await testStudio.startMicrophone(opts);return 'Unexpected microphone access';}
    catch(e){return e.name+': '+e.message;}
  });
  await context.grantPermissions(['microphone'],{origin});
  const mic=await page.evaluate(async()=>{
    const s=new AudioStudio(),sleep=ms=>new Promise(r=>setTimeout(r,ms));
    await s.startMicrophone(opts);
    await sleep(850);const first=s.stream.getAudioTracks()[0],rate=s.session.input.sampleRate;
    await s.pause();const ended=first.readyState==='ended';
    await s.resume();await sleep(550);const last=s.stream.getAudioTracks()[0];await s.stop();
    const mic={ended,lastEnded:last.readyState==='ended',rate,seconds:s.session.duration,noRetention:s.rawWav()===null,regions:s.session.regions.length};
    s.dispose();return mic;
  });
  const out={hardware,scenarios,sample,denied,mic,errors,network:{requests:requests.length,
    external:requests.filter(r=>!r.url.startsWith(origin)).map(r=>r.url),
    nonGET:requests.filter(r=>r.method!=='GET'),allGetRequestsWithoutQuery:requests.every(r=>r.method==='GET'&&!r.url.includes('transcript='))}};
  await mkdir('.qa',{recursive:true});await writeFile('.qa/audio-browser.json',JSON.stringify(out,null,2));
  console.log(JSON.stringify({sampleRows:sample.reviewRows.length,speakerCount:sample.reviewStats.speakerCount,denied,mic,errors,network:out.network}));
  if(!sample.stayedPaused || !sample.cancelPreserved || !sample.cleared || !mic.ended || !mic.lastEnded || !mic.noRetention || !denied.startsWith('NotAllowedError') || errors.length || out.network.nonGET.length)process.exitCode=1;
  }
}finally{await browser.close();await server.close();}
