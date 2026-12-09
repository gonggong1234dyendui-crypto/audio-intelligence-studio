import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {chromium,firefox,webkit} from 'playwright';
import {serveBuild} from './site-server.mjs';

const family=process.env.TEST_BROWSER || 'chromium';
const full=process.argv.includes('--inference');
const site=process.env.TEST_URL ? {url:process.env.TEST_URL, close:async()=>{}} : await serveBuild();
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const binary=process.env.BROWSER_BINARY || (process.platform==='win32' && existsSync(edge) ? edge : undefined);
const browser=await ({chromium,firefox,webkit})[family].launch({
  headless:true,...(family==='chromium'?{executablePath:binary,args:['--disable-webgpu','--disable-gpu','--edge-skip-compat-layer-relaunch','--disable-extensions']}:{}),
});
const ctx=await browser.newContext({viewport:{width:390,height:844},acceptDownloads:true});
const page=await ctx.newPage();
const requests=[],errors=[],checks={browser:family,version:browser.version(),site:site.url,inference:full};
ctx.on('request',r=>requests.push({url:r.url(),method:r.method(),body:r.postDataBuffer()?.length||0}));
page.on('pageerror',err=>errors.push(err.message));
page.on('console',m=>{ if(m.type()==='error') console.error(m.text().slice(0,350));});
page.on('dialog',d=>d.accept());
const id=k=>page.locator('#'+k);
async function visible(k) { await id(k).waitFor({state:'visible'}); }
async function until(fn,args,timeout=60000) { await page.waitForFunction(fn,args,{timeout}); }
const gotoView=async v=>{await page.locator('.nav-link[data-open="'+v+'"]').click();await visible(v+'-view');};
const output=resolve('.qa','product-'+family+(full?'-inference':'')+(process.env.TEST_URL?'-public':''));
await mkdir(output,{recursive:true});
try {
  await page.goto(site.url,{waitUntil:'domcontentloaded'});
  await until(()=>document.querySelector('#model-requirements')?.textContent.includes('MB'));
  assert.equal(await id('language').inputValue(),'en');
  assert.equal(await id('auto-download').isChecked(),false);
  checks.initialWidth=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,viewport:innerWidth}));
  assert.ok(checks.initialWidth.scroll<=checks.initialWidth.viewport+1);
  assert.equal(await id('mic-status').textContent(),'Microphone off');
  await page.screenshot({path:resolve(output,'mobile.png'),fullPage:true});
  await page.setViewportSize({width:1440,height:960});
  await page.screenshot({path:resolve(output,'desktop.png'),fullPage:true});
  await id('backend').selectOption('wasm');
  if(full) {
    await page.locator('label.toggle-row').click(); assert.equal(await id('auto-download').isChecked(),true);
    await id('enter-studio').click();
    await gotoView('models');
    await until(()=>Array.from(document.querySelectorAll('.state-label')).filter(el=>el.textContent==='Ready').length===3,undefined,180000);
    checks.models=await id('model-progress').innerText();
    await page.locator('#models-view [data-open="setup"]').click();
    await page.locator('label.toggle-row').click(); assert.equal(await id('auto-download').isChecked(),false);
  }
  await id('demo-button').click();
  await visible('session-view');
  await until(()=>document.querySelector('#transport-state').textContent==='Running');
  await id('pause').click();
  await until(()=>document.querySelector('#transport-state').textContent==='Paused');
  const frozen=await id('session-clock').innerText();
  await page.waitForTimeout(400);
  assert.equal(await id('session-clock').innerText(),frozen);
  await id('resume').click();
  await until(()=>document.querySelector('#transport-state').textContent==='Stopped',undefined,full?180000:45000);
  checks.sampleDuration=await id('session-clock').innerText();
  assert.equal(checks.sampleDuration,'00:14');
  await id('signal-mode').selectOption('spectrogram');
  await id('signal-mode').selectOption('spectrum');
  checks.signal=(await id('signal-metrics').innerText()).slice(0,350);
  await gotoView('review');
  await id('export-format').selectOption('json');
  const downloadPromise=page.waitForEvent('download');
  await id('export-button').click();
  const download=await downloadPromise;
  const session=JSON.parse(await readFile(await download.path(),'utf8'));
  assert.ok(session.regions.length>0);
  checks.regions=session.regions.length;
  checks.stats=session.statistics;
  checks.transcripts=session.transcripts;
  if(full) {
    assert.ok(session.transcripts.some(r=>r.text.trim()));
    await id('post-analyze').click();
    await until(()=>!document.querySelector('#cancel-review').disabled);
    await until(()=>document.querySelector('#cancel-review').disabled,undefined,240000);
    checks.reviewRan=true;
  }
  await gotoView('performance');
  checks.runtime=await id('performance-stats').innerText();
  await gotoView('session');
  await id('start-mic').click();
  assert.match(await id('status-message').innerText(),/consent/i);
  await ctx.setOffline(false);
  await page.reload({waitUntil:'domcontentloaded'});
  await until(()=>document.querySelector('#device-checks').innerText.includes('WASM'));
  await gotoView('models');
  if(full) await until(()=>Array.from(document.querySelectorAll('.state-label')).filter(el=>el.textContent==='Ready').length===3);
  checks.cacheReuse=full;
  checks.serviceWorker=await page.evaluate(()=>!!navigator.serviceWorker?.controller);
  if(checks.serviceWorker) {
    await ctx.setOffline(true);
    await page.reload({waitUntil:'domcontentloaded'});
    await until(()=>document.querySelector('#device-checks').innerText.includes('WASM'));
    await id('demo-button').click();
    await until(()=>document.querySelector('#transport-state').textContent==='Stopped',undefined,120000);
    if(full) assert.ok(await page.locator('.transcript-row').count());
    checks.offlineSession=true;
  }
  assert.deepEqual(errors,[]);
  assert.equal(requests.filter(r=>r.body || !['GET','HEAD'].includes(r.method)).length,0);
  checks.external=[...new Set(requests.filter(r=>r.url.startsWith('http') && !r.url.startsWith(site.url)).map(r=>new URL(r.url).origin))];
  assert.deepEqual(checks.external,[]);
  checks.result='pass';
} catch(e) {
  checks.result='failed';checks.error=e.message;checks.lastState=(await page.locator('body').innerText().catch(()=>'' )).slice(-3000);
  throw e;
} finally {
  checks.pageErrors=errors;
  checks.requestCount=requests.length;
  await writeFile(resolve(output,'results.json'),JSON.stringify(checks,null,2));
  await writeFile(resolve(output,'requests.json'),JSON.stringify(requests,null,2));
  console.log(output,checks.result,checks.error||'');
  await browser.close();await site.close();
}
