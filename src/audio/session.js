const epsilon = 0.0001;
const unique = (numbers) => [...new Set(numbers)].sort((a, b) => a - b);
let sequence = 0;
const nextId = (prefix) => prefix + (++sequence);
export const speakerLabel = id => Number.isInteger(id) ? 'Speaker ' + String(id).padStart(3, '0') : 'Unknown Speaker';

export function emptySession() {
  return {status:'idle', source:null, input:{label:'No input', sampleRate:null, channels:null},
    duration:0, regions:[], transcripts:[], signal:null, correctedCount:null, notices:[],
    performance:{queue:0,delay:null,latency:null,buffer:0,rtf:null,skipped:0},
    canReview:false, reviewProgress:null, stats:statistics([], 'idle')};
}

export function region(start, end, kind, speakers = [], activeCount = null, method = 'Model') {
  return {id:nextId('r'), start, end, kind, speakers:unique(speakers), activeCount, method};
}

function sameRegion(a, b) {
  return a && Math.abs(a.end - b.start) < epsilon && a.kind === b.kind && a.method === b.method &&
    a.activeCount === b.activeCount && a.speakers.join(',') === b.speakers.join(',');
}

export function appendRegion(regions, item) {
  if (item.end - item.start < 1e-6) return;
  const tail = regions.at(-1);
  if (sameRegion(tail, item)) tail.end = item.end;
  else regions.push(item);
}

function cut(item, start, end) {
  return {...item,id:nextId('r'),start,end};
}

export function replaceRange(regions, start, end, incoming, respectManual = true) {
  const adjusted = [];
  const manual = [];
  for (const item of regions) {
    if (item.end <= start || item.start >= end) adjusted.push(item);
    else {
      if (respectManual && item.method === 'Manual') manual.push(item);
      if (item.start < start) adjusted.push(cut(item,item.start,start));
      if (item.end > end) adjusted.push(cut(item,end,item.end));
    }
  }
  adjusted.push(...incoming);
  adjusted.sort((a,b) => a.start-b.start);
  let combined = [];
  for (const item of adjusted) appendRegion(combined,item);
  for (const item of manual) {
    const left = Math.max(start,item.start), right = Math.min(end,item.end);
    combined = replaceRange(combined,left,right,[cut(item,left,right)],false);
  }
  return combined;
}

export function statistics(regions, status, corrected = null) {
  const time = new Map();
  let speech = 0, overlap = 0, silence = 0, uncertain = 0, maximum = 0, activityObserved = false;
  let lastActiveCount = null, activeAt = null;
  for (const item of regions) {
    const length = Math.max(0, item.end-item.start);
    if (item.kind === 'quiet') silence += length;
    else if (item.kind === 'uncertain') uncertain += length;
    else speech += length;
    if (item.kind === 'overlap') overlap += length;
    if (item.activeCount !== null && (item.method === 'Model' || item.method === 'Manual')) {
      maximum = Math.max(maximum,item.activeCount); activityObserved = true;
      lastActiveCount=item.activeCount; activeAt=item.end;
    }
    for (const id of item.speakers) time.set(id,(time.get(id) || 0) + length);
  }
  const duration = regions.at(-1)?.end || 0;
  const speakers = Array.from(time, ([id, durationSpoken]) => ({
    id,duration:durationSpoken,percentage:duration ? durationSpoken / duration * 100 : 0
  })).sort((a,b) => a.id-b.id);
  const estimate = activityObserved ? Math.max(maximum,time.size) : null;
  return {speech,silence,overlap,uncertain,speakers,speakerCount:corrected ?? estimate,
    modelSpeakerCount:estimate,maxConcurrent:activityObserved ? maximum : null,lastActiveCount,activeAt,
    activeCount:status === 'running' ? regions.at(-1)?.activeCount ?? null : null};
}

export function associateTranscript(record, regions) {
  const active = new Set();
  let unknown = false, overlap = false;
  let low=0,high=regions.length;
  while(low<high) {
    const mid=(low+high)>>>1;
    if(regions[mid].end<=record.start)low=mid+1;else high=mid;
  }
  for (let i=low;i<regions.length;i++) {
    const item=regions[i];
    if (item.start >= record.end) break;
    if (item.kind === 'overlap') overlap = true;
    if (item.kind === 'uncertain' || (item.kind === 'speech' && !item.speakers.length)) unknown = true;
    for (const id of item.speakers) active.add(id);
  }
  record.overlap = overlap || !!record.separated;
  if (!record.manualSpeaker) record.speaker = !record.overlap && !unknown && active.size === 1 ? [...active][0] : null;
}

export function updateSession(session) {
  session.stats = statistics(session.regions,session.status,session.correctedCount);
  for (const item of session.transcripts) associateTranscript(item,session.regions);
}

export function putTranscript(session,start,end,text,language,status='final',confidence=null,sourceTrack=null) {
  // One record per scheduled audio interval; partials and retries use the same identity.
  const key = Math.round(start * 16000) + '-' + Math.round(end * 16000) + (sourceTrack ? '/'+sourceTrack : '');
  let row = session.transcripts.find(item => item.id === key);
  if (!row) {
    row = {id:key,start,end,speaker:null,overlap:false,language:null,confidence:null,text:'',status};
    if(sourceTrack) {row.sourceTrack=sourceTrack;row.separated=true;}
    session.transcripts.push(row);
    session.transcripts.sort((a,b) => a.start-b.start);
  }
  if (!row.edited) row.text = text.trim();
  row.status = status; row.language = language || null; row.confidence = confidence;
  associateTranscript(row,session.regions);
  return row;
}

