import {Resampler, SignalAnalyzer} from './dsp.js';
let resampler, analyzer;
self.onmessage = ({data}) => {
  if (data.drain) { self.postMessage({drained:true}); return; }
  if (data.rate) {
    resampler = new Resampler(data.rate);
    analyzer = new SignalAnalyzer(data.rate);
    return;
  }
  const signal = data.draw ? analyzer.measure(data.audio) : null;
  const pcm = resampler.process(data.audio);
  const transfer = [pcm.buffer];
  if (signal) transfer.push(signal.waveform.buffer, signal.spectrum.buffer);
  self.postMessage({pcm,signal}, transfer);
};
