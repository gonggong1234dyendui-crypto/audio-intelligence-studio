import { $, button, bytes, node, set } from './ui.js';
import { manager, models, requiredModels } from './ml/index.js';

export const usable = id => ['Ready','Running','Loading'].includes(manager.state(id)?.status);

export function modelPanel({settings, run, busy, notify, unload}) {
  const rows = new Map();
  const modelAction = (id, action) => () => run(async () => {
    if (['remove','replace'].includes(action)) {
      if (busy()) throw new Error('Stop the session and finish review before removing a model.');
      await unload();
      await manager.remove(id);
    }
    if (action === 'install' || action === 'replace') await manager.install(id);
    else if (action === 'pause') await manager.pause(id);
    else if (action === 'cancel') await manager.cancel(id);
  });
  for (const model of models) {
    const article = node('article', null, 'model-entry');
    const head = node('div', null, 'model-heading');
    const name = node('h3',model.name + (model.id==='separation' ? ' · Optional' : ''));
    const state = node('span', '', 'state-label');
    head.append(name,state);
    const meta = node('p', [model.version,model.license,bytes(model.bytes)].filter(Boolean).join(' · '),'model-meta');
    const source = node('a','Source revision');
    source.href='https://huggingface.co/'+model.repo+'/tree/'+model.version;
    source.target='_blank'; source.rel='noopener noreferrer';
    const notices = node('a','License notices');
    notices.href=new URL('vendor/ml/licenses/ATTRIBUTION.md',document.baseURI).href;
    notices.target='_blank'; notices.rel='noopener noreferrer';
    meta.append(' · ',source,' · ',notices);
    const progress = node('progress');
    progress.max = model.bytes || 1;
    progress.setAttribute('aria-label',model.name + ' download');
    const details = node('p', '', 'model-detail');
    const actions = node('div', null,'action-row');
    article.append(head,node('p',model.description),meta,progress,details,actions);
    $('model-list').append(article);
    rows.set(model.id,{state,progress,details,actions});
  }
  function paint() {
    let total = 0, loaded = 0;
    const selected = requiredModels(settings().mode);
    for (const model of models) {
      const s = manager.state(model.id) || {};
      const status = s.status || 'Not Installed';
      const ready = usable(model.id);
      const partial = Math.min(model.bytes, s.downloaded || 0);
      if (selected.includes(model.id)) {
        total += model.bytes;
        loaded += ready ? model.bytes : partial;
      }
      const row = rows.get(model.id);
      row.progress.value = ready ? model.bytes : partial;
      row.progress.hidden = !partial || ready;
      row.details.textContent = [s.error, s.source && ('Source · '+s.source), partial && !ready && (bytes(partial)+' of '+bytes(model.bytes)+' · '+bytes(model.bytes-partial)+' remaining'),s.speed > 0 && bytes(s.speed)+'/s'].filter(Boolean).join(' · ');
      if (row.state.textContent === status) continue;
      row.state.textContent = status;
      const commands = ready ? [['Reinstall','replace'],['Delete','remove']] :
        status === 'Downloading' ? [['Pause','pause'],['Cancel','cancel']] :
        status === 'Queued' ? [['Cancel','cancel']] :
        status === 'Verifying' ? [] :
        [[status === 'Failed' ? 'Retry download' : status === 'Paused' ? 'Resume download' : status === 'Update Available' ? 'Update model' : 'Download','install']];
      row.actions.replaceChildren(...commands.map(([label,action]) => button(label,modelAction(model.id,action))));
    }
    const queue=models.map(m=>[m,manager.state(m.id)]).filter(([,s])=>['Queued','Verifying','Downloading'].includes(s?.status));
    const percent=total?Math.min(100,Math.round(100*loaded/total)):0;
    set('model-progress',bytes(loaded)+' of '+bytes(total)+' in the selected profile · '+percent+'%'+(queue.length?' · '+queue.map(([m,s])=>m.name+' ('+s.status+')').join(', '):''));
    set('profile-size', bytes(total));
    set('model-requirements', bytes(total));
  }
  async function installSelected() {
    const ids=requiredModels(settings().mode).filter(id=>!usable(id));
    const results=await Promise.allSettled(ids.map(id=>manager.install(id)));
    const failure=results.find(result=>result.status==='rejected');
    if(failure) notify('A model download needs attention. '+failure.reason.message);
  }
  manager.addEventListener('change',paint);
  paint();
  return {paint,installSelected};
}
