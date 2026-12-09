import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {existsSync} from 'node:fs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {serveBuild} from './site-server.mjs';

const site=process.env.TEST_URL?{url:process.env.TEST_URL,close:async()=>{}}:await serveBuild();
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const backend=process.env.TEST_BACKEND || 'webgpu';
const browser=await chromium.launch({executablePath:process.env.BROWSER_BINARY || (existsSync(edge)?edge:undefined),
  args:['--edge-skip-compat-layer-relaunch',...(backend==='wasm'?['--disable-gpu','--disable-webgpu']:[])]});
const ctx=await browser.newContext({acceptDownloads:true});
const page=await ctx.newPage(),requests=[],errors=[];
ctx.on('request',r=>requests.push({method:r.method(),url:r.url(),body:r.postDataBuffer()?.length||0}));
page.on('pageerror',e=>errors.push(e.message));
const id=s=>page.locator('#'+s);
const wait=(f,t=240000)=>page.waitForFunction(f,undefined,{timeout:t});
async function getExport(format) {
  await id('export-format').selectOption(format);
  const d=page.waitForEvent('download');await id('export-button').click();
  return readFile(await (await d).path(),'utf8');
}
try {
  await page.goto(site.url);
  await page.locator('label.mode-option').filter({hasText:'Maximum performance'}).click();
  await id('backend').selectOption(backend);
  await page.locator('label.toggle-row').click();
  await id('enter-studio').click();await page.locator('.nav-link[data-open=models]').click();
  const separator=page.locator('.model-entry').filter({hasText:'Conv-TasNet'});
  await separator.getByRole('button',{name:'Download',exact:true}).click();
  await wait(()=>[...document.querySelectorAll('.state-label')].filter(x=>x.textContent==='Ready').length===4);
  await page.locator('.nav-link[data-open=session]').click();await id('session-demo').click();
  await wait(()=>document.querySelector('#transport-state').textContent==='Stopped');
  await page.locator('.nav-link[data-open=review]').click();
  await id('separate-overlap').check();
  await id('post-analyze').click();
  await wait(()=>!document.querySelector('#cancel-review').disabled);
  await wait(()=>document.querySelector('#cancel-review').disabled);
  const data=JSON.parse(await getExport('json'));
  const sources=data.transcripts.filter(r=>r.separated);
  assert.ok(sources.some(r=>r.sourceTrack==='A' && r.text));
  assert.ok(sources.some(r=>r.sourceTrack==='B' && r.text));
  assert.ok(sources.every(r=>r.overlap && !r.speaker));
  const formats={};
  for(const format of ['vtt','txt','csv','srt','summary']) {
    const text=await getExport(format);assert.ok(text.trim().length);formats[format]=text.length;
  }
  await page.locator('.nav-link[data-open=performance]').click();
  const runtime=await id('performance-stats').innerText();
  assert.deepEqual(errors,[]);
  const external=requests.filter(r=>r.url.startsWith('http')&&!r.url.startsWith(site.url));
  assert.ok(requests.every(r=>r.method==='GET'&&!r.body));
  await mkdir('.qa',{recursive:true});
  await writeFile('.qa/review-'+backend+(process.env.TEST_URL?'-public':'')+'.json',JSON.stringify({site:site.url,version:browser.version(),backend,runtime,sources,formats,requests:requests.length,external,errors},null,2));
  console.log('Maximum review completed, source tracks:',sources.map(r=>r.sourceTrack).join(', '));
}catch(e){console.error('Last page state',await page.locator('body').innerText());throw e;}
finally{await browser.close();await site.close();}
