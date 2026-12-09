/* A single signal frame originates in the signal worker. The spectrogram holds
   at most 256 measured slices and is reset at session boundaries. */
const histories = new WeakMap();
const WIDTH = 256;
const BINS = 120;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const frequencyAt = (fraction, top, low) => low * (top / low) ** fraction;
const labelHz = hz => hz >= 1000 ? (hz / 1000).toFixed(hz % 1000 ? 1 : 0) + 'k' : Math.round(hz).toString();
const ramp = [[27,34,30],[69,79,55],[133,112,60],[207,125,74],[247,192,127],[250,231,189]];
function colorAt(db) {
  const at = clamp((db + 90) / 90, 0, 1) * (ramp.length - 1);
  const a = ramp[Math.floor(at)], b = ramp[Math.ceil(at)];
  return a.map((n,i) => Math.round(n + (b[i] - n) * (at % 1)));
}
const colors = Array.from({length:91},(_,i)=>colorAt(i-90));
function updateHistory(canvas, data) {
  let history = histories.get(canvas);
  if (!history || history.rate !== data.sampleRate) {
    const plot = document.createElement('canvas');
    plot.width=WIDTH; plot.height=BINS;
    history={plot, ctx:plot.getContext('2d'), offset:0, rate:data.sampleRate, last:null};
    histories.set(canvas,history);
  }
  if (history.last === data) return history;
  history.last = data;
  const {ctx, plot} = history;
  if (!ctx || !data.spectrum?.length) return history;
  const strip = ctx.createImageData(1,BINS);
  const bottom=data.sampleRate/data.fftSize, top=data.sampleRate/2;
  for (let y=0;y<BINS;y++) {
    const lower=frequencyAt(1-(y+1)/BINS,top,bottom);
    const upper=frequencyAt(1-y/BINS,top,bottom);
    let peak=-90;
    const first=clamp(Math.floor(lower/bottom),0,data.spectrum.length-1);
    const last=clamp(Math.floor(upper/bottom),first,data.spectrum.length-1);
    for(let i=first;i<=last;i++) peak=Math.max(peak,data.spectrum[i]);
    const rgb=colors[clamp(Math.round(peak)+90,0,90)];
    strip.data.set([rgb[0],rgb[1],rgb[2],255],y*4);
  }
  if(history.offset===WIDTH) ctx.drawImage(plot,1,0,WIDTH-1,BINS,0,0,WIDTH-1,BINS);
  ctx.putImageData(strip,Math.min(WIDTH-1,history.offset),0);
  history.offset=Math.min(WIDTH,history.offset+1);
  return history;
}
function meter(ctx,x,y,h,db,peak) {
  ctx.fillStyle='#485046';ctx.fillRect(x,y,7,h);
  const value=clamp((db+60)/60,0,1);
  ctx.fillStyle=value>.96?'#ff8f63':'#a7c68e';
  ctx.fillRect(x,y+h*(1-value),7,h*value);
  const peakY=y+h*(1-clamp((peak+60)/60,0,1));
  ctx.fillStyle='#ffb47d';ctx.fillRect(x-1,peakY,9,2);
}
export function resetSignal(canvas) { if(canvas) histories.delete(canvas); }
export function drawSignal(canvas,data,mode='waveform') {
  if (!canvas || !canvas.clientWidth || !canvas.clientHeight) return;
  const w=canvas.clientWidth,h=canvas.clientHeight,ratio=Math.min(devicePixelRatio||1,2);
  const width=Math.round(w*ratio),height=Math.round(h*ratio);
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
  const ctx=canvas.getContext('2d'); if(!ctx) return;
  ctx.setTransform(ratio,0,0,ratio,0,0);
  ctx.fillStyle='#202725';ctx.fillRect(0,0,w,h);
  const x=37,y=10,plotW=w-61,plotH=h-38;
  if(plotW<20 || plotH<20) return;
  ctx.font='10px Consolas, monospace';ctx.lineWidth=1;
  const hist=data ? updateHistory(canvas,data) : null;
  if(!data) resetSignal(canvas);
  if(mode==='spectrogram' && hist) {
    ctx.imageSmoothingEnabled=false;
    const drawn=plotW*hist.offset/WIDTH;
    if(drawn>0) ctx.drawImage(hist.plot,0,0,hist.offset,BINS,x+plotW-drawn,y,drawn,plotH);
  }
  const top=(data?.sampleRate||0)/2,low=(data?.sampleRate||0)/(data?.fftSize||1);
  for(let i=0;i<=4;i++){
    const rel=i/4,yy=y+plotH*rel,xx=x+plotW*rel;
    ctx.strokeStyle=mode==='spectrogram'?'#c9cfbc25':'#495143';ctx.beginPath();ctx.moveTo(x,yy+.5);ctx.lineTo(x+plotW,yy+.5);ctx.moveTo(xx+.5,y);ctx.lineTo(xx+.5,y+plotH);ctx.stroke();
    const vertical=mode==='waveform'?(1-rel*2).toFixed(1):mode==='spectrum'?String(-Math.round(90*rel)):top>0?labelHz(frequencyAt(1-rel,top,low)):'';
    ctx.fillStyle='#b7c2ae';ctx.textAlign='right';ctx.fillText(vertical,x-6,yy+3);
    let horizontal='';
    if(mode==='waveform' && data) horizontal=Math.round(1000*data.fftSize/data.sampleRate*rel)+(i===4?' ms':'');
    if(mode==='spectrum' && data) horizontal=labelHz(frequencyAt(rel,top,low))+(i===4?' Hz':'');
    if(mode==='spectrogram' && i===4) horizontal='Recent frames';
    ctx.textAlign=i===0?'left':i===4?'right':'center';ctx.fillText(horizontal,xx,y+plotH+17);
  }
  if(!data){ctx.textAlign='center';ctx.fillStyle='#d5ddcc';ctx.fillText('Waiting for audio input',x+plotW/2,y+plotH*.5-7);return;}
  ctx.save();ctx.beginPath();ctx.rect(x,y,plotW,plotH);ctx.clip();
  ctx.strokeStyle='#f19b70';ctx.lineWidth=1.3;ctx.beginPath();
  if(mode==='waveform' && data.waveform?.length){
    const a=data.waveform,n=a.length/2;
    for(let i=0;i<n;i++){
      const xx=x+plotW*i/(n-1);
      const minY=y+plotH*(.5-.5*clamp(a[2*i],-1,1));
      const maxY=y+plotH*(.5-.5*clamp(a[2*i+1],-1,1));
      ctx.moveTo(xx,minY);ctx.lineTo(xx,Math.min(minY-.7,maxY));
      if(i<n-1){const nextY=y+plotH*(.5-.25*(a[2*i+2]+a[2*i+3]));ctx.moveTo(xx,(minY+maxY)/2);ctx.lineTo(x+plotW*(i+1)/(n-1),nextY);}
    }
  } else if(mode==='spectrum' && data.spectrum?.length){
    for(let i=1;i<data.spectrum.length;i++){
      const xx=x+plotW*Math.log(i)/Math.log(data.spectrum.length-1);
      const yy=y+plotH*clamp(-data.spectrum[i]/90,0,1);
      if(i===1)ctx.moveTo(xx,yy);else ctx.lineTo(xx,yy);
    }
  }
  ctx.stroke();ctx.restore();
  meter(ctx,w-11,y,plotH,data.rmsDb,data.peakDb);
  ctx.fillStyle='#b7c2ae';ctx.textAlign='right';ctx.fillText('dB',w-2,y+plotH+17);
}
