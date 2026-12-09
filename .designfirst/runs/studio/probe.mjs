import {open,capture,key,evalJS,close} from './browser.mjs';
const dir='.designfirst/runs/studio/';
await open(dir+'probe.html',400,650);
await key('Tab'); await key('Enter');
console.log(await evalJS('[document.title,document.activeElement.textContent,document.querySelector("output").textContent]'));
await capture(dir+'probe.png');await close();
