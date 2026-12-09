import {AI_RATE, concatPCM} from './dsp.js';
import {appendRegion, region, newSpeakerId} from './session.js';

function normalize(vector) {
  let length = 0;
  for (const value of vector) length += value * value;
  if (!Number.isFinite(length) || length < 1e-9) return null;
  const norm = Math.sqrt(length);
  return Float32Array.from(vector, value => value / norm);
}
function cosine(a,b) {
  let sum = 0;
  for (let i=0;i<a.length;i++) sum += a[i] * b[i];
  return sum;
}
export class SessionSpeakers {
  constructor() { this.profiles = new Map(); }
  match(vector, forbidden, session) {
    const embedding = normalize(vector);
    if (!embedding) return null;
    const scores = [...this.profiles].map(([id,profile]) => ({id,score:cosine(profile,embedding)}))
      .sort((a,b)=>b.score-a.score);
    const nearest = scores[0];
    // Model-vector cosine similarity; these are operating thresholds, not probabilities.
    if (nearest && nearest.score > 0.52 && !forbidden.has(nearest.id) &&
        (!scores[1] || nearest.score - scores[1].score > 0.07)) {
      const previous = this.profiles.get(nearest.id);
      const blended = normalize(previous.map((v,i)=>v*0.8+embedding[i]*0.2));
      previous.fill(0); this.profiles.set(nearest.id,blended);
      embedding.fill(0); return nearest.id;
    }
    if (nearest && nearest.score >= 0.32) { embedding.fill(0); return null; }
    const id = newSpeakerId(session,[...this.profiles.keys()]);
    this.profiles.set(id,embedding);
    return id;
  }
  clear() {
    for (const vector of this.profiles.values()) vector.fill(0);
    this.profiles.clear();
  }
}

function groupFrames(frames,start,duration) {
  const groups = [];
  let cursor = 0;
  for (const frame of frames) {
    const left = Math.max(cursor,Math.min(duration,frame.start));
    const right = Math.min(duration,frame.end);
    if (!(right > left)) continue;
    if (left-cursor > 0.001) groups.push(region(start+cursor,start+left,'uncertain'));
    const ids = frame.speakers || [];
    const kind = frame.probability != null && frame.probability < 0.48 ? 'uncertain' :
      ids.length > 1 ? 'overlap' : ids.length ? 'speech' : 'quiet';
    appendRegion(groups,region(start+left,start+right,kind,kind === 'uncertain' ? [] : ids,kind === 'uncertain' ? null : ids.length));
    cursor = right;
  }
  if (cursor < duration-0.0001) groups.push(region(start+cursor,start+duration,'uncertain'));
  return groups;
}

export async function classifyWindow({infer,canInfer,pcm,start,options,session,profiles,current,report,segmentation}) {
  const result = segmentation || await infer('segment',pcm,options);
  if (!current()) return [];
  const groups = groupFrames(result.frames,start,pcm.length/AI_RATE);
  const excerpts = new Map();
  for (const item of groups) {
    if (item.kind !== 'speech' || item.end-item.start < 0.16) continue;
    const local = item.speakers[0];
    if (!excerpts.has(local)) excerpts.set(local,[]);
    excerpts.get(local).push(pcm.subarray(Math.round((item.start-start)*AI_RATE),Math.round((item.end-start)*AI_RATE)));
  }
  const globalIds = new Map();
  if (canInfer('embed',options)) {
    // Assign each local slot at most once per window. Never enroll mixed speech.
    const candidates = [...excerpts].map(([id,parts]) => ({id,parts,length:parts.reduce((n,p)=>n+p.length,0)}))
      .sort((a,b)=>b.length-a.length);
    for (const {id,parts,length} of candidates) {
      if (length < AI_RATE * 0.9 || !current()) continue;
      try {
        const {embedding} = await infer('embed',concatPCM(parts).subarray(0,AI_RATE*6),options);
        if (current()) globalIds.set(id,profiles.match(embedding,new Set(globalIds.values()),session));
        embedding.fill(0);
      } catch (error) { report('Speaker embedding',error); }
    }
  }
  for (const item of groups)
    item.speakers = item.speakers.map(local=>globalIds.get(local)).filter(id=>Number.isInteger(id));
  return groups;
}

export function signalRegions(pcm,start) {
  const result = [];
  const size = AI_RATE / 10;
  for (let offset=0;offset<pcm.length;offset+=size) {
    const end = Math.min(pcm.length,offset+size);
    let energy = 0;
    for (let i=offset;i<end;i++) energy += pcm[i]*pcm[i];
    const quiet = energy/(end-offset) < 10**(-58/10);
    appendRegion(result,region(start+offset/AI_RATE,start+end/AI_RATE,quiet?'quiet':'uncertain',
      [],quiet?0:null,'Level gate'));
  }
  return result;
}

export function utterances(groups, start, end) {
  const intervals = [];
  for (const item of groups) {
    if (item.kind === 'quiet') continue;
    const previous = intervals.at(-1);
    const id = item.speakers.length === 1 ? item.speakers[0] : null;
    const changed = previous && previous.speaker && id && previous.speaker !== id &&
      item.end-item.start > 0.4 && previous.end-previous.start>0.4;
    if (previous && item.start-previous.end < 0.45 && !changed) {
      previous.end = item.end;
      if (!previous.speaker) previous.speaker=id;
    } else intervals.push({start:item.start,end:item.end,speaker:id});
  }
  return intervals.filter(item=>item.end-item.start > 0.2).map((item,index,all)=>({
    start:Math.max(start,index ? (all[index-1].end+item.start)/2 : start,item.start-0.12),
    end:Math.min(end,all[index+1] ? (item.end+all[index+1].start)/2 : end,item.end+0.16)
  }));
}
