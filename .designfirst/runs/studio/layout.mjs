import {open,capture,evalJS,close,pause} from './browser.mjs';
const d='.designfirst/runs/studio/';
for(const [w,h] of [[1440,930],[1024,768],[390,740],[320,640]]){
 await open('http://127.0.0.1:4219/',w,h);await pause(900);
 console.log(w,await evalJS("({doc:document.title,text:document.querySelector('#device-checks').textContent,body:document.body.scrollWidth,screen:innerWidth,primary:document.querySelector('#enter-studio').getBoundingClientRect().bottom,err:document.querySelector('vite-error-overlay')?.shadowRoot?.textContent?.slice(0,220)})"));
 await capture(d+'setup-'+w+'.png');
}
await close();
