export type AudioSnapshot = {
  bass: number;
  mid: number;
  treble: number;
  overall: number;
  beat: boolean;
};

export type MidiMessage = {
  type: "cc" | "noteOn" | "noteOff";
  channel: number;
  data1: number;
  data2: number;
  controlId: string;
  value: number;
};

export type VisualParams = {
  warp: number;
  feedback: number;
  glow: number;
  aberration: number;
  detail: number;
  intensity: number;
  pulse: number;
};

export type MidiSource = {
  type: "midi";
  control: string;
};

export type AudioSource = {
  type: "audio";
  band: "bass" | "mid" | "treble" | "overall";
};

export type MappingRule = {
  id: string;
  target: keyof VisualParams;
  source: MidiSource | AudioSource;
  min: number;
  max: number;
};
