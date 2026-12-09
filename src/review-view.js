import { hasUnassignedVoice, includesSpeaker, timelinePlot, timelineTime } from './timeline-plot.js';
import { $, button, disable, labelSpeaker, listen, metrics, node, option, set, time } from './ui.js';

export function reviewPanel(studio, run, notify, showTimeline) {
  let position = 0;
  let transcriptPage = 0;
  let regionPage = 0;
  let focusedTime = null;
  let editor = null;
  let filterKey = null;
  const editable = () => studio.session.status === 'stopped' && !studio.session.finalizing && studio.session.reviewProgress==null;
  const speakers = () => studio.session.stats?.speakers || [];
  function edit(kind, item) {
    if (!editable()) { notify('Stop the session before editing its results.'); return; }
    const dialog = node('dialog', null, 'edit-dialog');
    function finish(saved=false) {
      dialog.close(); dialog.remove(); editor=null;
      if(!saved) return;
      render(true);
      const action=document.querySelector('[data-edit-id="'+CSS.escape(item.id)+'"]');
      (action || $(kind==='region'?'timeline-filter':'transcript-search'))?.focus({preventScroll:true});
    }
    const heading = node('h2', kind === 'region' ? 'Review interval' : 'Edit transcript');
    dialog.setAttribute('aria-label',heading.textContent);
    const form = node('form');
    const current = kind === 'region' ? item.speakers?.[0] : item.speaker;
    const picker = node('select');
    picker.append(option('','Unknown speaker'),...speakers().map(s=>option(s.id,labelSpeaker(s.id))));
    picker.value = current || '';
    const label = node('label','Speaker assignment');
    label.append(picker);
    const text = node('textarea');
    text.value = item.text || '';
    const textLabel = node('label','Transcript text');
    textLabel.append(text);
    form.append(heading,node('p',time(item.start)+' – '+time(item.end)),label);
    if (kind === 'transcript') form.append(textLabel);
    const actions = node('div',null,'action-row');
    const commit = node('button','Save changes','primary-button');
    commit.type = 'submit';
    actions.append(commit,button('Cancel',()=>finish()));
    form.append(actions);
    form.addEventListener('submit',event=>{
      event.preventDefault();
      run(async()=>{
        const id = Number(picker.value) || null;
        if (kind === 'transcript') {
          await studio.editTranscript(item.id,text.value);
          await studio.assignTranscript(item.id,id);
        } else await studio.assignRegion(item.id,id);
        finish(true);
      });
    });
    if (kind === 'region' && item.kind !== 'quiet') {
      actions.append(button('Split to new speaker',()=>run(async()=>{ await studio.splitSpeaker(item.id); finish(true); })));
    }
    dialog.addEventListener('cancel',()=>{editor=null; dialog.remove();});
    dialog.append(form); document.body.append(dialog); editor=dialog; dialog.showModal();
  }
  function go(t) {
    focusedTime = t;
    position = t;
    showTimeline();
    regionPage = 0;
    if ($('timeline-position')) $('timeline-position').value = String(t);
    render(true);
    $('timeline-list')?.scrollIntoView({block:'nearest'});
  }
  function paginate(collection, page, group, changePage, size = 25) {
    const count = Math.ceil(collection.length / size);
    const idx = Math.min(page, Math.max(0,count-1));
    if (count > 1) {
      const nav = node('div',null,'page-controls');
      const prev = button('Previous',()=>changePage(Math.max(0,idx-1)));
      const next = button('Next',()=>changePage(Math.min(count-1,idx+1)));
      prev.disabled=idx===0; next.disabled=idx===count-1;
      nav.append(prev,node('span',(idx+1)+' / '+count),next); group.append(nav);
    }
    return collection.slice(idx*size,(idx+1)*size);
  }
  function render(force = false) {
    if (editor) return;
    const s = studio.session;
    const st = s.stats || {};
    const counted = Number.isFinite(st.speakerCount) ? st.speakerCount : 'Unavailable';
    metrics('session-stats',[
      ['Session duration',time(s.duration)],['Speech duration',time(st.speech)],
      ['Quiet intervals',time(st.silence)],['Overlapping speech',time(st.overlap)],
      ['Unclassified',time(st.uncertain)],['Estimated speakers',counted],
      ['Maximum concurrent',st.maxConcurrent ?? 'Unavailable']
    ]);
    const ids = speakers();
    const key = ids.map(s=>s.id).join(',');
    if (key !== filterKey || !$('speaker-filter')?.options.length) {
      filterKey=key;
      for (const select of [$('speaker-filter'), $('timeline-speaker')].filter(Boolean)) {
        const prior = select.value;
        select.replaceChildren(option('all','All speakers'),option('unknown','Unknown speaker'),...ids.map(sp=>option(sp.id,labelSpeaker(sp.id))));
        select.value = Array.from(select.options).some(o=>o.value===prior) ? prior : 'all';
      }
    }
    const member = $('speaker-filter')?.value || 'all';
    const list = $('transcript-list');
    if (list && (force || !list.contains(document.activeElement))) {
      const fragment = document.createDocumentFragment();
      const q = $('transcript-search')?.value.toLocaleLowerCase() || '';
      const entries = s.transcripts.filter(t=>(member==='all' || (member==='unknown' ? !t.speaker : +member===t.speaker)) && t.text.toLocaleLowerCase().includes(q));
      for (const item of paginate(entries,transcriptPage,fragment,p=>{transcriptPage=p;render(true);})) {
        const row = node('article',null,'transcript-row');
        const head = node('div',null,'record-meta');
        const lang=item.language ? item.language+(item.languageSource?' ('+item.languageSource+')':'') : null;
        head.append(button(time(item.start),()=>go(item.start)),node('strong',labelSpeaker(item.speaker)),node('span',[item.status,lang,item.overlap && 'Overlap',item.separated && 'Estimated source '+item.sourceTrack,Number.isFinite(item.confidence) && ('Confidence '+(100*item.confidence).toFixed(0)+'%')].filter(Boolean).join(' · ')));
        row.append(head,node('p',item.text));
        if (editable()) {
          const action=button('Edit transcript',()=>edit('transcript',item));
          action.dataset.editId=item.id;row.append(action);
        }
        fragment.append(row);
      }
      if (!entries.length) fragment.append(node('p',s.transcripts.length ? 'No matching transcript.' : 'Transcripts appear after a speech model processes audio.','empty-state'));
      list.replaceChildren(fragment);
    }
    const timeline = $('timeline-list');
    if (timeline && !timeline.closest('[hidden]') && (force || !timeline.contains(document.activeElement))) {
      const fragment = document.createDocumentFragment();
      const zoom = Number($('timeline-zoom')?.value) || 1;
      const span = Math.max(0.001,s.duration/zoom);
      const maxStart = Math.max(0,s.duration-span);
      position = Math.min(position,maxStart);
      if ($('timeline-position')) {
        $('timeline-position').max = String(maxStart); $('timeline-position').value=String(position);
        $('timeline-position').setAttribute('aria-valuetext',time(position));
      }
      const chosen = $('timeline-filter')?.value || 'all';
      const f = chosen==='silence'?'quiet':chosen;
      const speakerChoice = $('timeline-speaker')?.value || 'all';
      const visible = s.regions.filter(r=>r.end>position && r.start<position+span &&
        (f==='all'||r.kind===f) && includesSpeaker(r,speakerChoice));
      if (s.duration>0) {
        let firstInterval = 0;
        const markers = s.transcripts.filter(t=>{
          if (t.start<position || t.start>=position+span) return false;
          if (speakerChoice!=='all' && (speakerChoice==='unknown'?!!t.speaker:t.speaker!==Number(speakerChoice))) return false;
          if (f==='all') return true;
          while (visible[firstInterval]?.end<=t.start) firstInterval++;
          return firstInterval<visible.length && visible[firstInterval].start<t.end;
        });
        fragment.append(timelinePlot({start:position,span,regions:visible,transcripts:markers,selected:focusedTime,speakerChoice,choose:go}));
      }
      if (force && focusedTime !== null) {
        const i = visible.findIndex(r=>r.start<=focusedTime && r.end>focusedTime);
        if (i>=0) regionPage = Math.floor(i/25);
      }
      for (const r of paginate(visible,regionPage,fragment,p=>{regionPage=p;focusedTime=null;render(true);})) {
        const row=node('div',null,'region-row');
        row.classList.toggle('selected',focusedTime!==null && r.start<=focusedTime && r.end>focusedTime);
        row.append(node('span',timelineTime(r.start)+'–'+timelineTime(r.end),'mono'),node('strong',r.kind==='quiet'?'Quiet':r.kind),node('span',r.speakers?.length ? [...r.speakers.map(labelSpeaker),...(hasUnassignedVoice(r)?['Unknown speaker']:[])].join(' + ') : r.kind==='quiet' ? '—' : 'Unknown speaker'));
        if (editable() && r.kind!=='quiet') {
          const action=button('Review',()=>edit('region',r));
          action.dataset.editId=r.id;row.append(action);
        }
        fragment.append(row);
      }
      if (!visible.length) fragment.append(node('p',s.regions.length ? 'No matching intervals in this range.' : 'The timeline starts with your first input.','empty-state'));
      timeline.replaceChildren(fragment);
    }
    const spList = $('speaker-list');
    if (spList && (force || !spList.contains(document.activeElement))) {
      const items = ids.map(sp=>{
        const row=node('div',null,'speaker-row');
        row.append(node('strong',labelSpeaker(sp.id)),node('span',time(sp.duration)+' · '+Number(sp.percentage||0).toFixed(1)+'%'));
        if (editable() && ids.length>1) {
          const picker=node('select');
          picker.setAttribute('aria-label','Merge '+labelSpeaker(sp.id)+' into');
          picker.append(option('','Merge into…'),...ids.filter(i=>i.id!==sp.id).map(i=>option(i.id,labelSpeaker(i.id))));
          row.append(picker,button('Merge',()=>run(async()=>{
            if (!picker.value) throw new Error('Choose the destination speaker.');
            await studio.mergeSpeakers(sp.id,Number(picker.value)); render(true);
          })));
        }
        return row;
      });
      if (!items.length) items.push(node('p','No session-local speakers assigned.','empty-state'));
      spList.replaceChildren(...items);
    }
    disable('apply-count',!editable());
    set('review-progress',s.reviewProgress != null ? 'Review progress · '+Math.round(s.reviewProgress*100)+'%' : '');
  }
  listen('transcript-search','input',()=>{transcriptPage=0;render(true);});
  listen('speaker-filter','change',()=>{transcriptPage=0;render(true);});
  listen('timeline-zoom','input',()=>{regionPage=0;focusedTime=null;render(true);});
  listen('timeline-position','input',e=>{position=Number(e.target.value);regionPage=0;focusedTime=null;render(true);});
  listen('timeline-speaker','change',()=>{regionPage=0;focusedTime=null;render(true);});
  listen('timeline-filter','change',()=>{regionPage=0;focusedTime=null;render(true);});
  listen('apply-count','click',()=>run(async()=>{
    const raw=$('count-correction').value;
    if (raw && (!Number.isSafeInteger(+raw)||+raw<0)) throw new Error('Enter a nonnegative whole speaker count.');
    await studio.correctCount(raw ? +raw : null); render(true);
  }));
  return {render,reset(){position=transcriptPage=regionPage=0;focusedTime=null;render(true);}};
}
