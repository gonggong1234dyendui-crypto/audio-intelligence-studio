import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {spawn} from 'node:child_process';
import {chromium} from 'playwright';
const root=resolve('.local/design-build');
const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.wav':'audio/wav','.svg':'image/svg+xml','.webp':'image/webp','.wasm':'application/wasm','.json':'application/json'};
const server=createServer(async(req,res)=>{
 const route=new URL(req.url,'http://127.0.0.1').pathname;
 if(!route.startsWith('/workstation/')){res.writeHead(404).end();return;}
 const file=resolve(root,decodeURIComponent(route.slice('/workstation/'.length)) || 'index.html');
 if(!file.startsWith(root+sep)){res.writeHead(403).end();return;}
 try{const buffer=await readFile(file);res.writeHead(200,{'Content-Type':types[extname(file)] || 'application/octet-stream'}).end(buffer);}
 catch{res.writeHead(404).end();}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const url='http://127.0.0.1:'+server.address().port+'/workstation/';
let browser;
try{
 const code=await new Promise(r=>{const proc=spawn(process.execPath,['.designfirst/runs/studio/flow.mjs'],{env:{...process.env,AUDIO_DESIGN_URL:url,AUDIO_DESIGN_RUN:'final-'},stdio:'inherit'});proc.on('exit',r)});
 if(code)throw Error('Flow failed');
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--edge-skip-compat-layer-relaunch','--disable-gpu']});
 const page=await browser.newPage({serviceWorkers:'block'});
 for(const [width,height] of [[1440,960],[1024,768],[390,740],[320,640]]){
    await page.setViewportSize({width,height});await page.goto(url);await page.waitForSelector('#device-checks .metric-row');
    await page.locator('#auto-download').check();await page.locator('#auto-download').uncheck();await page.locator('input[value="maximum"]').check();await page.locator('input[value="efficiency"]').check();await page.evaluate(()=>scrollTo(0,0));
    console.log('Setup',width,await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,nativeSwitch:document.querySelector('#auto-download').checked,ctaBottom:document.querySelector('#enter-studio').getBoundingClientRect().bottom})));
    await page.screenshot({path:'.designfirst/runs/studio/final-setup-'+width+'.png'});
    await page.getByRole('button',{name:'Model manager',exact:true}).click();console.log('Model manager',width,await page.evaluate(()=>({overflow:document.documentElement.scrollWidth>innerWidth,modelRows:document.querySelectorAll('.model-entry').length})));
    if(width===390)await page.screenshot({path:'.designfirst/runs/studio/final-models-390.png'});
 }
}finally{await browser?.close();server.close();}
