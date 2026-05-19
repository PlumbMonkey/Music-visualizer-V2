import type { MidiMessage } from "@/lib/visualizer/types";

type MidiMessageHandler = (message: MidiMessage) => void;
type MidiInputsHandler = (inputs: Array<{ id: string; name: string }>) => void;

export class MidiEngine {
  private midi: MIDIAccess | null = null;
  private listeners: MidiMessageHandler[] = [];
  private inputsListeners: MidiInputsHandler[] = [];

  async initialize() {
    if (!navigator.requestMIDIAccess) {
      return;
    }

    this.midi = await navigator.requestMIDIAccess({ sysex: false });
    this.attachListeners();

    this.midi.onstatechange = () => {
      this.attachListeners();
      this.emitInputs();
    };

    this.emitInputs();
  }

  listInputs(): Array<{ id: string; name: string }> {
    if (!this.midi) return [];
    return Array.from(this.midi.inputs.values()).map((input) => ({
      id: input.id,
      name: input.name ?? "Unknown MIDI input",
    }));
  }

  onMessage(handler: MidiMessageHandler) {
    this.listeners.push(handler);
  }

  onInputsChanged(handler: MidiInputsHandler) {
    this.inputsListeners.push(handler);
  }

  dispose() {
    if (!this.midi) return;
    for (const input of this.midi.inputs.values()) {
      input.onmidimessage = null;
    }
    this.midi.onstatechange = null;
    this.listeners = [];
    this.inputsListeners = [];
    this.midi = null;
  }

  private attachListeners() {
    if (!this.midi) return;
    for (const input of this.midi.inputs.values()) {
      input.onmidimessage = (event) => {
        if (!event.data) return;
        const parsed = this.parse(event.data);
        if (!parsed) return;
        for (const listener of this.listeners) {
          listener(parsed);
        }
      };
    }
  }

  private emitInputs() {
    const inputs = this.listInputs();
    for (const listener of this.inputsListeners) {
      listener(inputs);
    }
  }

  private parse(data: Uint8Array): MidiMessage | null {
    if (data.length < 3) return null;

    const status = data[0] >> 4;
    const channel = data[0] & 0x0f;
    const data1 = data[1];
    const data2 = data[2];

    if (status === 0x0b) {
      return {
        type: "cc",
        channel,
        data1,
        data2,
        controlId: `cc:${data1}`,
        value: data2 / 127,
      };
    }

    if (status === 0x09 && data2 > 0) {
      return {
        type: "noteOn",
        channel,
        data1,
        data2,
        controlId: `note:${data1}`,
        value: data2 / 127,
      };
    }

    if (status === 0x08 || (status === 0x09 && data2 === 0)) {
      return {
        type: "noteOff",
        channel,
        data1,
        data2,
        controlId: `note:${data1}`,
        value: 0,
      };
    }

    return null;
  }
}
