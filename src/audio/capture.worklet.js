class CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.packet = new Float32Array(2048);
    this.filled = 0;
  }
  process(inputs) {
    const channels = inputs[0];
    if (!channels?.[0]) return true;
    for (let i = 0; i < channels[0].length; i++) {
      let sample = 0;
      for (const channel of channels) sample += channel[i];
      this.packet[this.filled++] = sample / channels.length;
      if (this.filled === this.packet.length) {
        this.port.postMessage(this.packet, [this.packet.buffer]);
        this.packet = new Float32Array(2048); this.filled = 0;
      }
    }
    return true;
  }
}
registerProcessor('local-pcm-capture', CaptureProcessor);
