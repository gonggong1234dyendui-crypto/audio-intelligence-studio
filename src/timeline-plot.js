import { labelSpeaker, node, option, time } from './ui.js';

const colors = {speech:'#688856', overlap:'#c57140', quiet:'#bcc4b4', uncertain:'#899182'};
const names = {speech:'Speech', overlap:'Overlap', quiet:'Silence', uncertain:'Unclassified'};

export function timelineTime(seconds) {
  const centiseconds = Math.round(Math.max(0,seconds) * 100);
  return time(Math.floor(centiseconds/100)) + '.' + String(centiseconds%100).padStart(2,'0');
}

export function hasUnassignedVoice(region) {
  const assigned = region.speakers?.length || 0;
  return region.kind !== 'quiet' && (!assigned || region.activeCount > assigned);
}

export function includesSpeaker(region, selection) {
  if (selection === 'all') return true;
  if (selection === 'unknown') return hasUnassignedVoice(region);
  return region.speakers?.includes(Number(selection));
}

function paintLane(label, intervals, start, span, selected, markers = false) {
  const row = node('div',null,'plot-row');
  const track = node('canvas',null,'plot-lane');
  track.width=1024;track.height=20;
  track.setAttribute('role','img');
  track.setAttribute('aria-label',label+' · '+intervals.length+(markers?' transcript markers':' intervals'));
  const ctx=track.getContext('2d');
  if (ctx) {
    const pixel = t => (t-start)/span*track.width;
    for (const r of intervals) {
      const left = Math.max(0,pixel(r.start));
      const right = Math.min(track.width,pixel(r.end));
      ctx.fillStyle=markers ? '#bd633a' : colors[r.kind] || colors.uncertain;
      if (markers) {
        ctx.fillRect(Math.min(track.width-2,left),1,2,18);
        ctx.fillRect(Math.min(track.width-6,left),1,6,5);
      } else ctx.fillRect(left,3,Math.max(1,right-left),14);
    }
    if (selected != null && selected>=start && selected<=start+span) {
      ctx.fillStyle='#31372c';ctx.fillRect(Math.min(track.width-2,pixel(selected)),0,2,20);
    }
  }
  row.append(node('span',label,'plot-label'),track);
  return row;
}

export function timelinePlot({start,span,regions,transcripts,selected,speakerChoice,choose}) {
  const plot = node('section',null,'review-plot');
  plot.setAttribute('aria-label','Session activity plot');
  const ruler = node('div',null,'plot-row');
  const ticks = node('div',null,'plot-ticks');
  for(const fraction of [0,.5,1]) ticks.append(node('span',timelineTime(start+fraction*span)));
  ruler.append(node('span','Time','plot-label'),ticks);
  plot.append(ruler,paintLane('Activity',regions,start,span,selected));
  const bySpeaker = new Map();
  for(const region of regions) {
    if(region.kind==='quiet')continue;
    const ids=hasUnassignedVoice(region) ? [...(region.speakers || []),0] : region.speakers;
    for(const id of ids) {
      if(speakerChoice && speakerChoice!=='all' && id!==(speakerChoice==='unknown'?0:Number(speakerChoice)))continue;
      if(!bySpeaker.has(id)) bySpeaker.set(id,[]);
      bySpeaker.get(id).push(region);
    }
  }
  const laneGroup = node('div',null,'speaker-lanes');
  for(const id of [...bySpeaker.keys()].sort((a,b)=>a-b)) {
    laneGroup.append(paintLane(labelSpeaker(id),bySpeaker.get(id),start,span,selected));
  }
  if(laneGroup.childElementCount)plot.append(laneGroup);
  if(transcripts.length) {
    const markerLane=paintLane('Transcripts',transcripts,start,span,selected,true);
    plot.append(markerLane);
    const jump = node('select');
    jump.id='timeline-marker';
    jump.setAttribute('aria-label','Go to transcript marker');
    jump.append(option('','Go to transcript marker…'));
    const fillOptions=()=>{
      if(jump.options.length>1)return;
      const contents=document.createDocumentFragment();
      for(const item of transcripts) {
        const name=[timelineTime(item.start), labelSpeaker(item.speaker),item.status, item.text?.slice(0,46)].filter(Boolean).join(' · ');
        contents.append(option(item.id,name));
      }
      jump.append(contents);
    };
    jump.addEventListener('focus',fillOptions,{once:true});
    jump.addEventListener('pointerdown',fillOptions,{once:true});
    jump.addEventListener('change',()=>{
      const target=transcripts.find(t=>String(t.id)===jump.value);
      if(target) {
        choose(target.start);
        document.getElementById('timeline-marker')?.focus({preventScroll:true});
      }
    });
    markerLane.lastChild.addEventListener('click',e=>{
      const rect=e.currentTarget.getBoundingClientRect();
      const target=start+(e.clientX-rect.left)/rect.width*span;
      const nearest=transcripts.reduce((a,b)=>Math.abs(a.start-target)<=Math.abs(b.start-target)?a:b);
      choose(nearest.start);
    });
    plot.append(jump);
  }
  const legend = node('div',null,'plot-legend');
  for(const kind of Object.keys(names)) {
    const key=node('span',names[kind]);key.style.setProperty('--swatch',colors[kind]);legend.append(key);
  }
  plot.append(legend);
  return plot;
}
