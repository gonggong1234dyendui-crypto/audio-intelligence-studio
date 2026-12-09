import {open,capture,evalJS,close,send} from './browser.mjs';
const dir='.designfirst/runs/studio/';
for(const variant of ['form-first','readiness-first']){
await open(dir+variant+'.html',390,740);
await evalJS("document.querySelectorAll('input')[1].click();document.querySelector('select').value='WASM';document.querySelector('select').focus()");
console.log(variant,await evalJS("({modeNote:document.querySelector('output').textContent,backend:document.activeElement.value,buttonY:Math.round(document.querySelector('button').getBoundingClientRect().y),overflow:document.documentElement.scrollWidth>innerWidth})"));
await capture(dir+variant+'.png');
await evalJS("document.querySelector('button').click()");
console.log(await evalJS("document.querySelector('h1').textContent"));
}await close();