export function newSpeakerId(session, allocated = []) {
  let highest=0;
  for(const value of allocated) highest=Math.max(highest,value);
  for(const item of session.regions) for(const value of item.speakers) highest=Math.max(highest,value);
  for(const item of session.transcripts) highest=Math.max(highest,item.speaker || 0);
  return highest+1;
}

export function preserveReviewedText(previous, regenerated) {
  const corrected=previous.filter(row=>row.edited || row.manualSpeaker);
  // Source A/B ordering belongs to one separation window. Freeze the pair
  // together when a reviewer has edited one of its hypotheses.
  const revisedPairs=new Set(corrected.filter(row=>row.sourceTrack).map(row=>row.start+'-'+row.end));
  const frozen=previous.filter(row=>row.edited || row.manualSpeaker ||
    (row.sourceTrack && revisedPairs.has(row.start+'-'+row.end)));
  const next=regenerated.filter(r=>!frozen.some(p=>r.start<p.end && r.end>p.start));
  next.push(...frozen.map(row=>({...row})));
  return next.sort((a,b)=>a.start-b.start);
}

export function changeSpeaker(session, from, to) {
  if (!Number.isInteger(from) || from < 1 || !Number.isInteger(to) || to < 1 || from === to)
    throw new Error('Select two different speaker IDs to merge.');
  for (const item of session.regions) {
    if (!item.speakers.includes(from)) continue;
    const previous = item.speakers.length;
    item.speakers = unique(item.speakers.map(id => id === from ? to : id));
    item.activeCount = Math.max(1,(item.activeCount ?? previous) - (previous-item.speakers.length));
    item.kind = item.activeCount > 1 ? 'overlap' : 'speech';
    item.method = 'Manual';
  }
  for (const row of session.transcripts) if (row.speaker === from) row.speaker = to;
  updateSession(session);
}

export function sessionData(s) {
  return {version:1,source:s.source,input:{...s.input},duration:s.duration,
    estimatedSpeakerCount:s.stats.speakerCount,manualSpeakerCount:s.correctedCount,
    statistics:s.stats,regions:s.regions,transcripts:s.transcripts,
    units:{time:'seconds',level:'dBFS',speakerPercentage:'percent of session duration'},
    analysisNotes:s.notices};
}

function stamp(time, srt=false) {
  const value = Math.max(0,Math.round(time*1000));
  return [Math.floor(value/3600000),Math.floor(value/60000)%60,Math.floor(value/1000)%60]
    .map(part=>String(part).padStart(2,'0')).join(':') + (srt?',':'.') + String(value%1000).padStart(3,'0');
}

function cueText(row) {
  return speakerLabel(row.speaker) + (row.sourceTrack ? ' [estimated source '+row.sourceTrack+']' : '') +
    (row.overlap ? ' [overlap]' : '') + ': ' + row.text;
}
function csv(value) {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replaceAll('"','""') + '"';
}
export function exportSession(session, format) {
  const rows = session.transcripts.filter(row=>row.text);
  const kind = String(format).toUpperCase().replace('WEBVTT','VTT');
  let text, type = 'text/plain', extension = kind.toLowerCase();
  if (kind === 'JSON') { text = JSON.stringify(sessionData(session),null,2); type='application/json'; }
  else if (kind === 'CSV') {
    const headers = ['start_seconds','end_seconds','speaker','language','status','overlap','estimated_source','confidence','text'];
    text = [headers,...rows.map(r=>[r.start.toFixed(3),r.end.toFixed(3),speakerLabel(r.speaker),
      r.language,r.status,r.overlap,r.sourceTrack,r.confidence,r.text])].map(cells=>cells.map(csv).join(',')).join('\r\n');
    type='text/csv';
  } else if (kind === 'SRT' || kind === 'VTT') {
    const srt = kind === 'SRT';
    text = (srt ? '' : 'WEBVTT\n\n') + rows.map((r,i)=>{
      const line = cueText(r).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replace(/\r?\n\s*\r?\n/g,'\n');
      return (i+1)+'\n'+stamp(r.start,srt)+' --> '+stamp(r.end,srt)+'\n'+line+'\n';
    }).join('\n');
    type=srt?'application/x-subrip':'text/vtt';
  } else if (kind === 'SUMMARY') {
    const s = session.stats;
    text = ['Audio Intelligence — Session summary', 'Input: '+session.input.label, 'Duration: '+stamp(session.duration),
      'Speech: '+stamp(s.speech),'Estimated silence: '+stamp(s.silence),'Overlap: '+stamp(s.overlap),
      'Unclassified: '+stamp(s.uncertain),'Estimated speakers: '+(s.speakerCount ?? 'Unavailable'),
      'Maximum concurrent speakers: '+(s.maxConcurrent ?? 'Unavailable'),
      ...s.speakers.map(item=>speakerLabel(item.id)+': '+stamp(item.duration)+' ('+item.percentage.toFixed(1)+'% of session)'),
      ...session.notices].join('\n');
    extension='txt';
  } else if (kind === 'TXT') text = rows.map(r=>'['+stamp(r.start)+'] '+cueText(r)).join('\n');
  else throw new Error('Choose TXT, JSON, CSV, SRT, WebVTT or Summary.');
  return {text,type:type+';charset=utf-8',extension};
}
