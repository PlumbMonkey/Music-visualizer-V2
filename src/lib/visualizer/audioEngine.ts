import type { AudioSnapshot } from "@/lib/visualizer/types";

const FFT_SIZE = 2048;

export class AudioEngine {
  private context: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private source: MediaElementAudioSourceNode | MediaStreamAudioSourceNode | null = null;
  private frequencyData: Uint8Array | null = null;
  private stream: MediaStream | null = null;
  private audioElement: HTMLAudioElement | null = null;
  private lastBeatAt = 0;

  async initialize() {
    if (this.context && this.analyser) return;

    const AudioCtx = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) {
      throw new Error("Web Audio API is not supported in this browser.");
    }

    this.context = new AudioCtx();
    this.analyser = this.context.createAnalyser();
    this.analyser.fftSize = FFT_SIZE;
    this.analyser.smoothingTimeConstant = 0.84;
    this.frequencyData = new Uint8Array(this.analyser.frequencyBinCount);
  }

  async resume() {
    if (!this.context) return;
    if (this.context.state !== "running") {
      await this.context.resume();
    }
  }

  async useAudioFile(file: File) {
    if (!this.context || !this.analyser) throw new Error("Audio engine not initialized.");

    this.detachCurrentSource();

    const url = URL.createObjectURL(file);
    const element = new Audio(url);
    element.crossOrigin = "anonymous";
    element.loop = true;
    element.preload = "auto";

    this.audioElement = element;
    this.source = this.context.createMediaElementSource(element);
    this.source.connect(this.analyser);
    this.analyser.connect(this.context.destination);

    await element.play();
  }

  async useLiveInput() {
    if (!this.context || !this.analyser) throw new Error("Audio engine not initialized.");

    this.detachCurrentSource();

    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
    this.source = this.context.createMediaStreamSource(this.stream);
    this.source.connect(this.analyser);
  }

  getSnapshot(): AudioSnapshot {
    if (!this.analyser || !this.frequencyData) {
      return { bass: 0, mid: 0, treble: 0, overall: 0, beat: false };
    }

    this.analyser.getByteFrequencyData(this.frequencyData);

    const bass = this.averageRange(0, 0.08);
    const mid = this.averageRange(0.08, 0.34);
    const treble = this.averageRange(0.34, 1);
    const overall = (bass + mid + treble) / 3;

    const now = performance.now();
    const beat = bass > 0.62 && overall > 0.38 && now - this.lastBeatAt > 180;
    if (beat) this.lastBeatAt = now;

    return {
      bass,
      mid,
      treble,
      overall,
      beat,
    };
  }

  /** Returns the raw FFT byte data populated by the most recent getSnapshot() call.
   *  The array is 0–255 per bin; length = FFT_SIZE/2 = 1024.
   *  Returns null when the audio engine is not initialised or has no source. */
  getFFTData(): Uint8Array | null {
    return this.frequencyData ?? null;
  }

  dispose() {
    this.detachCurrentSource();
    void this.context?.close();
    this.context = null;
    this.analyser = null;
    this.frequencyData = null;
  }

  private detachCurrentSource() {
    this.source?.disconnect();
    this.source = null;

    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }

    if (this.audioElement) {
      this.audioElement.pause();
      if (this.audioElement.src.startsWith("blob:")) {
        URL.revokeObjectURL(this.audioElement.src);
      }
      this.audioElement.removeAttribute("src");
      this.audioElement.load();
      this.audioElement = null;
    }
  }

  private averageRange(startRatio: number, endRatio: number): number {
    if (!this.frequencyData) return 0;

    const start = Math.floor(this.frequencyData.length * startRatio);
    const end = Math.max(start + 1, Math.floor(this.frequencyData.length * endRatio));

    let sum = 0;
    for (let i = start; i < end; i += 1) {
      sum += this.frequencyData[i] ?? 0;
    }
    const avg = sum / (end - start);
    return Math.min(1, avg / 255);
  }
}
