import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {serveBuild} from './site-server.mjs';

const site=process.env.TEST_URL?{url:process.env.TEST_URL,close:async()=>{}}:await serveBuild();
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const browser=await chromium.launch({executablePath:process.env.BROWSER_BINARY || (existsSync(edge)?edge:undefined),args:['--edge-skip-compat-layer-relaunch']});
try {
  const page=await browser.newPage({acceptDownloads:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(site.url);
  await page.locator('#demo-button').click();
  await page.waitForFunction(()=>document.querySelector('#transport-state').textContent==='Stopped');
  await page.locator('.nav-link[data-open=review]').click();
  const unknown=()=>page.locator('.region-row').filter({hasText:'Unknown speaker'}).first();
  for(let i=0;i<2;i++) {
    await unknown().getByRole('button',{name:'Review',exact:true}).click();
    await page.getByRole('dialog').getByRole('button',{name:'Split to new speaker'}).click();
  }
  assert.equal(await page.locator('.speaker-row').count(),2);
  const second=page.locator('.speaker-row').filter({has:page.getByText('Speaker 002',{exact:true})}).last();
  await second.locator('select').selectOption('1');
  await second.getByRole('button',{name:'Merge',exact:true}).click();
  await page.waitForFunction(()=>document.querySelectorAll('.speaker-row').length===1);
  await page.locator('#count-correction').fill('3');
  await page.locator('#apply-count').click();
  await page.locator('#export-format').selectOption('json');
  const d=page.waitForEvent('download');await page.locator('#export-button').click();
  const result=JSON.parse(await readFile(await(await d).path(),'utf8'));
  assert.equal(result.manualSpeakerCount,3);
  assert.equal(result.estimatedSpeakerCount,3);
  assert.equal(result.statistics.speakers.length,1);
  assert.ok(result.regions.filter(r=>r.method==='Manual' && r.speakers.includes(1)).length>=2);
  assert.deepEqual(errors,[]);
  console.log('Real reference intervals split, merged and counted in the exported session.');
}finally{await browser.close();await site.close();}
