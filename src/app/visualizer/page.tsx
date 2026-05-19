"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AudioEngine } from "@/lib/visualizer/audioEngine";
import { MidiEngine } from "@/lib/visualizer/midiEngine";
import { MappingEngine } from "@/lib/visualizer/mappingEngine";
import { palettes } from "@/lib/visualizer/palette";
import { VisualEngine, DEFAULT_KALEIDO_CONFIG, type KaleidoscopeConfig, type RenderMode } from "@/lib/visualizer/visualEngine";
import type { MappingRule } from "@/lib/visualizer/types";
import styles from "./visualizer.module.css";

const PRESET_STORAGE_KEY = "visualizer-preset-v1";
const TELEMETRY_STORAGE_KEY = "visualizer-telemetry-v1";
const TELEMETRY_RETENTION_STORAGE_KEY = "visualizer-telemetry-retention-v1";

type PersistedPreset = {
  version: 1;
  paletteIndex: number;
  rules: MappingRule[];
};

type PerfConfig = {
  fpsCap: number;
  adaptiveResolution: boolean;
  autoPerformance: boolean;
};

type PerfStats = {
  fps: number;
  avgFrameMs: number;
  droppedFrames: number;
  resolutionScale: number;
  renderWidth: number;
  renderHeight: number;
};

type TelemetryEvent = {
  ts: string;
  type: "runtime-error" | "perf-sample";
  message?: string;
  fps?: number;
  avgFrameMs?: number;
  droppedFrames?: number;
  resolutionScale?: number;
  activeFpsCap?: number;
};

type TelemetryRetention = {
  maxEvents: number;
  maxAgeHours: number;
};

type PerformanceSnapshot = {
  schema: {
    kind: string;
    version: number;
    signature: string;
  };
  exportedAt: string;
  runtime: {
    running: boolean;
    runtimeErrorCount: number;
    latestRuntimeError: string | null;
  };
  perfConfig: PerfConfig;
  activeFpsCap: number;
  perfStats: PerfStats;
  telemetryRetention: TelemetryRetention;
  recentTelemetryEvents: TelemetryEvent[];
  visualSetup: {
    paletteIndex: number;
    paletteName: string;
    midiRuleCount: number;
    audioRuleCount: number;
  };
};

type SnapshotNote = {
  level: "info" | "warn" | "error";
  message: string;
};

type SnapshotImportPreview = {
  fileName: string;
  importedAt: string;
  exportedAt: string;
  runtimeErrorCount: number;
  activeFpsCap: number;
  avgFrameMs: number;
  eventCount: number;
  paletteName: string;
  schemaVersion: number;
  notes: SnapshotNote[];
  valid: boolean;
};

const AUTO_FPS_LEVELS = [60, 45, 30] as const;
const SNAPSHOT_SCHEMA_KIND = "visualizer.performance.snapshot";
const SNAPSHOT_SCHEMA_VERSION = 1;
const SNAPSHOT_SCHEMA_SIGNATURE = "neural-flux:v1";
const SNAPSHOT_TELEMETRY_LIMIT = 80;
const DEFAULT_TELEMETRY_RETENTION: TelemetryRetention = {
  maxEvents: 120,
  maxAgeHours: 24,
};

const validTargets = new Set(["warp", "feedback", "glow", "aberration", "detail", "intensity", "pulse"]);
const validBands = new Set(["bass", "mid", "treble", "overall"]);

