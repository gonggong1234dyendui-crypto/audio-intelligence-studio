import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';
import {mkdir,writeFile} from 'node:fs/promises';
import {serveBuild} from './site-server.mjs';

// Chromium loops the attributed sample through its test audio device. No physical mic is opened.
const site=process.env.TEST_URL ? {url:process.env.TEST_URL,close:async()=>{}} : await serveBuild();
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser=await chromium.launch({executablePath:process.env.BROWSER_BINARY || (existsSync(edge)?edge:undefined),args:[
  '--edge-skip-compat-layer-relaunch','--disable-gpu','--disable-webgpu','--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream','--use-file-for-fake-audio-capture='+resolve('public/samples/two-readers.wav')
]});
const ctx=await browser.newContext({permissions:['microphone']});
const page=await ctx.newPage();
const measurements=[],pageErrors=[],network=[];
ctx.on('request',r=>network.push({method:r.method(),url:r.url(),body:r.postDataBuffer()?.length||0}));
page.on('pageerror',e=>pageErrors.push(e.message));
const wait=async fn=>page.waitForFunction(fn,undefined,{timeout:180000});
try {
  await page.goto(site.url);
  await page.locator('#backend').selectOption('wasm');
  await page.locator('label.toggle-row').click();
  await page.locator('#enter-studio').click();
  await page.locator('.nav-link[data-open=models]').click();
  await wait(()=>[...document.querySelectorAll('.state-label')].filter(x=>x.textContent==='Ready').length===3);
  await page.locator('.nav-link[data-open=session]').click();
  await page.locator('#consent').check();
  await page.locator('#start-mic').click();
  await wait(()=>document.querySelector('#mic-status').textContent==='Microphone active');
  const started=Date.now();
  await page.locator('.nav-link[data-open=performance]').click();
  while(Date.now()-started<Number(process.env.SOAK_SECONDS||180)*1000) {
    await page.waitForTimeout(10000);
    measurements.push({elapsedSeconds:(Date.now()-started)/1000,metrics:await page.locator('#performance-stats').innerText()});
  }
  await page.locator('.nav-link[data-open=session]').click();
  await page.locator('#stop').click();
  await wait(()=>document.querySelector('#transport-state').textContent==='Stopped');
  const transcriptCount=await page.locator('.transcript-row').count();
  assert.ok(transcriptCount>0);
  assert.equal(await page.locator('#mic-status').textContent(),'Microphone off');
  assert.deepEqual(pageErrors,[]);
  assert.ok(network.every(r=>r.method==='GET' && !r.body && (r.url.startsWith(site.url)||r.url.startsWith('blob:'))));
  await mkdir('.qa',{recursive:true});
  await writeFile(process.env.TEST_URL?'.qa/soak-public.json':'.qa/soak.json',JSON.stringify({duration:await page.locator('#session-clock').innerText(),transcriptCount,requests:network.length,measurements,pageErrors},null,2));
  console.log('Sustained audio test passed.',transcriptCount,'visible transcripts');
}finally{await browser.close();await site.close();}
