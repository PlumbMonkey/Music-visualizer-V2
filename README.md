# plumbmonkey-site
Static website for Plumbmonkey Studio Services with a realtime visualizer app.

## Realtime Visualizer App

A live-performance visualizer is available at `/visualizer`.

### Features
- WebGL fractal renderer with warping, feedback, glow/bloom, chromatic aberration, and temporal trails.
- Web Audio FFT analysis split into bass/mid/treble with beat-triggered burst events.
- Web MIDI input (CC + note) for playable parameter control and dynamic remapping panel.
- Futuristic live-control UI for source input, palettes, and mapping controls.
- Preset workflow with auto-save to local storage and JSON import/export for live sets.
- Adaptive performance controls with FPS cap and dynamic internal resolution scaling.
- Lightweight telemetry hooks for runtime errors and periodic render performance sampling.
- Diagnostics drawer with recent telemetry inspection and telemetry JSON export.
- Safe auto-performance mode to step FPS caps under sustained frame-time pressure.
- Health warning banner when sustained frame pressure is detected, with one-click mitigation actions.
- Telemetry retention controls for max event count and max event age (hours).
- Performance Snapshot export containing current config, live metrics, and recent telemetry in one JSON.
- Snapshot import validator that previews compatibility and health notes without auto-applying settings.
- Snapshot schema metadata (`kind`, `version`, `signature`) with strict compatibility gates on import.
- Snapshot validation notes are severity-coded (`info`, `warn`, `error`) in diagnostics preview.

### Run locally
```bash
npm install
npm run dev
```
Open `http://localhost:3000/visualizer`.

### Usage
1. Click **Load Track** to analyze an audio file, or **Use Live Input** for microphone input.
2. Connect a MIDI controller and allow MIDI access in browser.
3. Edit mappings in the MIDI mapping panel using controls like `cc:1`, `cc:2`, etc.
4. Switch palettes live to transition visual mood during performance.
5. Export your current setup as a preset JSON and import it later on any machine/browser.

### Browser permissions
- **Audio** permission is required for microphone/live input.
- **MIDI** permission is required for hardware control.

For full-screen performance use browser fullscreen (`F11`) or package in an Electron shell if desktop distribution is needed.
