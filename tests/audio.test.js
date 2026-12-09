import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {SignalAnalyzer,Resampler,concatPCM} from '../src/audio/dsp.js';
import {decodeWave} from '../src/audio/wav.js';
import {emptySession,statistics,region,putTranscript,appendRegion,replaceRange,
  changeSpeaker,updateSession,exportSession,preserveReviewedText} from '../src/audio/session.js';
import {signalRegions,utterances} from '../src/audio/diarization.js';

test('measured frequency, pitch, level, digital silence, clipping and noise-floor availability',()=>{
  const sampleRate=48000,n=4096,analyzer=new SignalAnalyzer(sampleRate);
  const zero=analyzer.measure(new Float32Array(n));
  assert.equal(zero.silence,true);assert.equal(zero.pitchHz,null);assert.equal(zero.noiseDb,null);
  const sine=Float32Array.from({length:n},(_,i)=>0.5*Math.sin(2*Math.PI*375*i/sampleRate));
  const signal=analyzer.measure(sine);
  assert.ok(Math.abs(signal.rmsDb+9.03)<0.02);assert.ok(Math.abs(signal.peakDb+6.02)<0.02);
  assert.ok(Math.abs(signal.pitchHz-375)<2);
  assert.equal(signal.spectrum.indexOf(Math.max(...signal.spectrum)),16);
  assert.ok(signal.frequencyBands[1]>0.95);assert.equal(signal.clipping,false);
  assert.equal(analyzer.measure(Float32Array.of(1)).clipping,true);
});
test('44.1 kHz resampling preserves sample counts and phase across arbitrary worklet packets',()=>{
  const sample=Float32Array.from({length:44100},(_,i)=>Math.sin(i*0.019));
  const parts=[],a=new Resampler(44100),b=new Resampler(44100);
  for(let start=0;start<sample.length;start+=137)parts.push(a.process(sample.subarray(start,start+137)));
  const actual=concatPCM(parts),single=b.process(sample);
  assert.equal(actual.length,16000);assert.deepEqual(actual,single);
});
test('portable decoder reads the actual stereo-independent mono reference and checks bounds before allocation',async()=>{
  const file=await readFile(new URL('../public/samples/two-readers.wav',import.meta.url));
  const bytes=file.buffer.slice(file.byteOffset,file.byteOffset+file.byteLength);
  const wave=decodeWave(bytes);
  assert.equal(wave.duration,14);assert.equal(wave.numberOfChannels,1);assert.equal(wave.sampleRate,16000);
  assert.ok(wave.getChannelData(0).some(x=>Math.abs(x)>.1));
  assert.throws(()=>decodeWave(bytes,7),/memory/);assert.throws(()=>decodeWave(bytes.slice(0,100)),/incomplete/);
  const stereo=bytes.slice(0);
  const view=new DataView(stereo);view.setUint16(22,2,true);view.setUint16(32,4,true);
  const w2=decodeWave(stereo);assert.equal(w2.numberOfChannels,2);assert.equal(w2.duration,7);
  assert.equal(w2.getChannelData(1)[10000],wave.getChannelData(0)[20001]);
  view.setUint16(32,123,true);assert.throws(()=>decodeWave(stereo),/boundaries/);
});
test('non-overlapping intervals preserve manual decisions and partial text updates replace one record',()=>{
  const session=emptySession();session.duration=3;session.status='running';
  session.regions=[region(0,1,'speech',[1],1),region(1,2,'speech',[9],1,'Manual'),region(2,3,'quiet',[],0)];
  session.regions=replaceRange(session.regions,0,3,[region(0,3,'overlap',[1,2],2)]);
  assert.deepEqual(session.regions.map(r=>[r.start,r.end,r.method]),[[0,1,'Model'],[1,2,'Manual'],[2,3,'Model']]);
  putTranscript(session,0,1,'Original',null,'partial');
  putTranscript(session,0,1,'Original phrase','en');
  assert.equal(session.transcripts.length,1);assert.equal(session.transcripts[0].overlap,true);
  assert.equal(session.transcripts[0].speaker,null);
  putTranscript(session,1,2,'=Dangerous spreadsheet cell','en');assert.equal(session.transcripts[1].speaker,9);
  updateSession(session);assert.equal(session.stats.maxConcurrent,2);assert.equal(session.stats.speech,3);
  assert.equal(session.stats.overlap,2);assert.equal(session.stats.speakerCount,3);
  changeSpeaker(session,2,1);assert.equal(session.stats.overlap,0);assert.equal(session.stats.speakerCount,2);
  assert.equal(JSON.parse(exportSession(session,'JSON').text).transcripts.length,2);
  assert.match(exportSession(session,'CSV').text,/"'=Dangerous/);
  assert.match(exportSession(session,'WebVTT').text,/^WEBVTT/);assert.match(exportSession(session,'SRT').text,/00:00:01,000/);
  assert.match(exportSession(session,'TXT').text,/Speaker 009/);assert.match(exportSession(session,'SUMMARY').text,/Maximum concurrent speakers/);
  session.status='stopped';updateSession(session);assert.equal(session.stats.activeCount,null);
});
test('non-model analysis classifies only quiet and uncertain intervals and keeps speech chunks disjoint',()=>{
  const signal=new Float32Array(16000*3);
  signal.fill(.15,8000,16000);signal.fill(.15,32000,45000);
  const groups=signalRegions(signal,0),windows=utterances(groups,0,3);
  assert.equal(statistics(groups,'running').speakerCount,null);assert.equal(windows.length,2);
  assert.ok(windows[0].end<=windows[1].start);assert.ok(groups.every(item=>['quiet','uncertain'].includes(item.kind)));
});
test('twelve-hour accelerated timeline holds bounded runs for constant speech and exact duration totals',()=>{
  const segments=[];
  for(let t=0;t<12*3600;t++)appendRegion(segments,region(t,t+1,t%120<60?'speech':'quiet',t%120<60?[1]:[],t%120<60?1:0));
  const stats=statistics(segments,'stopped');
  assert.equal(segments.length,720);assert.equal(stats.speech,21600);assert.equal(stats.silence,21600);
  assert.equal(stats.speakers[0].percentage,50);
});
test('separated hypotheses keep distinct transcript IDs, anonymous source labels and reviewer corrections',()=>{
  const s=emptySession();
  s.regions=[region(0,3,'overlap',[1,2],2)];
  const a=putTranscript(s,0,3,'First source','en','final',null,'A');
  const b=putTranscript(s,0,3,'Second source','en','final',null,'B');
  assert.notEqual(a.id,b.id);assert.equal(a.speaker,null);assert.equal(a.overlap,true);
  assert.match(exportSession(s,'SRT').text,/estimated source B/);
  a.edited=true;a.text='Retained manual edit';
  assert.deepEqual(preserveReviewedText(s.transcripts,[{start:0,end:3,text:'Regenerated'}]).map(row=>row.text),[a.text,b.text]);
});
