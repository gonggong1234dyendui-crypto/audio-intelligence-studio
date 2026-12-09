import {AI_RATE, Resampler, concatPCM} from './dsp.js';
import {decodeWave} from './wav.js';
import {SessionSpeakers, classifyWindow, signalRegions, utterances} from './diarization.js';
import {emptySession, region, appendRegion, replaceRange, statistics, updateSession,
  putTranscript, newSpeakerId, changeSpeaker, preserveReviewedText} from './session.js';
export {exportSession,speakerLabel} from './session.js';

function mixChannels(buffer,start,end) {
  if (buffer.numberOfChannels === 1) return buffer.getChannelData(0).slice(start,end);
  const mixed = new Float32Array(end-start);
  for (let i=0;i<buffer.numberOfChannels;i++) {
    const channel = buffer.getChannelData(i);
    for (let j=0;j<mixed.length;j++) mixed[j] += channel[start+j]/buffer.numberOfChannels;
  }
  return mixed;
}
function wavSourceRate(bytes) {
  const view = new DataView(bytes);
  if (view.byteLength<44 || view.getUint32(0)!==0x52494646 || view.getUint32(8)!==0x57415645) return null;
  for (let i=12;i+24<=view.byteLength;) {
    const size = view.getUint32(i+4,true);
    if (view.getUint32(i)===0x666d7420) {
      const rate=view.getUint32(i+12,true);
      return rate>=8000 && rate<=192000 ? rate : null;
    }
    i+=8+size+(size%2);
  }
  return null;
}
function wav(pcm) {
  const blob = new ArrayBuffer(44+pcm.length*2), view = new DataView(blob);
  const tag=(pos,text)=>{for(let i=0;i<text.length;i++)view.setUint8(pos+i,text.charCodeAt(i));};
  tag(0,'RIFF');view.setUint32(4,blob.byteLength-8,true);tag(8,'WAVE');tag(12,'fmt ');
  view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,AI_RATE,true);view.setUint32(28,AI_RATE*2,true);
  view.setUint16(32,2,true);view.setUint16(34,16,true);tag(36,'data');view.setUint32(40,pcm.length*2,true);
  for(let i=0;i<pcm.length;i++)view.setInt16(44+2*i,Math.round(Math.max(-1,Math.min(1,pcm[i]))*32767),true);
  return new Blob([blob],{type:'audio/wav'});
}
function toSpeaker(value) {
  if (value === null || value === '' || value === undefined) return null;
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Enter a positive speaker ID.');
  return id;
}
const tick = () => new Promise(resolve=>setTimeout(resolve,0));
export class AudioStudio extends EventTarget {
  constructor({infer,canInfer=()=>false}={}) {
    super();
    this.infer = infer; this.canInfer = canInfer;
    this.session = emptySession();
    this.token = 0; this.captureToken = 0; this.reviewToken = 0;
    this.profiles = new SessionSpeakers(); this.queue = []; this.pending=[]; this.stored=[];
    this.pumpPromise = null;
    this.onHidden=()=>{
      if (document.hidden && this.session.source==='microphone' && ['starting','running'].includes(this.session.status))
        this.interrupt('Microphone paused because the page was hidden. Resume to reconnect.');
    };
    this.onPageHide=()=>{
      if(this.session.source==='microphone')this.pause();
    };
    document.addEventListener('visibilitychange',this.onHidden);
    globalThis.addEventListener('pagehide',this.onPageHide);
  }
  emit(type='change',detail=this.session) { this.dispatchEvent(new CustomEvent(type,{detail})); }
  notice(message,error=false) {
    if (!this.session.notices.includes(message)) this.session.notices.push(message);
    if (this.session.notices.length>40) this.session.notices.shift();
    if (error) this.emit('error',message);
    this.emit();
  }
  report(stage,error) {
    if (error?.name === 'AbortError') return;
    this.notice(stage+' failed. '+(error?.message || String(error)),true);
  }
  dispose() {
    this.clear();
    document.removeEventListener('visibilitychange',this.onHidden);
    globalThis.removeEventListener('pagehide',this.onPageHide);
  }
  resetCapture() {
    this.captureToken++;
    clearInterval(this.timer);
    if (this.capture) { this.capture.port.onmessage=null; this.capture.disconnect(); }
    this.capture=null;
    this.sourceNode?.disconnect(); this.sourceNode=null;
    for (const track of this.stream?.getTracks() || []) { track.onended=null;track.onmute=null;track.stop(); }
    this.stream=null;
    const context=this.context; this.context=null;
    if (context) {context.onstatechange=null; context.close().catch(()=>{});}
  }
  clear() {
    this.token++; this.reviewToken++;
    this.resetCapture(); this.signalWorker?.terminate(); this.signalWorker=null;
    this.queue=[];this.pending=[];this.pendingSize=0;this.pumpPromise=null;
    this.stored=[];this.storedSamples=0;this.decoded=null;this.filePosition=0;
    this.profiles.clear();this.session=emptySession();this.finalization=null;this.emit();
  }
  init(source,options={}) {
    if (options.consent!==true) throw new Error('Confirm that all participants consent before starting analysis.');
    if (['running','starting','paused'].includes(this.session.status)) throw new Error('Stop the current session first.');
    this.clear();
    this.options={mode:'efficiency',backend:'auto',language:'en',retain:false,...options};
    this.frameSamples=0; this.consumed=0;this.filePosition=0;this.queuedSamples=0;
    this.session.source=source;this.session.status='starting';this.emit();
    return this.token;
  }
  async listDevices() {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    return (await navigator.mediaDevices.enumerateDevices()).filter(item=>item.kind==='audioinput');
  }
  async startMicrophone(options) {
    const token=this.init('microphone',options);
    try { await this.connectMicrophone(); }
    catch(error) { if (token===this.token) {this.resetCapture();this.session.status='stopped';this.report('Microphone',error);} throw error; }
  }
  async connectMicrophone() {
    if (document.hidden) throw new Error('Return to this tab to enable the microphone.');
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('Microphone access requires a secure page and a supported browser.');
    const captureToken=++this.captureToken;
    this.session.status='starting';this.emit();
    const Audio=globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) throw new Error('Web Audio is unavailable. Open a browser that supports local audio analysis.');
    const ctx=new Audio();this.context=ctx;
    const resumed=ctx.resume();
    resumed.catch(()=>{});
    const audio={echoCancellation:false,noiseSuppression:false,autoGainControl:false};
    if(this.options.deviceId) audio.deviceId={exact:this.options.deviceId};
    const stream=await navigator.mediaDevices.getUserMedia({audio,video:false});
    if(captureToken!==this.captureToken || document.hidden) { for(const track of stream.getTracks())track.stop();return; }
    this.stream=stream;
    if(!ctx.audioWorklet) throw new Error('AudioWorklet is unavailable. Import a local file to continue.');
    await Promise.all([resumed,ctx.audioWorklet.addModule(new URL('./capture.worklet.js?no-inline',import.meta.url).href)]);
    if(captureToken!==this.captureToken) return;
    const track=stream.getAudioTracks()[0], settings=track.getSettings();
    this.session.input={label:track.label || 'Microphone',sampleRate:ctx.sampleRate,channels:settings.channelCount ?? null,sourceSampleRate:settings.sampleRate ?? null};
    this.setupSignal(ctx.sampleRate);
    const capture=new AudioWorkletNode(ctx,'local-pcm-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
    this.capture=capture; this.sourceNode=ctx.createMediaStreamSource(stream);
    this.sourceNode.connect(capture);capture.connect(ctx.destination); // Worklet output is always silence.
    capture.port.onmessage=({data})=>{if(captureToken===this.captureToken)this.feed(data);};
    capture.onprocessorerror=()=>this.interrupt('Microphone processing was interrupted. Resume to reconnect.');
    track.onended=()=>this.interrupt('Microphone disconnected. Select an input and resume.');
    track.onmute=()=>this.interrupt('Microphone input was interrupted. Resume to reconnect.');
    ctx.onstatechange=()=>{if(ctx.state!=='running' && this.session.status==='running') this.interrupt('The browser suspended audio. Resume to reconnect.');};
    this.session.status='running';this.emit();this.runQueue();
  }
  interrupt(message) {
    this.pause();this.notice(message);
  }
  async setDevice(id) {
    if(!this.options || this.session.source!=='microphone') return;
    this.options.deviceId=id;
    if(this.session.status==='running') {await this.pause();await this.resume();}
  }
  async startFile(file,options) { return this.openFile('file',file,options); }
  async startSample(options) { return this.openFile('sample',null,options); }
  async openFile(kind,file,options) {
    const token=this.init(kind,options);
    try {
      if (!file) {
        if(kind!=='sample') throw new Error('Select an audio file.');
        const response=await fetch(new URL('samples/two-readers.wav',document.baseURI));
        if(!response.ok) throw new Error('The sample could not be opened.');
        file=await response.blob();
      }
      const limit=this.options.mode==='maximum'?256:96;
      if(file.size>limit*1024*1024) throw new Error('This file exceeds the '+limit+' MiB input limit. Import a shorter excerpt.');
      const bytes=await file.arrayBuffer();
      const sourceRate=wavSourceRate(bytes), rate=sourceRate || 44100;
      const Offline=globalThis.OfflineAudioContext || globalThis.webkitOfflineAudioContext;
      let buffer;
      if (Offline) {
        try{buffer=await new Offline(1,1,rate).decodeAudioData(bytes.slice(0));}
        catch{buffer=decodeWave(bytes,limit*4*1024*1024);}
      } else buffer=decodeWave(bytes,limit*4*1024*1024);
      if(!buffer) throw new Error('This browser could not decode the file. Import an uncompressed PCM WAV recording.');
      if(token!==this.token || this.session.status!=='starting') return;
      if(buffer.length*buffer.numberOfChannels*4>limit*4*1024*1024)
        throw new Error('The decoded recording exceeds this mode’s memory limit. Import a shorter excerpt.');
      this.decoded=buffer;
      this.session.input={label:kind==='sample'?'Two readers':file.name || 'Imported audio',
        sampleRate:buffer.sampleRate,sourceSampleRate:sourceRate,channels:buffer.numberOfChannels};
      this.session.fileDuration=buffer.duration;this.session.canReview=true;
      this.setupSignal(buffer.sampleRate);this.session.status='running';
      this.playFile();this.emit();
    } catch(error) {
      if(token===this.token) {this.session.status='stopped';this.report('File import',error);}
      throw error;
    }
  }
  setupSignal(rate) {
    this.signalWorker?.terminate();
    const worker=new Worker(new URL('./signal.worker.js',import.meta.url),{type:'module',name:'Audio signal analysis'});
    this.signalWorker=worker;this.frameSamples=rate;
    worker.onmessage=({data})=>{
      if(this.signalWorker!==worker)return;
      if(data.drained) {this.onDrain?.();return;}
      this.received(data.pcm,data.signal);
    };
    worker.onerror=()=>{this.onDrain?.();this.interrupt('Signal processing failed. Resume or import the file again.');};
    worker.postMessage({rate});
  }
  feed(audio) {
    this.frameSamples+=audio.length;
    const draw=this.frameSamples >= this.session.input.sampleRate/12;
    if(draw) this.frameSamples=0;
    this.signalWorker.postMessage({audio,draw},[audio.buffer]);
  }
  playFile() {
    const step=Math.round(this.decoded.sampleRate/10);
    clearInterval(this.timer);
    this.timer=setInterval(()=>{
      if(this.session.status!=='running') return;
      const end=Math.min(this.decoded.length,this.filePosition+step);
      if(end>this.filePosition) this.feed(mixChannels(this.decoded,this.filePosition,end));
      this.filePosition=end;
      if(end>=this.decoded.length) this.stop().catch(error=>this.report('Session',error));
    },100);
  }
  received(pcm,signal) {
    const start=this.consumed/AI_RATE;
    this.consumed+=pcm.length;this.session.duration=this.consumed/AI_RATE;
    for(const item of signalRegions(pcm,start))appendRegion(this.session.regions,item);
    if(this.session.source==='microphone' && this.options.retain) {
      const cap=(this.options.mode==='maximum'?256:64)*1024*1024/4;
      if(this.storedSamples+pcm.length>cap) {
        this.stored=[];this.storedSamples=0;this.options.retain=false;
        this.notice('The recording exceeded the RAM retention limit. Recording data was released. Live analysis continues.');
      } else {this.stored.push(pcm);this.storedSamples+=pcm.length;}
      this.session.canReview=this.storedSamples>0;
    }
    if(this.canInfer('asr',this.options)||this.canInfer('segment',this.options)) {
      if(!this.pendingSize) this.pendingStart=start;
      this.pending.push(pcm);this.pendingSize+=pcm.length;
      const width=(this.options.mode==='maximum'?10:6)*AI_RATE;
      if(this.pendingSize>=width) this.schedule(width);
    }
    if(signal) {
      this.session.signal=signal;this.session.stats=statistics(this.session.regions,this.session.status,this.session.correctedCount);
      this.session.performance.buffer=this.pendingSize/AI_RATE;
      this.emit('signal',signal);this.emit();
    }
  }
  schedule(length=this.pendingSize) {
    if(!length) return;
    const all=concatPCM(this.pending),pcm=all.slice(0,length);
    const start=this.pendingStart;
    this.pending=all.length>length?[all.slice(length)]:[];this.pendingSize=all.length-length;
    this.pendingStart+=length/AI_RATE;
    const limit=this.options.mode==='maximum'?12:4;
    if(this.queue.length>=limit){
      this.queue.shift(); // Release the oldest unstarted interval; continue with recent audio.
      this.session.performance.skipped++;this.notice('Inference is behind. A window was left unclassified. Retained or imported audio can be reviewed after stopping.');
    }
    this.queue.push({pcm,start});
    this.session.performance.queue=this.queue.length+(this.pumpPromise?1:0);
    this.runQueue();
  }
  runQueue() {
    if(this.pumpPromise || !this.queue.length || this.session.status==='paused')return this.pumpPromise;
    const token=this.token;
    const pump=async()=>{
      while(token===this.token && this.queue.length && this.session.status!=='paused') {
        const {pcm,start}=this.queue.shift();
        const before=performance.now(), s=this.session;
        s.performance.queue=this.queue.length+1;
        s.performance.delay=Math.max(0,s.duration-start-pcm.length/AI_RATE);
        try { await this.analyze(pcm,start,s,this.profiles,this.options,()=>token===this.token,false); }
        catch(error) {if(token===this.token)this.report('Analysis',error);}
        if(token!==this.token)return;
        s.performance.latency=performance.now()-before;
        s.performance.rtf=s.performance.latency/(pcm.length/16);
        s.performance.queue=this.queue.length;
        updateSession(s);this.emit();
      }
    };
    this.pumpPromise=pump().finally(()=>{if(token===this.token)this.pumpPromise=null;});
    return this.pumpPromise;
  }
  async analyze(pcm,start,target,profiles,options,current,review,segmentation=null) {
    let groups=signalRegions(pcm,start);
    const end=start+pcm.length/AI_RATE;
    if(this.canInfer('segment',options)) {
      try {
        groups=await classifyWindow({infer:this.infer,canInfer:this.canInfer,pcm,start,options,session:target,profiles,current,segmentation,
          report:(stage,error)=>{if(current())this.report(stage,error);}});
      } catch(error) {if(review)throw error;if(current())this.report('Speech segmentation',error);}
    }else if(review && target.regions.length){
      const retained=target.regions.filter(r=>r.end>start && r.start<end)
        .map(r=>({...r,start:Math.max(start,r.start),end:Math.min(end,r.end)}));
      if(retained.length)groups=retained;
    }
    if(!current())return;
    target.regions=replaceRange(target.regions,start,end,groups);
    updateSession(target);if(!review)this.emit();
    if(!this.canInfer('asr',options))return;
    const separate=review && options.separateOverlap===true && options.mode==='maximum' &&
      this.canInfer('segment',options) && this.canInfer('separate',options);
    let phrases=utterances(groups,start,end);
    // Under contention, Whisper's fixed input encoder benefits from fewer short runs.
    // Attribution is still derived from the complete set of segments in the joined range.
    if(!review && this.queue.length>=2 && phrases.length>1)
      phrases=[{start:phrases[0].start,end:phrases.at(-1).end}];
    for(const phrase of phrases) {
      if(!current())return;
      try {
        const overlap=groups.filter(r=>r.kind==='overlap').reduce((n,r)=>n+Math.max(0,Math.min(phrase.end,r.end)-Math.max(phrase.start,r.start)),0);
        // Include the neighbouring words in an overlapping utterance for ASR context.
        // Source letters have meaning only within a single separation window.
        if(separate && overlap>=0.4 && phrase.end-phrase.start>=1) {
          const count=Math.ceil((phrase.end-phrase.start)/8);
          for(let i=0;i<count && current();i++) {
            const left=phrase.start+(phrase.end-phrase.start)*i/count;
            const right=phrase.start+(phrase.end-phrase.start)*(i+1)/count;
            const mixed=pcm.subarray(Math.round((left-start)*AI_RATE),Math.round((right-start)*AI_RATE));
            const result=await this.infer('separate',mixed,options);
            if(!current())return;
            try {
              for(let track=0;track<result.sources.length && current();track++) {
                const isolated=result.sources[track];
                // Validate that the estimated source actually contains speech before transcribing it.
                const speech=await this.infer('segment',isolated,options);
                const duration=speech.frames.reduce((n,r)=>n+(r.speakers?.length?r.end-r.start:0),0);
                if(duration>=0.24 && current())await this.transcribe(isolated,left,right,target,options,current,true,track?'B':'A');
              }
            } finally {for(const audio of result.sources)audio.fill(0);}
          }
        } else {
          const audio=pcm.subarray(Math.round((phrase.start-start)*AI_RATE),Math.round((phrase.end-start)*AI_RATE));
          await this.transcribe(audio,phrase.start,phrase.end,target,options,current,review);
        }
      }catch(error){
        if(!current())return;
        if(review)throw error;
        const row=target.transcripts.find(item=>item.start===phrase.start && item.end===phrase.end);
        if(row?.status==='partial')row.status='incomplete';
        this.report('Transcription',error);
      }
    }
  }
  async transcribe(audio,start,end,target,options,current,review,sourceTrack=null) {
    const onPartial=text=>{
      if(current() && text && !review){putTranscript(target,start,end,text,null,'partial');this.emit();}
    };
    const result=await this.infer('asr',audio,{...options,onPartial});
    if(!current())return;
    const row=putTranscript(target,start,end,result.text,result.language,'final',result.confidence ?? null,sourceTrack);
    row.languageSource=result.languageSource || null;
    if(!row.text)target.transcripts=target.transcripts.filter(item=>item!==row);
    if(!review)this.emit();
  }
  async pause() {
    if(!['running','starting'].includes(this.session.status))return;
    this.session.status='paused';this.resetCapture();
    this.session.stats.activeCount=null;this.emit();
  }
  async resume() {
    if(this.session.status!=='paused')return;
    if(this.session.source==='microphone') {
      try {await this.connectMicrophone();}
      catch(error){this.resetCapture();this.session.status='paused';this.report('Microphone',error);throw error;}
    } else if(this.decoded) {
      this.session.status='running';this.playFile();this.runQueue();this.emit();
    }
  }
  async stop() {
    if(this.finalization)return this.finalization;
    if(!['running','paused','starting'].includes(this.session.status))return;
    const token=this.token;
    this.resetCapture();this.session.status='stopped';this.session.finalizing=true;
    this.session.stats.activeCount=null;
    this.emit();
    const final=async()=>{
      if(this.signalWorker) {
        const worker=this.signalWorker;
        await new Promise(resolve=>{
          const timeout=setTimeout(resolve,750);
          this.onDrain=()=>{clearTimeout(timeout);resolve();};
          worker.postMessage({drain:true});
        });
        if(token!==this.token)return;
        this.onDrain=null;worker.terminate();this.signalWorker=null;
      }
      this.schedule();
      if(this.pumpPromise)await this.pumpPromise;
      if(token!==this.token)return;
      if(this.queue.length)await this.runQueue();
      if(token!==this.token)return;
      this.profiles.clear();this.pending=[];this.session.performance.buffer=0;
      this.session.finalizing=false;updateSession(this.session);this.emit();
    };
    this.finalization=final();return this.finalization;
  }
  reviewPCM() {
    if(this.decoded) {
      const count=Math.min(this.filePosition,this.decoded.length);
      const resampler=new Resampler(this.decoded.sampleRate);
      const packets=[];
      for(let offset=0;offset<count;offset+=65536)
        packets.push(resampler.process(mixChannels(this.decoded,offset,Math.min(count,offset+65536))));
      return concatPCM(packets);
    }
    return this.storedSamples?concatPCM(this.stored,this.storedSamples):null;
  }
  rawWav() {
    if(!this.session.canReview)return null;
    const pcm=this.reviewPCM();
    return pcm?.length ? wav(pcm) : null;
  }
  async reanalyze(changes={}) {
    if(this.session.status!=='stopped' || this.session.finalizing)throw new Error('Wait for the stopped session to finish processing.');
    if(this.session.reviewProgress!==null)throw new Error('A review is already in progress.');
    const options={...this.options,...changes};
    if(!this.canInfer('asr',options)&&!this.canInfer('segment',options))throw new Error('Install a transcription or segmentation model before reviewing audio.');
    if(!this.session.canReview)throw new Error('Review requires an imported file or explicitly retained recording.');
    const pcm=this.reviewPCM();
    if(!pcm?.length)throw new Error('There is no retained session audio to review.');
    const source=this.session, target={...source,
      regions:this.canInfer('segment',options)?[]:source.regions.map(r=>({...r,speakers:[...r.speakers]})),transcripts:[]};
    const token=++this.reviewToken, current=()=>this.reviewToken===token;
    const profiles=new SessionSpeakers();
    source.reviewProgress=0;this.emit();
    try {
      const width=AI_RATE*10;
      const lookAhead=options.mode==='maximum' && navigator.hardwareConcurrency>=4 &&
        (!navigator.deviceMemory || navigator.deviceMemory>=4) && this.canInfer('segment',options);
      // A single future segmentation job can overlap the current embedding/ASR
      // worker. A resolved envelope also handles rejection during cancellation.
      const predict=offset=>lookAhead && offset<pcm.length ? this.infer('segment',pcm.subarray(offset,offset+width),options)
        .then(result=>({result}),error=>({error})) : null;
      let next=predict(0);
      for(let offset=0;offset<pcm.length;offset+=AI_RATE*10) {
        if(!current())return;
        const chunk=pcm.subarray(offset,offset+width);
        const ready=await next;
        if(!current())return;
        if(ready?.error)throw ready.error;
        next=predict(offset+width);
        await this.analyze(chunk,offset/AI_RATE,target,profiles,options,current,true,ready?.result);
        if(!current())return;
        source.reviewProgress=(offset+chunk.length)/pcm.length;this.emit();await tick();
      }
      if(!current())return;
      // Corrections belong to the reviewer's time intervals and survive reruns.
      for(const item of source.regions.filter(r=>r.method==='Manual'))
        target.regions=replaceRange(target.regions,item.start,item.end,[{...item}],false);
      if(!this.canInfer('asr',options))target.transcripts=source.transcripts;
      else target.transcripts=preserveReviewedText(source.transcripts,target.transcripts);
      source.regions=target.regions;source.transcripts=target.transcripts;updateSession(source);
    }finally{
      profiles.clear();pcm.fill(0);
      if(current()){source.reviewProgress=null;this.emit();}
    }
  }
  cancelReview(){this.reviewToken++;this.session.reviewProgress=null;this.emit();}
  editTranscript(id,text){
    const row=this.session.transcripts.find(item=>item.id===id);
    if(row){row.text=String(text).trim();row.edited=true;this.emit();}
  }
  assignTranscript(id,value){
    const row=this.session.transcripts.find(item=>item.id===id);
    if(row){row.speaker=toSpeaker(value);row.manualSpeaker=true;this.emit();}
  }
  assignRegion(id,value){
    const item=this.session.regions.find(r=>r.id===id);
    if(!item)return;
    const speaker=toSpeaker(value);
    item.speakers=speaker?[speaker]:[];item.activeCount=speaker?1:null;
    item.kind=speaker?'speech':'uncertain';item.method='Manual';
    updateSession(this.session);this.emit();
  }
  mergeSpeakers(from,to){changeSpeaker(this.session,toSpeaker(from),toSpeaker(to));this.emit();}
  splitSpeaker(id){const value=newSpeakerId(this.session,[...this.profiles.profiles.keys()]);this.assignRegion(id,value);return value;}
  correctCount(value){
    const count=value===null||value===''?null:Number(value);
    if(count!==null && (!Number.isSafeInteger(count)||count<0))throw new Error('Enter a nonnegative whole speaker count.');
    this.session.correctedCount=count;updateSession(this.session);this.emit();
  }
}
