import './style.css';
import { AudioStudio, exportSession } from './audio/studio.js';
import { models, manager, infer, canInfer, disposeModels, languages, requiredModels } from './ml/index.js';
import { modelPanel, usable } from './model-view.js';
import { reviewPanel } from './review-view.js';
import { $, bytes, disable, listen, metrics, node, option, save, set, time } from './ui.js';
import * as visuals from './visuals.js';

const preferenceKey = 'audio-intelligence:1:' + new URL('.', location.href).pathname;
const defaults = {mode:'efficiency', backend:'auto', language:'en', autoDownload:false};
const viewLabels = {setup:'Session setup',session:'Workstation',models:'Model manager',review:'Session review',performance:'Performance'};
let config = {...defaults};
try {
  const pref = JSON.parse(localStorage.getItem(preferenceKey) || '{}');
  if (['maximum','efficiency'].includes(pref.mode)) config.mode=pref.mode;
  if (['auto','wasm','webgpu'].includes(pref.backend)) config.backend=pref.backend;
  if (languages.some(l=>l.code===pref.language)) config.language=pref.language;
  config.autoDownload=pref.autoDownload===true;
} catch { /* Private browsing may disable preference storage. */ }

const studio = new AudioStudio({infer,canInfer:(kind,options)=>simd && canInfer(kind,options)});
const active = () => ['starting','running','paused','stopping'].includes(studio.session.status) || studio.session.finalizing || studio.session.reviewProgress!=null;
const errors = [];
let view = 'setup', fps = null, adapter = null, storage = null;
let lastRender = 0, preparing = false, transition = false;
// Minimal SIMD module: v128.const, drop. Validate without allocating model memory.
let simd = false;
try {
  simd = WebAssembly.validate(Uint8Array.from([0,97,115,109,1,0,0,0,1,4,1,96,0,0,3,2,1,0,10,23,1,21,0,253,12,...Array(16).fill(0),26,11]));
} catch {}

