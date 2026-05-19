import Link from "next/link";

export default function HomePage() {
  return (
    <main style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: "2rem" }}>
      <div style={{ maxWidth: 680, textAlign: "center" }}>
        <h1 style={{ margin: "0 0 1rem", fontSize: "clamp(2rem, 6vw, 3.75rem)" }}>Plumbmonkey Visualizer V2</h1>
        <p style={{ margin: "0 0 1.5rem", color: "#9aa8cf" }}>
          Live-performance visualizer with realtime audio analysis, MIDI mapping, and dynamic palettes.
        </p>
        <Link
          href="/visualizer"
          style={{
            display: "inline-block",
            padding: "0.8rem 1.3rem",
            borderRadius: 999,
            border: "1px solid rgba(130, 161, 255, 0.4)",
            background: "rgba(10, 13, 26, 0.7)",
            textDecoration: "none",
            fontWeight: 600,
          }}
        >
          Open Visualizer
        </Link>
      </div>
    </main>
  );
}
