"use client";

import { DialRoot, useDialKit } from "dialkit";
import "dialkit/styles.css";
import DotEclipse from "@/components/dots/dot-eclipse";

export default function Lab() {
  const values = useDialKit("Dot Eclipse", {
    color: { type: "color", default: "#f5f0e8", allowGradient: false },
    accent: { type: "color", default: "#ff5414", allowGradient: false },
    background: { type: "color", default: "#050506", allowGradient: false },
    density: [300, 120, 480, 10],
    dotSize: [1, 0.2, 1, 0.05],
    glow: [1, 0, 2, 0.05],
    rays: [1, 0, 2, 0.05],
    speed: [1, 0, 3, 0.05],
    spring: [14, 2, 80, 1],
    interactive: true,
  });

  return (
    <main className="h-dvh w-full overflow-hidden">
      <DotEclipse {...values} />
      <DialRoot />
    </main>
  );
}