function notify(message, isError = false) {
  set('status-message', message);
  const area=$('status-message');
  if (area) {
    area.hidden=!message;
    area.dataset.level=isError?'error':'info';
  }
  if (isError) { errors.push(message); if (errors.length>12) errors.shift(); }
}
function messageOf(err) {
  if (err?.name==='NotAllowedError') return 'Microphone access was denied. Allow microphone access in site settings or import an audio file.';
  if (err?.name==='NotFoundError') return 'No microphone is available. Connect a device or import an audio file.';
  if (err?.name==='NotReadableError') return 'The microphone could not be opened. Check the device and try again.';
  return err?.message || String(err);
}
async function run(action) { try { return await action(); } catch(err) { notify(messageOf(err),true); } }
function settings() {
  return {mode:document.querySelector('[name="mode"]:checked')?.value||config.mode,
    backend:$('backend').value,language:$('language').value,autoDownload:$('auto-download').checked};
}
function readForm() {
  const field = document.querySelector('[name="mode"][value="'+config.mode+'"]');
  if (field) field.checked=true;
  $('backend').value=config.backend;
  $('language').replaceChildren(...languages.map(l=>option(l.code,l.name)));
  $('language').value=config.language;
  $('auto-download').checked=config.autoDownload;
}
readForm();
const panel = modelPanel({settings,run,busy:active,notify,unload:disposeModels});
const review = reviewPanel(studio,run,notify,()=>show('review'));
const cap = (v,units,precision=1) => Number.isFinite(v) ? v.toFixed(precision)+' '+units : 'Unavailable';
function refreshProfile() {
  panel.paint();
  const selected = requiredModels(settings().mode);
  const ready=selected.filter(usable).length;
  set('storage-info',storage?.quota ? bytes(storage.quota-storage.usage)+' available in browser storage' : 'Available browser storage is unknown.');
  set('models-ready',ready+' / '+selected.length+' ready');
  set('managed-storage',storage ? 'This origin uses '+bytes(storage.usage)+' of an estimated '+bytes(storage.quota)+' browser quota.' : 'Browser storage usage is unavailable.');
}
async function compatibility() {
  try { adapter = navigator.gpu ? !!(await navigator.gpu.requestAdapter()) : false; } catch { adapter=false; }
  await refreshStorage();
  metrics('device-checks',[
    ['Secure context',isSecureContext?'Available':'Unavailable'],
    ['WebGPU',adapter?'Adapter available':'Unavailable'],
    ['WASM SIMD',simd?'Available':'Unavailable · signal tools only'],
    ['WASM threads',crossOriginIsolated && typeof SharedArrayBuffer==='function'?'Available':'Single thread'],
    ['Microphone',navigator.mediaDevices?.getUserMedia?'Permission required':'Unavailable']
  ]);
}
async function refreshStorage() {
  try { storage=await navigator.storage?.estimate?.(); } catch { storage=null; }
  refreshProfile();
}
function show(name) {
  if (!$(name+'-view')) return;
  view=name;
  set('view-title',viewLabels[name]);
  for (const item of document.querySelectorAll('[data-view]')) item.hidden=item.id!==name+'-view';
  document.querySelectorAll('[data-open]').forEach(link=>{
    const selected = link.dataset.open===name || (name==='setup' && link.dataset.open==='session' && link.classList.contains('nav-link'));
    link.classList.toggle('active',selected && link.classList.contains('nav-link'));
    if(selected) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  });
  if(name==='models') {panel.paint(); void refreshStorage();}
  if(name==='review') review.render(true);
  if(name==='session') drawSignal();
  render(true);
  window.scrollTo(0,0);
}
document.addEventListener('click',e=>{
  const target=e.target.closest('[data-open]');
  if (!target) return;
  e.preventDefault(); show(target.dataset.open);
});
async function applySettings() {
  const next=settings();
  if(active() && (next.mode!==config.mode||next.backend!==config.backend||next.language!==config.language)) {
    throw new Error('Stop analysis before changing the model profile, backend or recognition language.');
  }
  if(config.mode!==next.mode || config.backend!==next.backend) await disposeModels();
  config=next;
  try {localStorage.setItem(preferenceKey,JSON.stringify(config));} catch {}
  if(!simd) {
    notify('This model runtime requires WebAssembly SIMD. Waveform, spectrum and level analysis are available.');
    return;
  }
  if(config.autoDownload && !preparing) {
    preparing=true;
    void panel.installSelected().finally(()=>{preparing=false;void refreshStorage();});
  }
}
listen('setup-form','submit',e=>{ e.preventDefault();run(async()=>{await applySettings();show('session');}); });
document.querySelectorAll('[name="mode"]').forEach(el=>el.addEventListener('change',refreshProfile));
listen('backend','change',refreshProfile);
const options = () => ({...config,deviceId:$('source-device')?.value||'',consent:!!$('consent')?.checked,retain:!!$('retain-audio')?.checked});
async function devices() {
  const el=$('source-device');
  if (!el) return;
  try {
    const found=await studio.listDevices();
    const previous=el.value;
    el.replaceChildren(option('','System default'),...found.filter(d=>d.deviceId && d.deviceId!=='default').map((d,i)=>option(d.deviceId,d.label||'Microphone '+(i+1))));
    if (Array.from(el.options).some(o=>o.value===previous)) el.value=previous;
  } catch { /* The default selector remains available without enumeration. */ }
}
navigator.mediaDevices?.addEventListener?.('devicechange',devices);
async function start(kind,file) {
  if (transition || active()) throw new Error('Finish the current session before starting a new input.');
  if(kind!=='sample' && !options().consent) throw new Error('Confirm participant consent in Input before starting analysis.');
  if(studio.session.duration && !confirm('Replace the current session? Export any results you want to keep first.')) return;
  transition=true;
  try {
    if(view==='setup') await applySettings();
    show('session');
    notify('');
    const opts=options();
    if(kind==='sample') await studio.startSample({...opts,consent:true});
    else if(kind==='file') await studio.startFile(file,opts);
    else { await studio.startMicrophone(opts); void devices(); }
    if(!requiredModels(config.mode).every(usable)) notify('Signal analysis is available. Install the selected models in Model manager for speech and speaker results.');
  } finally {transition=false;render(true);}
}
listen('demo-button','click',()=>run(()=>start('sample')));
listen('session-demo','click',()=>run(()=>start('sample')));
listen('start-mic','click',()=>run(()=>start('mic')));
listen('import-file','change',e=>{const file=e.target.files[0]; e.target.value=''; if(file)run(()=>start('file',file));});
listen('source-device','change',e=>run(async()=>{ if(studio.session.source==='microphone' && active()) await studio.setDevice(e.target.value); }));
for(const action of ['pause','resume','stop']) listen(action,'click',()=>run(()=>studio[action]()));
listen('post-analyze','click',()=>run(async()=>{
  if (!requiredModels(config.mode).some(usable)) throw new Error('Install a model in Model manager before running a post-session review.');
  const split=$('separate-overlap');
  await studio.reanalyze({...config,separateOverlap:!!split && !split.disabled && split.checked}); render(true);
}));
listen('cancel-review','click',()=>run(()=>studio.cancelReview()));
listen('copy-transcript','click',()=>run(async()=>{
  const {text}=exportSession(studio.session,'TXT');
  if(!text) throw new Error('There is no transcript to copy.');
  await navigator.clipboard.writeText(text); notify('Transcript copied.');
}));
listen('export-button','click',()=>run(()=>{
  const result=exportSession(studio.session,$('export-format').value);
  save(new Blob([result.text],{type:result.type}),'audio-intelligence-session.'+result.extension);
}));
listen('export-audio','click',()=>run(async()=>{
  const wav=await studio.rawWav(); if(!wav) throw new Error('Raw audio is available for retained or imported sessions only.');
  save(wav,'audio-intelligence-session.wav');
}));
listen('clear-session','click',()=>run(async()=>{
  if (!confirm('Clear this session and its retained audio from memory?')) return;
  await studio.clear();review.reset();notify('Session cleared.');render(true);
}));
listen('clear-cache','click',()=>run(async()=>{
  if(active()) throw new Error('Stop the current session before clearing models.');
  if(!confirm('Delete the downloaded models from this browser?')) return;
  await disposeModels();await manager.clear();await refreshStorage();notify('Model cache cleared.');
}));
listen('reset-app','click',()=>run(async()=>{
  if(!confirm('Reset Audio Intelligence? This clears the session, downloaded models and saved settings for this workstation.')) return;
  await studio.clear();await disposeModels(); await manager.clear();
  localStorage.removeItem(preferenceKey);
  const root = new URL('.',location.href);
  if ('caches' in window) for(const key of await caches.keys()) {
    if(key.startsWith('audio-intelligence-shell-'+root.pathname+':')) await caches.delete(key);
  }
  if ('serviceWorker' in navigator) {
    const reg=await navigator.serviceWorker.getRegistration(root.href);
    if(reg?.scope===root.href) await reg.unregister();
  }
  location.reload();
}));
function performancePanel() {
  const s=studio.session, p=s.performance;
  const loaded=models.filter(m=>manager.state(m.id)?.loaded);
  const records=loaded.map(m=>[m,manager.state(m.id)]);
  metrics('performance-stats',[
    ['Active inference backend',[...new Set(records.map(([,r])=>r.backend?.toUpperCase()).filter(Boolean))].join(' + ') || 'Idle'],
    ['WebGPU adapter',adapter===null?'Checking':adapter?'Available':'Unavailable'],
    ['WASM SIMD',simd?'Available':'Unavailable'],
    ['Loaded models',loaded.map(m=>m.name).join(', ')||'None'],
    ['Loaded model files',bytes(loaded.reduce((n,m)=>n+m.bytes,0))],
    ...records.map(([m,r])=>[m.name,[cap(r.loadMs,'ms to load',0),cap(r.latencyMs,'ms last inference',0),Number.isFinite(r.rtf)?'RTF '+r.rtf.toFixed(2)+' s/s':'RTF unavailable',r.backend==='wasm' && r.threads && (r.threads+' WASM '+(r.threads===1?'thread':'threads')),r.fallback].filter(Boolean).join(' · ')]),
    ['Queued inference jobs',p.queue],['Pending audio',cap(p.buffer,'s')],['Processing delay',cap(p.delay,'s')],['Last inference',cap(p.latency,'ms',0)],['Skipped windows',p.skipped||0],
    ['UI frame rate',cap(fps,'fps',0)],['Estimated available storage',storage ? bytes(storage.quota-storage.usage):'Unavailable'],
    ['JS heap used',bytes(performance.memory?.usedJSHeapSize)],['CPU utilization','Unavailable'],['GPU utilization','Unavailable'],['GPU memory usage','Unavailable'],
    ['Runtime messages',[...new Set([...errors,...s.notices])].slice(-4).join(' · ') || 'None']
  ]);
}
function render(force=false) {
  const s=studio.session,p=s.signal, busy=active();
  set('transport-state',s.finalizing?'Finalizing':s.status[0].toUpperCase()+s.status.slice(1));
  set('session-clock',time(s.duration));
  set('current-input',s.input.label);
  const micActive=s.source==='microphone' && s.status==='running';
  set('mic-status',micActive?'Microphone active':'Microphone off');
  $('mic-status').dataset.active=String(micActive);
  const backend=models.map(m=>manager.state(m.id)?.backend?.toUpperCase()).filter(Boolean);
  set('runtime-badge',[...new Set(backend)].join(' + ')||'Runtime idle');
  disable('start-mic',busy || transition);disable('import-file',busy || transition);
  disable('pause',s.status!=='running');disable('resume',s.status!=='paused');
  disable('stop',!['running','paused','starting'].includes(s.status));
  disable('post-analyze',!s.canReview || busy);
  const separationAllowed=config.mode==='maximum' && usable('separation') && !!s.canReview && !busy;
  disable('separate-overlap',!separationAllowed);
  set('separation-note',config.mode!=='maximum'?'Choose Maximum performance in Session settings to use source separation.':!usable('separation')?'Download the optional Conv-TasNet model in Model manager.':!s.canReview?'Import audio or retain a microphone recording to review overlaps.':'Separate two sources in overlap intervals during review. Source labels apply only to each interval.');
  disable('cancel-review',s.reviewProgress==null);
  disable('export-button',!s.duration || s.finalizing || s.reviewProgress!=null);disable('export-audio',!s.canReview||busy);disable('clear-session',s.status==='idle');
  const now=performance.now();
  if(!force && now-lastRender<180) return;
  lastRender=now;
  if(view==='session') {
    metrics('signal-metrics',[
      ['RMS level',cap(p?.rmsDb,'dBFS')],['Peak level',cap(p?.peakDb,'dBFS')],['Estimated pitch',cap(p?.pitchHz,'Hz',0)],
      ['Estimated noise floor',cap(p?.noiseDb,'dBFS')],['Estimated SNR',cap(p?.snrDb,'dB')],
      ['Clipping',p?(p.clipping?'Detected':'Clear'):'—'],['Silence estimate',p?(p.silence?'Quiet':'Signal present'):'—'],
      ['Voice activity',s.regions.at(-1)?.kind||'Unavailable'],['Est. active speakers',s.stats.activeCount??'Unavailable'],
      ['Last classified interval',Number.isFinite(s.stats.lastActiveCount)?s.stats.lastActiveCount+' active at '+time(s.stats.activeAt):'Unavailable'],
      ['Analysis sample rate',cap(p?.sampleRate||s.input?.sampleRate,'Hz',0)],['Input channels',s.input?.channels??'Unavailable'],
      ['Energy by frequency',p?.frequencyBands?p.frequencyBands.map((v,i)=>['<160 Hz','160–500 Hz','0.5–2 kHz','2–5 kHz','>5 kHz'][i]+' '+Math.round(v*100)+'%').join(' · '):'Unavailable']
    ]);
  }
  if(view==='review'||view==='session') review.render();
  if(view==='session' && !p)drawSignal();
  if(view==='performance') performancePanel();
}
studio.addEventListener('error',event=>notify(messageOf(event.detail?.message??event.detail),true));
studio.addEventListener('change',()=>render());
studio.addEventListener('signal',()=>{ if(view==='session') drawSignal();render(); });
function drawSignal(){ visuals.drawSignal?.($('signal-canvas'),studio.session.signal,$('signal-mode')?.value||'waveform'); }
listen('signal-mode','change',drawSignal);
window.addEventListener('resize',()=>{if(view==='session')drawSignal();});
manager.addEventListener('change',()=>{ if(view==='performance')performancePanel(); refreshProfile(); });
void manager.init().then(refreshProfile);
void compatibility(); void devices();
let frames=0,startFrame=0;
function frame(now) {
  if (!startFrame) startFrame=now;
  frames++;
  if(now-startFrame>=1000) {
    fps=1000*frames/(now-startFrame); frames=0;startFrame=now;
    if(view==='performance')performancePanel();
  }
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange',()=>{startFrame=frames=0;});
requestAnimationFrame(frame);
show('setup');
if(import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register(new URL('sw.js',document.baseURI)).catch(()=>notify('Offline shell caching is unavailable in this browser.'));