export default function VisualizerApp() {
  const mountRef = useRef<HTMLDivElement>(null);
  const visualRef = useRef<VisualEngine | null>(null);
  const rafRef = useRef(0);
  const mountedRef = useRef(false);
  const lastUiCommitRef = useRef(0);
  const lastRenderTimeRef = useRef(0);
  const perfWindowRef = useRef({ start: 0, frames: 0, sumFrameMs: 0, droppedFrames: 0 });
  const lastPerfTelemetryAtRef = useRef(0);
  const perfPressureSecondsRef = useRef(0);
  const perfConfigRef = useRef<PerfConfig>({ fpsCap: 0, adaptiveResolution: true, autoPerformance: false });
  const telemetryRetentionRef = useRef<TelemetryRetention>(DEFAULT_TELEMETRY_RETENTION);
  const activeFpsCapRef = useRef(0);
  const autoCapIndexRef = useRef(0);
  const autoStressRef = useRef(0);
  const defaultRulesRef = useRef<MappingRule[]>([]);
  const importInputRef = useRef<HTMLInputElement>(null);
  const snapshotImportInputRef = useRef<HTMLInputElement>(null);
  const frameCountRef = useRef(0);
  const debugParamsRef = useRef({ warp: 0, feedback: 0, canvasW: 0, canvasH: 0 });
  const diagnosticsOpenRef = useRef(false);
  const kaleidoConfigRef = useRef<KaleidoscopeConfig>({ ...DEFAULT_KALEIDO_CONFIG });
  /** Tracks which kaleidoscope keys the user has manually adjusted.
   *  Any automated update (preset import, future MIDI binding, etc.) skips dirty keys
   *  so a manual slider position is never silently overridden. */
  const kaleidoDirtyRef = useRef<Set<keyof KaleidoscopeConfig>>(new Set());

  const [debugInfo, setDebugInfo] = useState<{ frames: number; warp: number; feedback: number; canvasW: number; canvasH: number } | null>(null);
  const [kaleidoConfig, setKaleidoConfig] = useState<KaleidoscopeConfig>({ ...DEFAULT_KALEIDO_CONFIG });
  const [renderMode, setRenderMode] = useState<RenderMode>("neural-strings");

  const [audioInfo, setAudioInfo] = useState({ bass: 0, mid: 0, treble: 0, overall: 0 });
  const [midiInputs, setMidiInputs] = useState<Array<{ id: string; name: string }>>([]);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [runtimeErrorCount, setRuntimeErrorCount] = useState(0);
  const [midiSupported, setMidiSupported] = useState<boolean | null>(null);
  const [rules, setRules] = useState<MappingRule[]>([]);
  const [perfConfig, setPerfConfig] = useState<PerfConfig>({ fpsCap: 0, adaptiveResolution: true, autoPerformance: false });
  const [activeFpsCap, setActiveFpsCap] = useState(0);
  const [telemetryEvents, setTelemetryEvents] = useState<TelemetryEvent[]>([]);
  const [telemetryRetention, setTelemetryRetention] = useState<TelemetryRetention>(DEFAULT_TELEMETRY_RETENTION);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [snapshotPreview, setSnapshotPreview] = useState<SnapshotImportPreview | null>(null);
  const [healthWarning, setHealthWarning] = useState<string | null>(null);
  const [perfStats, setPerfStats] = useState<PerfStats>({
    fps: 0,
    avgFrameMs: 0,
    droppedFrames: 0,
    resolutionScale: 1,
    renderWidth: 0,
    renderHeight: 0,
  });

  const engines = useMemo(() => {
    return {
      audio: new AudioEngine(),
      midi: new MidiEngine(),
      mapping: new MappingEngine(),
    };
  }, []);

  useEffect(() => {
    kaleidoConfigRef.current = kaleidoConfig;
    visualRef.current?.setKaleidoscopeConfig(kaleidoConfig);
  }, [kaleidoConfig]);

  useEffect(() => {
    visualRef.current?.setMode(renderMode);
  }, [renderMode]);

  useEffect(() => {
    perfConfigRef.current = perfConfig;
  }, [perfConfig]);

  useEffect(() => {
    telemetryRetentionRef.current = telemetryRetention;
  }, [telemetryRetention]);

  useEffect(() => {
    activeFpsCapRef.current = activeFpsCap;
  }, [activeFpsCap]);

  useEffect(() => {
    const storedRetention = loadTelemetryRetention();
    setTelemetryRetention(storedRetention);

    const events = readTelemetryEvents(storedRetention);
    setTelemetryEvents(events);
    setRuntimeErrorCount(events.filter((event) => event.type === "runtime-error").length);
  }, []);

  useEffect(() => {
    setMidiSupported(typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function");
  }, []);

  useEffect(() => {
    saveTelemetryRetention(telemetryRetention);
    const nextEvents = readTelemetryEvents(telemetryRetention);
    setTelemetryEvents(nextEvents);
    setRuntimeErrorCount(nextEvents.filter((event) => event.type === "runtime-error").length);
  }, [telemetryRetention]);

  useEffect(() => {
    if (perfConfig.autoPerformance) {
      autoCapIndexRef.current = nearestAutoCapIndex(perfConfig.fpsCap);
      autoStressRef.current = 0;
      setActiveFpsCap(AUTO_FPS_LEVELS[autoCapIndexRef.current]);
      return;
    }

    setActiveFpsCap(perfConfig.fpsCap);
    autoStressRef.current = 0;
  }, [perfConfig.autoPerformance, perfConfig.fpsCap]);

  useEffect(() => {
    const onRuntimeError = (message: string) => {
      setRuntimeError(message);
      setRuntimeErrorCount((count) => count + 1);
      const nextEvents = appendTelemetryEvent({
        ts: new Date().toISOString(),
        type: "runtime-error",
        message,
      }, telemetryRetentionRef.current);
      setTelemetryEvents(nextEvents);
    };

    const onError = (event: ErrorEvent) => {
      const message = event.error instanceof Error ? event.error.message : event.message || "Unknown runtime error";
      onRuntimeError(message);
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      const message = reason instanceof Error ? reason.message : String(reason ?? "Unhandled rejection");
      onRuntimeError(message);
    };

    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onUnhandledRejection);

    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const getMountSize = () => {
      const width = mountRef.current?.clientWidth ?? 0;
      const height = mountRef.current?.clientHeight ?? 0;
      return {
        width: Math.max(1, width || Math.floor(window.innerWidth * 0.65)),
        height: Math.max(1, height || Math.floor(window.innerHeight * 0.6)),
      };
    };

    const start = async () => {
      if (!mountRef.current) return;

      try {
        await engines.audio.initialize();
        try {
          await engines.audio.resume();
        } catch {
          // Browser autoplay policies can block resume until a user gesture.
        }

        try {
          await engines.midi.initialize();
          setMidiInputs(engines.midi.listInputs());
        } catch {
          // MIDI can be unavailable or permission-gated; visuals should still run.
        }

        const defaultRules = cloneRules(engines.mapping.getRules());
        defaultRulesRef.current = defaultRules;

        const restoredPreset = loadPresetFromStorage(defaultRules);
        const activePaletteIndex = clampIndex(restoredPreset?.paletteIndex ?? 0, palettes.length);
        const activeRules = cloneRules(restoredPreset?.rules ?? defaultRules);

        setPaletteIndex(activePaletteIndex);
        setRules(activeRules);
        engines.mapping.setRules(activeRules);

        engines.midi.onInputsChanged((inputs) => {
          if (!mountedRef.current) return;
          setMidiInputs(inputs);
        });

        engines.midi.onMessage((message) => {
          engines.mapping.updateMidi(message);
        });

        // StrictMode in dev double-invokes effects. If cleanup ran while we were
        // awaiting audio/MIDI init, bail out now before touching the DOM.
        if (!mountedRef.current || !mountRef.current) return;

        visualRef.current = new VisualEngine(mountRef.current, palettes[activePaletteIndex]);
        const initialSize = getMountSize();
        visualRef.current.resize(initialSize.width, initialSize.height);
        visualRef.current.setResolutionScale(0.85);
        const initialRenderSize = visualRef.current.getRenderSize();
        setPerfStats((prev) => ({
          ...prev,
          resolutionScale: visualRef.current?.getResolutionScale() ?? 1,
          renderWidth: initialRenderSize.width,
          renderHeight: initialRenderSize.height,
        }));

        const loop = (time: number) => {
          const activePerfConfig = perfConfigRef.current;
          const loopFpsCap = activePerfConfig.autoPerformance ? activeFpsCapRef.current : activePerfConfig.fpsCap;
          const frameGap = time - lastRenderTimeRef.current;
          const minFrameGap = loopFpsCap > 0 ? 1000 / loopFpsCap : 0;

          // Keep a small timing tolerance so 60fps monitors do not get over-throttled by tiny jitter.
          if (lastRenderTimeRef.current > 0 && minFrameGap > 0 && frameGap + 0.35 < minFrameGap) {
            perfWindowRef.current.droppedFrames += 1;
            rafRef.current = requestAnimationFrame(loop);
            return;
          }

          if (lastRenderTimeRef.current <= 0) {
            lastRenderTimeRef.current = time;
            perfWindowRef.current.start = time;
          }

          const effectiveDelta = Math.max(0.001, time - lastRenderTimeRef.current);
          lastRenderTimeRef.current = time;

          perfWindowRef.current.frames += 1;
          perfWindowRef.current.sumFrameMs += effectiveDelta;

          const snapshot = engines.audio.getSnapshot();
          const fftData  = engines.audio.getFFTData() ?? undefined;
          const params = engines.mapping.updateFromAudio(snapshot);

          frameCountRef.current += 1;
          const rs = visualRef.current?.getRenderSize() ?? { width: 0, height: 0 };
          debugParamsRef.current = { warp: params.warp, feedback: params.feedback, canvasW: rs.width, canvasH: rs.height };

          try {
            visualRef.current?.render(time * 0.001, params, snapshot.beat, fftData);
          } catch (caught) {
            const message = caught instanceof Error ? caught.message : "Visualizer render pipeline failed.";
            setError(message);
            setRunning(false);
            return;
          }

          if (time - perfWindowRef.current.start >= 1000) {
            const elapsed = Math.max(1, time - perfWindowRef.current.start);
            const fps = (perfWindowRef.current.frames * 1000) / elapsed;
            const avgFrameMs = perfWindowRef.current.sumFrameMs / Math.max(1, perfWindowRef.current.frames);
            const droppedFrames = perfWindowRef.current.droppedFrames;

            if (activePerfConfig.autoPerformance && loopFpsCap > 0) {
              const targetFrameMs = 1000 / loopFpsCap;
              if (avgFrameMs > targetFrameMs * 1.15) {
                autoStressRef.current += 1;
              } else if (avgFrameMs < targetFrameMs * 0.72) {
                autoStressRef.current -= 1;
              } else if (autoStressRef.current > 0) {
                autoStressRef.current -= 1;
              } else if (autoStressRef.current < 0) {
                autoStressRef.current += 1;
              }

              if (autoStressRef.current >= 3 && autoCapIndexRef.current < AUTO_FPS_LEVELS.length - 1) {
                autoCapIndexRef.current += 1;
                autoStressRef.current = 0;
                setActiveFpsCap(AUTO_FPS_LEVELS[autoCapIndexRef.current]);
              }

              if (autoStressRef.current <= -4 && autoCapIndexRef.current > 0) {
                autoCapIndexRef.current -= 1;
                autoStressRef.current = 0;
                setActiveFpsCap(AUTO_FPS_LEVELS[autoCapIndexRef.current]);
              }
            }

            const healthTargetFrameMs = loopFpsCap > 0 ? 1000 / loopFpsCap : 1000 / 60;
            const heavyFrameLoad = avgFrameMs > healthTargetFrameMs * 1.18;
            const lowFpsLoad = loopFpsCap > 0 ? fps < loopFpsCap * 0.72 : fps < 40;

            if (heavyFrameLoad || lowFpsLoad) {
              perfPressureSecondsRef.current += 1;
            } else if (perfPressureSecondsRef.current > 0) {
              perfPressureSecondsRef.current -= 1;
            }

            if (perfPressureSecondsRef.current >= 5) {
              setHealthWarning("Sustained frame pressure detected. Consider enabling Auto Performance or lowering target FPS.");
            } else if (perfPressureSecondsRef.current === 0) {
              setHealthWarning(null);
            }

            if (visualRef.current && activePerfConfig.adaptiveResolution) {
              const targetFrameMs = loopFpsCap > 0 ? 1000 / loopFpsCap : 1000 / 60;
              const currentScale = visualRef.current.getResolutionScale();
              let nextScale = currentScale;

              if (avgFrameMs > targetFrameMs * 1.2) {
                nextScale = Math.max(0.5, currentScale - 0.08);
              } else if (avgFrameMs < targetFrameMs * 0.75) {
                nextScale = Math.min(1, currentScale + 0.04);
              }

              if (Math.abs(nextScale - currentScale) >= 0.01) {
                visualRef.current.setResolutionScale(nextScale);
                const nextSize = getMountSize();
                visualRef.current.resize(nextSize.width, nextSize.height);
              }
            }

            const size = visualRef.current?.getRenderSize() ?? { width: 0, height: 0 };
            const scale = visualRef.current?.getResolutionScale() ?? 1;
            const nextStats: PerfStats = {
              fps,
              avgFrameMs,
              droppedFrames,
              resolutionScale: scale,
              renderWidth: size.width,
              renderHeight: size.height,
            };
            setPerfStats(nextStats);

            if (time - lastPerfTelemetryAtRef.current > 10000) {
              const nextEvents = appendTelemetryEvent({
                ts: new Date().toISOString(),
                type: "perf-sample",
                fps: Number(nextStats.fps.toFixed(1)),
                avgFrameMs: Number(nextStats.avgFrameMs.toFixed(2)),
                droppedFrames: nextStats.droppedFrames,
                resolutionScale: Number(nextStats.resolutionScale.toFixed(2)),
                activeFpsCap: loopFpsCap,
              }, telemetryRetentionRef.current);
              // Only push to React state when the panel is open to avoid expensive
              // list re-renders from the animation loop every 10 s.
              if (diagnosticsOpenRef.current) {
                setTelemetryEvents(nextEvents);
              }
              lastPerfTelemetryAtRef.current = time;
            }

            perfWindowRef.current.start = time;
            perfWindowRef.current.frames = 0;
            perfWindowRef.current.sumFrameMs = 0;
            perfWindowRef.current.droppedFrames = 0;
          }

          if (time - lastUiCommitRef.current > 83) {
            setAudioInfo({
              bass: snapshot.bass,
              mid: snapshot.mid,
              treble: snapshot.treble,
              overall: snapshot.overall,
            });
            setDebugInfo({
              frames: frameCountRef.current,
              warp: debugParamsRef.current.warp,
              feedback: debugParamsRef.current.feedback,
              canvasW: debugParamsRef.current.canvasW,
              canvasH: debugParamsRef.current.canvasH,
            });
            lastUiCommitRef.current = time;
          }

          rafRef.current = requestAnimationFrame(loop);
        };

        rafRef.current = requestAnimationFrame(loop);
        setRunning(true);
        setError(null);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not initialize graphics pipeline.");
      }
    };

    const onResize = () => {
      const nextSize = getMountSize();
      visualRef.current?.resize(nextSize.width, nextSize.height);
    };

    start();
    window.addEventListener("resize", onResize);

    return () => {
      mountedRef.current = false;
      cancelAnimationFrame(rafRef.current);
      lastRenderTimeRef.current = 0;
      perfPressureSecondsRef.current = 0;
      window.removeEventListener("resize", onResize);
      visualRef.current?.dispose();
      visualRef.current = null;
      engines.audio.dispose();
      engines.midi.dispose();
    };
  }, [engines]);

  useEffect(() => {
    visualRef.current?.setPalette(palettes[paletteIndex]);
  }, [paletteIndex]);

  useEffect(() => {
    if (!rules.length) return;
    savePresetToStorage({
      version: 1,
      paletteIndex: clampIndex(paletteIndex, palettes.length),
      rules,
    });
  }, [paletteIndex, rules]);

  const setRuleControl = (ruleId: string, control: string) => {
    const normalized = control.trim().toLowerCase();
    const nextRules = rules.map((rule) => {
      if (rule.id !== ruleId || rule.source.type !== "midi") return rule;
      return { ...rule, source: { ...rule.source, control: normalized } };
    });
    setRules(nextRules);
    engines.mapping.setRules(nextRules);
  };

  const handleAudioFile = async (file: File | null) => {
    if (!file) return;
    try {
      await engines.audio.useAudioFile(file);
      await engines.audio.resume();
      setError(null);
    } catch {
      setError("Failed to decode file. Please use MP3/WAV audio.");
    }
  };

  const handleLiveInput = async () => {
    try {
      await engines.audio.useLiveInput();
      await engines.audio.resume();
      setError(null);
    } catch {
      setError("Microphone permission denied or unavailable.");
    }
  };

  const handleExportPreset = () => {
    try {
      const payload: PersistedPreset = {
        version: 1,
        paletteIndex: clampIndex(paletteIndex, palettes.length),
        rules,
      };

      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `visualizer-preset-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setError(null);
    } catch {
      setError("Failed to export preset file.");
    }
  };

  const handleImportPreset = async (file: File | null) => {
    if (!file) return;

    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      const imported = parsePreset(parsed);

      const nextPalette = clampIndex(imported.paletteIndex, palettes.length);
      const nextRules = cloneRules(imported.rules);

      setPaletteIndex(nextPalette);
      setRules(nextRules);
      engines.mapping.setRules(nextRules);
      savePresetToStorage({ version: 1, paletteIndex: nextPalette, rules: nextRules });
      setError(null);
    } catch {
      setError("Preset file is invalid. Please import a visualizer preset JSON.");
    } finally {
      if (importInputRef.current) {
        importInputRef.current.value = "";
      }
    }
  };

  const handleResetPreset = () => {
    // Clear dirty flags so the kaleido sliders return to defaults
    kaleidoDirtyRef.current.clear();
    setKaleidoConfig({ ...DEFAULT_KALEIDO_CONFIG });
    const defaults = cloneRules(defaultRulesRef.current);
    const basePalette = 0;
    setPaletteIndex(basePalette);
    setRules(defaults);
    engines.mapping.setRules(defaults);
    savePresetToStorage({ version: 1, paletteIndex: basePalette, rules: defaults });
    setError(null);
  };

  /** Update a kaleidoscope config key and mark it as user-touched.
   *  Dirty keys are protected from being silently overwritten by automated updates
   *  (e.g., future preset import or RAF-loop-driven config changes). */
  const setKaleidoKey = useCallback(<K extends keyof KaleidoscopeConfig>(key: K, value: KaleidoscopeConfig[K]) => {
    kaleidoDirtyRef.current.add(key);
    setKaleidoConfig((c) => ({ ...c, [key]: value }));
  }, []);

  const handleClearTelemetry = () => {
    clearTelemetryEvents();
    setTelemetryEvents([]);
    setRuntimeError(null);
    setRuntimeErrorCount(0);
  };

  const handleEnableAutoPerformance = () => {
    setPerfConfig((current) => ({
      ...current,
      autoPerformance: true,
      fpsCap: current.fpsCap > 0 ? current.fpsCap : 60,
    }));
    setHealthWarning(null);
  };

  const handleLowerFpsCap = () => {
    setPerfConfig((current) => {
      const currentCap = current.fpsCap > 0 ? current.fpsCap : 60;
      const idx = AUTO_FPS_LEVELS.findIndex((value) => value === currentCap);
      const nextCap = idx >= 0 && idx < AUTO_FPS_LEVELS.length - 1 ? AUTO_FPS_LEVELS[idx + 1] : 30;
      return {
        ...current,
        autoPerformance: false,
        fpsCap: nextCap,
      };
    });
    setHealthWarning(null);
  };

  const handleEnableAdaptiveResolution = () => {
    setPerfConfig((current) => ({
      ...current,
      adaptiveResolution: true,
    }));
    setHealthWarning(null);
  };

  const handleExportTelemetry = () => {
    try {
      const payload = {
        exportedAt: new Date().toISOString(),
        retention: telemetryRetention,
        events: telemetryEvents,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `visualizer-telemetry-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setError(null);
    } catch {
      setError("Failed to export telemetry file.");
    }
  };

  const handleImportSnapshot = async (file: File | null) => {
    if (!file) return;

    try {
      const raw = await file.text();
      const parsed = JSON.parse(raw) as unknown;
      const report = validateSnapshotPayload(parsed, file.name);
      setSnapshotPreview(report);
      setError(null);
    } catch {
      setSnapshotPreview({
        fileName: file.name,
        importedAt: new Date().toISOString(),
        exportedAt: "unknown",
        runtimeErrorCount: 0,
        activeFpsCap: 0,
        avgFrameMs: 0,
        eventCount: 0,
        paletteName: "unknown",
        schemaVersion: -1,
        notes: [{ level: "error", message: "Invalid snapshot format. Expected a JSON exported from this visualizer diagnostics panel." }],
        valid: false,
      });
    } finally {
      if (snapshotImportInputRef.current) {
        snapshotImportInputRef.current.value = "";
      }
    }
  };

  const handleClearSnapshotPreview = () => {
    setSnapshotPreview(null);
  };

  const handleExportPerformanceSnapshot = () => {
    try {
      const snapshot: PerformanceSnapshot = {
        schema: {
          kind: SNAPSHOT_SCHEMA_KIND,
          version: SNAPSHOT_SCHEMA_VERSION,
          signature: SNAPSHOT_SCHEMA_SIGNATURE,
        },
        exportedAt: new Date().toISOString(),
        runtime: {
          running,
          runtimeErrorCount,
          latestRuntimeError: runtimeError,
        },
        perfConfig,
        activeFpsCap,
        perfStats,
        telemetryRetention,
        recentTelemetryEvents: telemetryEvents.slice(-SNAPSHOT_TELEMETRY_LIMIT),
        visualSetup: {
          paletteIndex,
          paletteName: palettes[paletteIndex]?.name ?? "Unknown",
          midiRuleCount: rules.filter((rule) => rule.source.type === "midi").length,
          audioRuleCount: rules.filter((rule) => rule.source.type === "audio").length,
        },
      };

      const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `visualizer-performance-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setError(null);
    } catch {
      setError("Failed to export performance snapshot file.");
    }
  };

  return (
    <div className={styles.root}>
      <div className={styles.canvasWrap} ref={mountRef}>
        {debugInfo !== null && (
          <div style={{ position: "absolute", top: 8, left: 8, zIndex: 10, color: "#0f0", fontFamily: "monospace", fontSize: 12, background: "rgba(0,0,0,0.6)", padding: "4px 8px", borderRadius: 4, lineHeight: 1.6, pointerEvents: "none" }}>
            <div>frames: {debugInfo.frames}</div>
            <div>canvas: {debugInfo.canvasW}×{debugInfo.canvasH}</div>
            <div>warp: {debugInfo.warp.toFixed(3)}</div>
            <div>feedback: {debugInfo.feedback.toFixed(3)}</div>
          </div>
        )}
      </div>

      <aside className={styles.panel}>
        <h1>Neural Flux Visualizer</h1>
        <p className={styles.subhead}>Live fractal instrument with audio + MIDI control.</p>

        {healthWarning && (
          <div className={styles.healthBanner}>
            <p>{healthWarning}</p>
            <div className={styles.row}>
              <button onClick={handleEnableAutoPerformance}>Enable Auto Mode</button>
              <button onClick={handleLowerFpsCap}>Lower FPS Target</button>
              <button onClick={handleEnableAdaptiveResolution}>Enable Adaptive Resolution</button>
            </div>
          </div>
        )}

        {error && <p className={styles.error}>{error}</p>}

        <section className={styles.group}>
          <h2>Audio Input</h2>
          <div className={styles.row}>
            <label className={styles.fileLabel}>
              Load Track
              <input type="file" accept="audio/*" onChange={(event) => handleAudioFile(event.target.files?.[0] ?? null)} />
            </label>
            <button onClick={handleLiveInput}>Use Live Input</button>
          </div>
          <div className={styles.meters}>
            {Object.entries(audioInfo).map(([key, value]) => (
              <div key={key}>
                <label>{key}</label>
                <progress max={1} value={value} />
              </div>
            ))}
          </div>
        </section>

        <section className={styles.group}>
          <h2>Palette</h2>
          <select value={paletteIndex} onChange={(event) => setPaletteIndex(Number(event.target.value))}>
            {palettes.map((palette, index) => (
              <option key={palette.name} value={index}>
                {palette.name}
              </option>
            ))}
          </select>
        </section>

        <section className={styles.group}>
          <h2>Visualization Mode</h2>
          <select
            value={renderMode}
            onChange={(event) => setRenderMode(event.target.value as RenderMode)}
          >
            <option value="neural-strings">Neural Strings</option>
            <option value="geometric-pulse">Geometric Pulse</option>
            <option value="fractal-warp">Fractal Warp</option>
            <option value="firefly-nebula">Firefly Nebula</option>
          </select>
        </section>

        <section className={styles.group}>
          <h2>Kaleidoscope</h2>
          <div className={styles.sliderGrid}>
            <label className={styles.sliderLabel}>
              <span>Trail Intensity</span>
              <span className={styles.sliderValue}>{kaleidoConfig.trailIntensity.toFixed(2)}</span>
              <input
                type="range" min={0.01} max={0.2} step={0.01}
                value={kaleidoConfig.trailIntensity}
                onChange={(e) => setKaleidoKey("trailIntensity", Number(e.target.value))}
              />
            </label>
            <label className={styles.sliderLabel}>
              <span>Segments</span>
              <span className={styles.sliderValue}>{kaleidoConfig.segments}</span>
              <input
                type="range" min={2} max={12} step={2}
                value={kaleidoConfig.segments}
                onChange={(e) => setKaleidoKey("segments", Number(e.target.value))}
              />
            </label>
            <label className={styles.sliderLabel}>
              <span>Audio Sensitivity</span>
              <span className={styles.sliderValue}>{kaleidoConfig.audioSensitivity.toFixed(1)}</span>
              <input
                type="range" min={0.5} max={4} step={0.1}
                value={kaleidoConfig.audioSensitivity}
                onChange={(e) => setKaleidoKey("audioSensitivity", Number(e.target.value))}
              />
            </label>
            <label className={styles.sliderLabel}>
              <span>Color Shift</span>
              <span className={styles.sliderValue}>{kaleidoConfig.colorSpeed.toFixed(1)}</span>
              <input
                type="range" min={0.1} max={4} step={0.1}
                value={kaleidoConfig.colorSpeed}
                onChange={(e) => setKaleidoKey("colorSpeed", Number(e.target.value))}
              />
            </label>
            <label className={styles.sliderLabel}>
              <span>Rotation Speed</span>
              <span className={styles.sliderValue}>{(kaleidoConfig.rotSpeed ?? 1).toFixed(1)}</span>
              <input
                type="range" min={0} max={4} step={0.1}
                value={kaleidoConfig.rotSpeed ?? 1}
                onChange={(e) => setKaleidoKey("rotSpeed", Number(e.target.value))}
              />
            </label>
            <label className={styles.sliderLabel}>
              <span>Beat Shake</span>
              <span className={styles.sliderValue}>{(kaleidoConfig.shakeIntensity ?? 1).toFixed(1)}</span>
              <input
                type="range" min={0} max={5} step={0.1}
                value={kaleidoConfig.shakeIntensity ?? 1}
                onChange={(e) => setKaleidoKey("shakeIntensity", Number(e.target.value))}
              />
            </label>
            {renderMode === "firefly-nebula" && (
              <div id="fireflyControls" className={styles.fireflyControls}>
                <p className={styles.fireflyControlsLabel}>Firefly Physics</p>
                <label className={styles.sliderLabel}>
                  <span>Population</span>
                  <span className={styles.sliderValue}>{kaleidoConfig.fireflyCount ?? 60}</span>
                  <input
                    type="range" min={10} max={200} step={5}
                    value={kaleidoConfig.fireflyCount ?? 60}
                    onChange={(e) => setKaleidoKey("fireflyCount", Number(e.target.value))}
                  />
                </label>
                <label className={styles.sliderLabel}>
                  <span>Chaos</span>
                  <span className={styles.sliderValue}>{(kaleidoConfig.fireflyChaosFactor ?? 0.5).toFixed(1)}</span>
                  <input
                    type="range" min={0} max={2} step={0.1}
                    value={kaleidoConfig.fireflyChaosFactor ?? 0.5}
                    onChange={(e) => setKaleidoKey("fireflyChaosFactor", Number(e.target.value))}
                  />
                </label>
                <label className={styles.sliderLabel}>
                  <span>Gravity</span>
                  <span className={styles.sliderValue}>{(kaleidoConfig.fireflyGravity ?? 0.3).toFixed(2)}</span>
                  <input
                    type="range" min={0} max={2} step={0.05}
                    value={kaleidoConfig.fireflyGravity ?? 0.3}
                    onChange={(e) => setKaleidoKey("fireflyGravity", Number(e.target.value))}
                  />
                </label>
                <label className={styles.sliderLabel}>
                  <span>Bounciness</span>
                  <span className={styles.sliderValue}>{(kaleidoConfig.fireflyBounciness ?? 0.72).toFixed(2)}</span>
                  <input
                    type="range" min={0} max={1} step={0.05}
                    value={kaleidoConfig.fireflyBounciness ?? 0.72}
                    onChange={(e) => setKaleidoKey("fireflyBounciness", Number(e.target.value))}
                  />
                </label>
              </div>
            )}
          </div>
        </section>

        <section className={styles.group}>
          <h2>Presets</h2>
          <div className={styles.row}>
            <button onClick={handleExportPreset}>Export Preset</button>
            <label className={styles.fileLabel}>
              Import Preset
              <input
                ref={importInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(event) => handleImportPreset(event.target.files?.[0] ?? null)}
              />
            </label>
            <button onClick={handleResetPreset}>Reset Defaults</button>
          </div>
        </section>

        <section className={styles.group}>
          <h2>MIDI Devices</h2>
          {!midiSupported && <p className={styles.error}>Web MIDI is not supported in this browser.</p>}
          <ul className={styles.deviceList}>
            {midiInputs.length > 0 ? midiInputs.map((input) => <li key={input.id}>{input.name}</li>) : <li>No devices detected yet.</li>}
          </ul>
        </section>

        <section className={styles.group}>
          <h2>Mapping Panel</h2>
          <div className={styles.mappingList}>
            {rules
              .filter((rule) => rule.source.type === "midi")
              .map((rule) => (
                <label key={rule.id}>
                  {rule.target}
                  <input
                    type="text"
                    value={rule.source.type === "midi" ? rule.source.control : ""}
                    onChange={(event) => setRuleControl(rule.id, event.target.value)}
                    placeholder={rule.source.type === "midi" ? rule.source.control : "cc:N"}
                  />
                </label>
              ))}
          </div>
        </section>

        <section className={styles.group}>
          <h2>Performance</h2>
          <div className={styles.row}>
            <label className={styles.controlLabel}>
              FPS Cap
              <select
                value={perfConfig.fpsCap}
                onChange={(event) =>
                  setPerfConfig((current) => ({
                    ...current,
                    fpsCap: Number(event.target.value),
                  }))
                }
                disabled={perfConfig.autoPerformance}
              >
                <option value={0}>Uncapped</option>
                <option value={60}>60</option>
                <option value={45}>45</option>
                <option value={30}>30</option>
              </select>
            </label>

            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                checked={perfConfig.autoPerformance}
                onChange={(event) =>
                  setPerfConfig((current) => ({
                    ...current,
                    autoPerformance: event.target.checked,
                  }))
                }
              />
              Auto Performance
            </label>

            <label className={styles.toggleLabel}>
              <input
                type="checkbox"
                checked={perfConfig.adaptiveResolution}
                onChange={(event) =>
                  setPerfConfig((current) => ({
                    ...current,
                    adaptiveResolution: event.target.checked,
                  }))
                }
              />
              Adaptive Resolution
            </label>
          </div>
          <div className={styles.metricsGrid}>
            <p>FPS: {perfStats.fps.toFixed(1)}</p>
            <p>Frame: {perfStats.avgFrameMs.toFixed(2)}ms</p>
            <p>Dropped: {perfStats.droppedFrames}</p>
            <p>Scale: {(perfStats.resolutionScale * 100).toFixed(0)}%</p>
            <p>Active Cap: {activeFpsCap > 0 ? `${activeFpsCap} FPS` : "Uncapped"}</p>
            <p>
              Render: {perfStats.renderWidth}x{perfStats.renderHeight}
            </p>
          </div>
        </section>

        <section className={styles.group}>
          <h2>Telemetry</h2>
          <p className={styles.telemetryLine}>Runtime errors: {runtimeErrorCount}</p>
          {runtimeError && <p className={styles.error}>{runtimeError}</p>}
          <div className={styles.row}>
            <button onClick={() => {
              setDiagnosticsOpen((open) => {
                const next = !open;
                diagnosticsOpenRef.current = next;
                if (next) {
                  // Refresh telemetry events from storage when panel opens
                  const fresh = readTelemetryEvents(telemetryRetentionRef.current);
                  setTelemetryEvents(fresh);
                }
                return next;
              });
            }}>{diagnosticsOpen ? "Hide Diagnostics" : "Open Diagnostics"}</button>
            <button onClick={handleExportTelemetry} disabled={telemetryEvents.length === 0}>
              Export Telemetry
            </button>
            <button onClick={handleExportPerformanceSnapshot}>Export Snapshot</button>
            <label className={styles.fileLabel}>
              Import Snapshot
              <input
                ref={snapshotImportInputRef}
                type="file"
                accept="application/json,.json"
                onChange={(event) => handleImportSnapshot(event.target.files?.[0] ?? null)}
              />
            </label>
            <button onClick={handleClearTelemetry}>Clear Telemetry</button>
          </div>

          {diagnosticsOpen && (
            <div className={styles.diagnosticsPanel}>
              <p className={styles.telemetryLine}>Recent events: {telemetryEvents.length}</p>
              <div className={styles.retentionRow}>
                <label className={styles.controlLabel}>
                  Max Events
                  <select
                    value={telemetryRetention.maxEvents}
                    onChange={(event) =>
                      setTelemetryRetention((current) => ({
                        ...current,
                        maxEvents: Number(event.target.value),
                      }))
                    }
                  >
                    <option value={50}>50</option>
                    <option value={120}>120</option>
                    <option value={250}>250</option>
                    <option value={500}>500</option>
                  </select>
                </label>

                <label className={styles.controlLabel}>
                  Max Age
                  <select
                    value={telemetryRetention.maxAgeHours}
                    onChange={(event) =>
                      setTelemetryRetention((current) => ({
                        ...current,
                        maxAgeHours: Number(event.target.value),
                      }))
                    }
                  >
                    <option value={1}>1h</option>
                    <option value={6}>6h</option>
                    <option value={24}>24h</option>
                    <option value={72}>72h</option>
                    <option value={168}>7d</option>
                  </select>
                </label>
              </div>

              <div className={styles.telemetryLog}>
                {telemetryEvents.length === 0 ? (
                  <p>No telemetry events yet.</p>
                ) : (
                  telemetryEvents
                    .slice(-20)
                    .reverse()
                    .map((event) => (
                      <p key={`${event.ts}-${event.type}-${event.message ?? ""}`}>
                        [{new Date(event.ts).toLocaleTimeString()}] {event.type}
                        {event.type === "runtime-error" && event.message ? `: ${event.message}` : ""}
                        {event.type === "perf-sample"
                          ? `: fps ${event.fps ?? 0}, frame ${event.avgFrameMs ?? 0}ms, dropped ${event.droppedFrames ?? 0}, cap ${event.activeFpsCap ?? 0}`
                          : ""}
                      </p>
                    ))
                )}
              </div>

              {snapshotPreview && (
                <div className={styles.snapshotPreview}>
                  <p className={styles.telemetryLine}>
                    Snapshot Check: {snapshotPreview.valid ? "Valid" : "Invalid"} ({snapshotPreview.fileName})
                  </p>
                  <p>Schema Version: {snapshotPreview.schemaVersion}</p>
                  <p>Exported: {snapshotPreview.exportedAt}</p>
                  <p>Palette: {snapshotPreview.paletteName}</p>
                  <p>
                    Runtime Errors: {snapshotPreview.runtimeErrorCount}, Active Cap: {snapshotPreview.activeFpsCap || "uncapped"}, Avg Frame: {snapshotPreview.avgFrameMs.toFixed(2)}ms
                  </p>
                  <p>Telemetry Events: {snapshotPreview.eventCount}</p>
                  <div className={styles.snapshotNotes}>
                    {snapshotPreview.notes.map((note) => (
                      <p key={`${note.level}-${note.message}`} className={styles[`snapshotNote${capitalize(note.level)}`]}>
                        [{note.level.toUpperCase()}] {note.message}
                      </p>
                    ))}
                  </div>
                  <button onClick={handleClearSnapshotPreview}>Clear Snapshot Preview</button>
                </div>
              )}
            </div>
          )}
        </section>

        <section className={styles.group}>
          <p className={styles.status}>{running ? "Running @ realtime" : "Initializing..."}</p>
        </section>
      </aside>
    </div>
  );
}

function cloneRules(rules: MappingRule[]): MappingRule[] {
  return rules.map((rule) => ({
    ...rule,
    source: { ...rule.source },
  }));
}

function clampIndex(value: number, length: number) {
  if (!Number.isFinite(value) || length <= 0) return 0;
  return Math.max(0, Math.min(length - 1, Math.floor(value)));
}

function savePresetToStorage(preset: PersistedPreset) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(preset));
  } catch {
    // Ignore storage write failures.
  }
}

function loadPresetFromStorage(defaultRules: MappingRule[]): PersistedPreset | null {
  if (typeof window === "undefined") return null;

  try {
    const raw = window.localStorage.getItem(PRESET_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const preset = parsePreset(parsed);

    const fallback = defaultRules.filter((rule) => rule.source.type === "audio");
    const importedAudio = preset.rules.filter((rule) => rule.source.type === "audio");
    if (importedAudio.length === 0 && fallback.length > 0) {
      preset.rules = [...preset.rules, ...cloneRules(fallback)];
    }

    return preset;
  } catch {
    return null;
  }
}

function parsePreset(value: unknown): PersistedPreset {
  if (!value || typeof value !== "object") {
    throw new Error("Invalid preset format");
  }

  const maybe = value as Partial<PersistedPreset>;
  const paletteIndex = Number(maybe.paletteIndex);

  if (!Array.isArray(maybe.rules) || !Number.isFinite(paletteIndex)) {
    throw new Error("Invalid preset shape");
  }

  const rules = maybe.rules.map(parseRule);
  return {
    version: 1,
    paletteIndex,
    rules,
  };
}

function parseRule(rule: unknown): MappingRule {
  if (!rule || typeof rule !== "object") {
    throw new Error("Invalid rule");
  }

  const candidate = rule as Partial<MappingRule>;
  const id = String(candidate.id ?? "");
  const target = String(candidate.target ?? "");
  const min = Number(candidate.min);
  const max = Number(candidate.max);

  if (!id || !validTargets.has(target) || !Number.isFinite(min) || !Number.isFinite(max)) {
    throw new Error("Invalid rule properties");
  }

  const source = candidate.source;
  if (!source || typeof source !== "object" || !("type" in source)) {
    throw new Error("Invalid source");
  }

  if (source.type === "midi") {
    const control = String((source as { control?: unknown }).control ?? "").trim().toLowerCase();
    if (!control) {
      throw new Error("Invalid midi source");
    }

    return {
      id,
      target: target as MappingRule["target"],
      source: {
        type: "midi",
        control,
      },
      min,
      max,
    };
  }

  if (source.type === "audio") {
    const band = String((source as { band?: unknown }).band ?? "");
    if (!validBands.has(band)) {
      throw new Error("Invalid audio source");
    }

    return {
      id,
      target: target as MappingRule["target"],
      source: {
        type: "audio",
        band: band as "bass" | "mid" | "treble" | "overall",
      },
      min,
      max,
    };
  }

  throw new Error("Unknown source type");
}

function appendTelemetryEvent(event: TelemetryEvent, retention: TelemetryRetention): TelemetryEvent[] {
  if (typeof window === "undefined") return [];

  try {
    const events = readTelemetryEvents(retention);
    events.push(event);
    const trimmed = pruneTelemetryEvents(events, retention);
    window.localStorage.setItem(TELEMETRY_STORAGE_KEY, JSON.stringify(trimmed));
    return trimmed;
  } catch {
    return [];
  }
}

function clearTelemetryEvents() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(TELEMETRY_STORAGE_KEY);
  } catch {
    // Ignore telemetry storage errors.
  }
}

function isTelemetryEvent(value: unknown): value is TelemetryEvent {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<TelemetryEvent>;
  return typeof candidate.ts === "string" && (candidate.type === "runtime-error" || candidate.type === "perf-sample");
}

function readTelemetryEvents(retention: TelemetryRetention): TelemetryEvent[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(TELEMETRY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const normalized = parsed.filter(isTelemetryEvent);
    const pruned = pruneTelemetryEvents(normalized, retention);

    if (pruned.length !== normalized.length) {
      window.localStorage.setItem(TELEMETRY_STORAGE_KEY, JSON.stringify(pruned));
    }

    return pruned;
  } catch {
    return [];
  }
}

function pruneTelemetryEvents(events: TelemetryEvent[], retention: TelemetryRetention): TelemetryEvent[] {
  const maxEvents = clampInt(retention.maxEvents, 1, 1000);
  const maxAgeHours = clampInt(retention.maxAgeHours, 1, 24 * 30);
  const cutoff = Date.now() - maxAgeHours * 60 * 60 * 1000;

  const byAge = events.filter((event) => {
    const parsed = Date.parse(event.ts);
    return Number.isFinite(parsed) && parsed >= cutoff;
  });

  return byAge.slice(-maxEvents);
}

function saveTelemetryRetention(retention: TelemetryRetention) {
  if (typeof window === "undefined") return;

  const sanitized: TelemetryRetention = {
    maxEvents: clampInt(retention.maxEvents, 1, 1000),
    maxAgeHours: clampInt(retention.maxAgeHours, 1, 24 * 30),
  };

  try {
    window.localStorage.setItem(TELEMETRY_RETENTION_STORAGE_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore retention storage errors.
  }
}

function loadTelemetryRetention(): TelemetryRetention {
  if (typeof window === "undefined") return DEFAULT_TELEMETRY_RETENTION;

  try {
    const raw = window.localStorage.getItem(TELEMETRY_RETENTION_STORAGE_KEY);
    if (!raw) return DEFAULT_TELEMETRY_RETENTION;
    const parsed = JSON.parse(raw) as Partial<TelemetryRetention>;
    return {
      maxEvents: clampInt(Number(parsed.maxEvents), 1, 1000),
      maxAgeHours: clampInt(Number(parsed.maxAgeHours), 1, 24 * 30),
    };
  } catch {
    return DEFAULT_TELEMETRY_RETENTION;
  }
}

function nearestAutoCapIndex(value: number): number {
  let bestIndex = 0;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (let i = 0; i < AUTO_FPS_LEVELS.length; i += 1) {
    const distance = Math.abs(AUTO_FPS_LEVELS[i] - value);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = i;
    }
  }

  return bestIndex;
}

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

function validateSnapshotPayload(value: unknown, fileName: string): SnapshotImportPreview {
  if (!value || typeof value !== "object") {
    throw new Error("Invalid snapshot payload");
  }

  const nowIso = new Date().toISOString();
  const candidate = value as Partial<PerformanceSnapshot>;
  const notes: SnapshotNote[] = [];

  const schemaKind = candidate.schema?.kind;
  const schemaVersion = Number(candidate.schema?.version ?? NaN);
  const schemaSignature = candidate.schema?.signature;

  if (schemaKind !== SNAPSHOT_SCHEMA_KIND) {
    notes.push({ level: "error", message: "Snapshot schema kind is missing or unsupported." });
  }

  if (!Number.isFinite(schemaVersion)) {
    notes.push({ level: "error", message: "Snapshot schema version is missing or invalid." });
  } else if (schemaVersion > SNAPSHOT_SCHEMA_VERSION) {
    notes.push({ level: "error", message: `Snapshot schema version ${schemaVersion} is newer than supported version ${SNAPSHOT_SCHEMA_VERSION}.` });
  } else if (schemaVersion < SNAPSHOT_SCHEMA_VERSION) {
    notes.push({ level: "warn", message: `Snapshot schema version ${schemaVersion} is older than current version ${SNAPSHOT_SCHEMA_VERSION}.` });
  }

  if (schemaSignature !== SNAPSHOT_SCHEMA_SIGNATURE) {
    notes.push({ level: "error", message: "Snapshot signature mismatch. File may not have been exported from this visualizer build family." });
  }

  const exportedAt = typeof candidate.exportedAt === "string" ? candidate.exportedAt : "unknown";
  if (!Number.isFinite(Date.parse(exportedAt))) {
    notes.push({ level: "error", message: "Snapshot export timestamp is missing or invalid." });
  }

  const runtimeErrorCount = Number(candidate.runtime?.runtimeErrorCount ?? 0);
  const activeFpsCap = Number(candidate.activeFpsCap ?? 0);
  const avgFrameMs = Number(candidate.perfStats?.avgFrameMs ?? 0);
  const paletteName = String(candidate.visualSetup?.paletteName ?? "unknown");
  const recentEvents = Array.isArray(candidate.recentTelemetryEvents) ? candidate.recentTelemetryEvents.filter(isTelemetryEvent) : [];
  const paletteIndex = Number(candidate.visualSetup?.paletteIndex ?? NaN);
  const midiRuleCount = Number(candidate.visualSetup?.midiRuleCount ?? NaN);
  const audioRuleCount = Number(candidate.visualSetup?.audioRuleCount ?? NaN);
  const perfConfig = candidate.perfConfig;
  const retention = candidate.telemetryRetention;

  if (!Number.isFinite(runtimeErrorCount) || runtimeErrorCount < 0) {
    notes.push({ level: "error", message: "Runtime error count is missing or invalid." });
  }

  if (!Number.isFinite(avgFrameMs) || avgFrameMs < 0) {
    notes.push({ level: "error", message: "Average frame time metric is missing or invalid." });
  } else if (avgFrameMs > 26) {
    notes.push({ level: "warn", message: "Snapshot indicates heavy frame time pressure (>26ms). Consider lower FPS cap or adaptive mode." });
  }

  if (!Number.isFinite(activeFpsCap) || activeFpsCap < 0) {
    notes.push({ level: "error", message: "Active FPS cap is invalid." });
  } else if (activeFpsCap !== 0 && !AUTO_FPS_LEVELS.includes(activeFpsCap as (typeof AUTO_FPS_LEVELS)[number])) {
    notes.push({ level: "warn", message: "Active FPS cap differs from known safe levels (30/45/60). Treat as custom config." });
  }

  if (!perfConfig || typeof perfConfig !== "object") {
    notes.push({ level: "error", message: "Performance config block is missing." });
  } else {
    if (typeof perfConfig.adaptiveResolution !== "boolean") {
      notes.push({ level: "error", message: "Performance config adaptiveResolution must be boolean." });
    }
    if (typeof perfConfig.autoPerformance !== "boolean") {
      notes.push({ level: "error", message: "Performance config autoPerformance must be boolean." });
    }
    if (!Number.isFinite(perfConfig.fpsCap) || perfConfig.fpsCap < 0) {
      notes.push({ level: "error", message: "Performance config fpsCap must be a non-negative number." });
    }
  }

  if (!retention || typeof retention !== "object") {
    notes.push({ level: "error", message: "Telemetry retention settings are missing." });
  } else {
    if (!Number.isFinite(retention.maxEvents) || retention.maxEvents <= 0) {
      notes.push({ level: "error", message: "Telemetry retention maxEvents is invalid." });
    }
    if (!Number.isFinite(retention.maxAgeHours) || retention.maxAgeHours <= 0) {
      notes.push({ level: "error", message: "Telemetry retention maxAgeHours is invalid." });
    }
  }

  if (!Number.isFinite(paletteIndex) || paletteIndex < 0) {
    notes.push({ level: "error", message: "Visual setup palette index is invalid." });
  }

  if (!Number.isFinite(midiRuleCount) || midiRuleCount < 0 || !Number.isFinite(audioRuleCount) || audioRuleCount < 0) {
    notes.push({ level: "error", message: "Visual setup rule counts are invalid." });
  }

  if (recentEvents.length === 0) {
    notes.push({ level: "warn", message: "No telemetry events found in snapshot." });
  }

  if (runtimeErrorCount > 0) {
    notes.push({ level: "warn", message: "Snapshot includes runtime errors. Review error details before applying related settings manually." });
  }

  if (notes.length === 0) {
    notes.push({ level: "info", message: "Snapshot structure is compatible with this build." });
  }

  const valid = notes.every((note) => note.level !== "error");

  return {
    fileName,
    importedAt: nowIso,
    exportedAt,
    runtimeErrorCount: Number.isFinite(runtimeErrorCount) ? runtimeErrorCount : 0,
    activeFpsCap: Number.isFinite(activeFpsCap) ? activeFpsCap : 0,
    avgFrameMs: Number.isFinite(avgFrameMs) ? avgFrameMs : 0,
    eventCount: recentEvents.length,
    paletteName,
    schemaVersion: Number.isFinite(schemaVersion) ? Math.floor(schemaVersion) : -1,
    notes,
    valid,
  };
}

function capitalize(value: string): string {
  if (!value) return value;
  return value.charAt(0).toUpperCase() + value.slice(1);
}
