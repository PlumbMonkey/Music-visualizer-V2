import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Plumbmonkey - Music Visualizer V2",
  description: "Realtime WebGL visualizer with audio + MIDI control",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
