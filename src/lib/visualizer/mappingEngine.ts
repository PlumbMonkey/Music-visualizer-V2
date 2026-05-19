import type { AudioSnapshot, MappingRule, MidiMessage, VisualParams } from "@/lib/visualizer/types";

const defaultRules: MappingRule[] = [
  { id: "a-overall-intensity", target: "intensity", source: { type: "audio", band: "overall" }, min: 0.35, max: 1.35 },
  { id: "a-bass-pulse", target: "pulse", source: { type: "audio", band: "bass" }, min: 0.0, max: 1.0 },
  { id: "a-mid-detail", target: "detail", source: { type: "audio", band: "mid" }, min: 1.2, max: 2.4 },
  { id: "cc1-warp", target: "warp", source: { type: "midi", control: "cc:1" }, min: 0.08, max: 2.4 },
  { id: "cc2-feedback", target: "feedback", source: { type: "midi", control: "cc:2" }, min: 0.2, max: 0.94 },
  { id: "cc3-glow", target: "glow", source: { type: "midi", control: "cc:3" }, min: 0.2, max: 1.4 },
  { id: "cc4-aberration", target: "aberration", source: { type: "midi", control: "cc:4" }, min: 0.0, max: 1.0 },
];

export class MappingEngine {
  private rules: MappingRule[] = [...defaultRules];
  private midiValues = new Map<string, number>();

  getRules() {
    return [...this.rules];
  }

  setRules(rules: MappingRule[]) {
    this.rules = [...rules];
  }

  updateMidi(message: MidiMessage) {
    this.midiValues.set(message.controlId, message.value);
  }

  updateFromAudio(snapshot: AudioSnapshot): VisualParams {
    const params: VisualParams = {
      warp: 1.2 + snapshot.mid * 1.2,
      feedback: 0.60,
      glow: 1.0 + snapshot.treble * 0.8,
      aberration: 0.2 + snapshot.overall * 0.2,
      detail: 1.8,
      intensity: 1.0 + snapshot.overall * 0.8,
      pulse: snapshot.bass,
    };

    for (const rule of this.rules) {
      let normalized: number;

      if (rule.source.type === "audio") {
        normalized = snapshot[rule.source.band];
      } else {
        const midiValue = this.midiValues.get(rule.source.control);
        if (midiValue === undefined) {
          // Keep existing audio-driven/default parameter until MIDI control is actually touched.
          continue;
        }
        normalized = midiValue;
      }

      const mapped = rule.min + (rule.max - rule.min) * normalized;
      params[rule.target] = mapped;
    }

    params.feedback = clamp(params.feedback, 0, 0.98);
    params.warp = clamp(params.warp, 0, 4);
    params.glow = clamp(params.glow, 0, 2.5);
    params.aberration = clamp(params.aberration, 0, 1.5);
    params.detail = clamp(params.detail, 0.5, 4);
    params.intensity = clamp(params.intensity, 0.1, 2.5);
    params.pulse = clamp(params.pulse, 0, 1);

    return params;
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}
