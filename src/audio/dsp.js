export const AI_RATE = 16000;
const FFT_SIZE = 2048;
const DB_FLOOR = -120;
const decibels = (value) => Math.max(DB_FLOOR, 20 * Math.log10(Math.max(value, 1e-8)));

// Integrate over each output sample interval, carrying partial intervals across packets.
export class Resampler {
  constructor(sourceRate, outputRate = AI_RATE) {
    this.width = sourceRate / outputRate;
    this.fill = 0;
    this.sum = 0;
  }
  process(input) {
    if (this.width === 1) return input;
    const output = new Float32Array(Math.ceil((this.fill + input.length) / this.width) + 1);
    let count = 0;
    for (const sample of input) {
      let left = 1;
      while (left > 1e-9) {
        const weight = Math.min(left, this.width - this.fill);
        this.sum += weight * sample;
        this.fill += weight;
        left -= weight;
        if (this.fill >= this.width - 1e-9) {
          output[count++] = this.sum / this.width;
          this.sum = this.fill = 0;
        }
      }
    }
    return output.subarray(0, count);
  }
}

function frequencySpectrum(samples) {
  const n = samples.length;
  const real = new Float64Array(n);
  const imaginary = new Float64Array(n);
  for (let i = 0, j = 0; i < n; i++) {
    real[j] = samples[i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)));
    let bit = n >> 1;
    while (bit && (j & bit)) { j ^= bit; bit >>= 1; }
    j ^= bit;
  }
  for (let width = 2; width <= n; width *= 2) {
    const half = width / 2;
    for (let j = 0; j < half; j++) {
      const angle = -2 * Math.PI * j / width;
      const cosine = Math.cos(angle), sine = Math.sin(angle);
      for (let i = j; i < n; i += width) {
        const k = i + half;
        const re = real[k] * cosine - imaginary[k] * sine;
        const im = real[k] * sine + imaginary[k] * cosine;
        real[k] = real[i] - re; imaginary[k] = imaginary[i] - im;
        real[i] += re; imaginary[i] += im;
      }
    }
  }
  return Float32Array.from(real.subarray(0, n / 2), (re, i) =>
    decibels(Math.hypot(re, imaginary[i]) * (i === 0 ? 2 : 4) / n));
}

function estimatePitch(input, rate, rmsDb) {
  if (rmsDb < -58) return null;
  // Difference function with cumulative mean normalization (YIN). A confidence
  // threshold rejects aperiodic input. Subsampling bounds the worker's cost.
  const step = Math.max(1, Math.floor(rate / 8000));
  const effectiveRate = rate / step;
  const low = Math.floor(effectiveRate / 500);
  const high = Math.min(Math.ceil(effectiveRate / 65), Math.floor(input.length / (step * 2)));
  const size = Math.min(320, Math.floor(input.length / step) - high);
  if (size < 70) return null;
  const values = new Float32Array(high + 1);
  let running = 0;
  for (let lag = 1; lag <= high; lag++) {
    let difference = 0;
    for (let i = 0; i < size; i++) {
      const delta = input[i * step] - input[(i + lag) * step];
      difference += delta * delta;
    }
    running += difference;
    values[lag] = running > 1e-8 ? difference * lag / running : 1;
    if (lag > low && values[lag - 1] < 0.15 && values[lag] > values[lag - 1]) {
      const mid = lag - 1;
      const offset = (values[mid - 1] - values[lag]) /
        (2 * (values[mid - 1] + values[lag] - 2 * values[mid]));
      return effectiveRate / (mid + (Number.isFinite(offset) ? offset : 0));
    }
  }
  return null;
}

export class SignalAnalyzer {
  constructor(rate) {
    this.rate = rate;
    this.window = new Float32Array(FFT_SIZE);
    this.history = [];
  }
  measure(input) {
    const n = input.length;
    if (n < FFT_SIZE) this.window.copyWithin(0, n);
    this.window.set(input.subarray(Math.max(0, n - FFT_SIZE)), Math.max(0, FFT_SIZE - n));
    let sum = 0, peak = 0, clipping = false;
    for (const value of input) {
      sum += value * value; peak = Math.max(peak, Math.abs(value));
      clipping ||= Math.abs(value) >= 0.999;
    }
    const rmsDb = decibels(Math.sqrt(sum / Math.max(1, n)));
    this.history.push(rmsDb);
    if (this.history.length > 120) this.history.shift();
    const history = [...this.history].sort((a,b) => a-b);
    // Lower decile of measured windows. Digital zeros give no usable noise floor.
    const floor = history[Math.floor(history.length * 0.10)];
    const noiseDb = history.length >= 12 && floor > -100 ? floor : null;
    // The measured RMS contains signal plus noise. Subtract the estimated noise
    // power before taking the ratio. A stationary input cannot identify both.
    const contrast=history[Math.floor((history.length-1)*0.9)]-floor;
    const powerRatio=noiseDb===null ? 0 : 10**((rmsDb-noiseDb)/10)-1;
    const snrDb=contrast>=3 && powerRatio>0.05 ? 10*Math.log10(powerRatio) : null;
    const spectrum = frequencySpectrum(this.window);
    const cutoffs = [160, 500, 2000, 5000, Infinity];
    const powers = [0, 0, 0, 0, 0];
    let total = 0, band = 0;
    for (let i = 1; i < spectrum.length; i++) {
      const hz = i * this.rate / FFT_SIZE;
      while (hz >= cutoffs[band]) band++;
      const power = 10 ** (spectrum[i] / 10);
      powers[band] += power; total += power;
    }
    // Peak-preserving reduction for rendering at typical viewport widths.
    const waveform = new Float32Array(512);
    for (let i = 0; i < waveform.length / 2; i++) {
      const chunk = this.window.subarray(i * 8, i * 8 + 8);
      let min = Infinity, max = -Infinity;
      for (const value of chunk) { min = Math.min(min, value); max = Math.max(max, value); }
      waveform[2*i] = min; waveform[2*i+1] = max;
    }
    return {waveform, spectrum, rmsDb, peakDb:decibels(peak), pitchHz:estimatePitch(this.window, this.rate, rmsDb),
      noiseDb, snrDb, clipping,
      silence:rmsDb < -58, sampleRate:this.rate, fftSize:FFT_SIZE,
      frequencyBands:powers.map(value => rmsDb > -105 ? value / total : 0)};
  }
}

export function concatPCM(pieces, total = pieces.reduce((length, piece) => length + piece.length, 0)) {
  const pcm = new Float32Array(total);
  let offset = 0;
  for (const piece of pieces) { pcm.set(piece, offset); offset += piece.length; }
  return pcm;
}
