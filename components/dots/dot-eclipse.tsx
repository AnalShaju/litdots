"use client";

import { useEffect, useRef } from "react";

export type DotEclipseProps = {
  /** Main dot color. */
  color?: string;
  /** Color of the crescent's outer edge and tips. */
  accent?: string;
  /** Color behind the dots. */
  background?: string;
  /** Dots per circle. More dots also means more circles. */
  density?: number;
  /** Dot size from 0 to 1, where 1 is the largest that never touches. */
  dotSize?: number;
  /** Size of the dots in the rays. */
  glow?: number;
  /** Length of the rays. */
  rays?: number;
  /** Pace of the idle motion: breathing, outward drift, wandering. */
  speed?: number;
  /** Pull of the light towards the pointer. Lower feels heavier. */
  spring?: number;
  /** Follow the pointer and send out a wave on click or tap. */
  interactive?: boolean;
  /** Extra CSS classes for the canvas. */
  className?: string;
};

type Settings = Required<Omit<DotEclipseProps, "className" | "background">>;

const FULL_CIRCLE = Math.PI * 2;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

// Dot radius as a share of the local spacing. 0.5 would make neighbors touch.
const MAX_DOT_SHARE = 0.47;

// Screen angles: 0 points right, 90 down, -90 up.
const LIGHT_START = toRadians(-36);
const DIM_SIDE_OFFSET = toRadians(166); // the ring is dimmest almost opposite the light

// All distances are in moon radii, measured from the moon's edge.
const BASE_REACH = 0.5;
const LIGHT_REACH = 1.2;
const FARTHEST_REACH = 3.6;
const RAYS = [
  { angle: toRadians(12), width: toRadians(20), length: 1, strength: 0.7 },
  { angle: toRadians(62), width: toRadians(24), length: 1.1, strength: 0.9 },
  { angle: toRadians(96), width: toRadians(17), length: 1.15, strength: 0.85 },
  { angle: toRadians(172), width: toRadians(18), length: 0.65, strength: 0.4 },
  { angle: toRadians(-135), width: toRadians(34), length: 1.2, strength: 1 },
  { angle: toRadians(-47), width: toRadians(19), length: 1.15, strength: 0.85 },
];

// Seconds.
const RAYS_START = 0.45;
const RAYS_DURATION = 1.8;
const WAVE_DURATION = 2;
const IDLE_AFTER = 3;

const MAX_WAVES = 5;
const DAMPING_RATIO = 0.7; // below 1 lets the light overshoot very slightly

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const smoothstep = (from: number, to: number, value: number) => {
  const x = clamp((value - from) / (to - from));
  return x * x * (3 - 2 * x);
};
const easeOut = (value: number) => 1 - Math.pow(1 - clamp(value), 3);
/** Bell curve: 1 at zero, fading smoothly to 0 on both sides. */
const bell = (value: number) => Math.exp(-value * value);
/** Wraps an angle to -180..180 degrees, which is always the shortest way round. */
const wrapAngle = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));

/** The same "random" number from 0 to 1 for the same seed. */
const random = (seed: number) => {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
};

/** Smooth random values from -1 to 1 that join up around the full circle. */
const angleNoise = (angle: number, cells: number) => {
  const position = ((((angle / FULL_CIRCLE) % 1) + 1) % 1) * cells;
  const cell = Math.floor(position);
  const from = random(cell + cells * 7);
  const to = random(((cell + 1) % cells) + cells * 7);
  return (from + (to - from) * smoothstep(0, 1, position - cell)) * 2 - 1;
};

/** Smooth random values from -1 to 1 along a line, for motion without a visible loop. */
const NOISE = Float32Array.from({ length: 4096 }, (_, i) => random(i + 0.5) * 2 - 1);
const noise = (position: number) => {
  const cell = Math.floor(position);
  const x = position - cell;
  const from = NOISE[cell & 4095];
  return from + (NOISE[(cell + 1) & 4095] - from) * x * x * (3 - 2 * x);
};

const VERTEX_SHADER = `
attribute vec2 position;
attribute vec2 look; // radius, orange amount
uniform vec2 resolution;
uniform vec3 color;
uniform vec3 accent;
varying float radius;
varying float size;
varying vec4 tint;
void main() {
  // Dots thinner than a pixel cover part of it, so they shrink away smoothly.
  radius = max(look.x, 0.5);
  float cover = min(1.0, look.x * look.x * 4.0);
  size = radius * 2.0 + 2.0;
  tint = vec4(mix(color, accent, look.y), 1.0) * cover;
  vec2 clip = position / resolution * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
  gl_PointSize = size;
}`;

const FRAGMENT_SHADER = `
precision mediump float;
varying float radius;
varying float size;
varying vec4 tint;
void main() {
  float fromCenter = length(gl_PointCoord - 0.5) * size;
  gl_FragColor = tint * clamp(radius + 0.5 - fromCenter, 0.0, 1.0);
}`;

/** Sends every dot to the graphics chip in one call. Null if WebGL is missing. */
function createRenderer(gl: WebGLRenderingContext) {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

  const attribute = (name: string, size: number) => {
    const buffer = gl.createBuffer();
    const location = gl.getAttribLocation(program, name);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
    return buffer;
  };
  const positionBuffer = attribute("position", 2);
  const lookBuffer = attribute("look", 2);
  const resolution = gl.getUniformLocation(program, "resolution");
  const color = gl.getUniformLocation(program, "color");
  const accent = gl.getUniformLocation(program, "accent");

  return {
    setLayout(width: number, height: number, positions: Float32Array, looks: Float32Array) {
      gl.viewport(0, 0, width, height);
      gl.uniform2f(resolution, width, height);
      gl.bindBuffer(gl.ARRAY_BUFFER, positionBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, positions, gl.STATIC_DRAW);
      gl.bindBuffer(gl.ARRAY_BUFFER, lookBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, looks.byteLength, gl.DYNAMIC_DRAW);
    },
    setColors(colorRgb: number[], accentRgb: number[]) {
      gl.uniform3fv(color, colorRgb);
      gl.uniform3fv(accent, accentRgb);
    },
    draw(looks: Float32Array, dotCount: number) {
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, lookBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, looks.subarray(0, dotCount * 2));
      gl.drawArrays(gl.POINTS, 0, dotCount);
    },
  };
}

/** Reads any CSS color as red, green and blue from 0 to 1. */
function readColor(value: string) {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return [1, 1, 1];
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (value) => value / 255);
}

/** Everything that only changes with the canvas size or the density. */
function createLayout(width: number, height: number, density: number) {
  const centerX = width / 2;
  const centerY = height / 2;
  const moonRadius = Math.min(width, height) * 0.26;

  // Each circle is larger by the same ratio, so gaps grow with distance
  // and every dot sits evenly between its neighbors.
  const dotsPerCircle = Math.max(24, Math.round(density));
  const angleStep = FULL_CIRCLE / dotsPerCircle;
  const growth = Math.exp(angleStep * (Math.sqrt(3) / 2));

  const farthest = Math.min(Math.hypot(centerX, centerY) / moonRadius, 1 + FARTHEST_REACH);
  const circleCount = Math.ceil(Math.log(farthest) / Math.log(growth)) + 1;

  // Circles start at the moon's edge and only grow, so no dot can sit inside the moon.
  const positions = new Float32Array(circleCount * dotsPerCircle * 2);
  let next = 0;
  for (let circle = 0; circle < circleCount; circle++) {
    const radius = moonRadius * Math.pow(growth, circle);
    const shift = circle % 2 === 0 ? 0 : angleStep / 2;
    for (let i = 0; i < dotsPerCircle; i++) {
      positions[next++] = centerX + Math.cos(i * angleStep + shift) * radius;
      positions[next++] = centerY + Math.sin(i * angleStep + shift) * radius;
    }
  }

  // Dots only ever sit at these angles, so angle-based values are shared.
  const angleCount = dotsPerCircle * 2;
  const angles = Array.from({ length: angleCount }, (_, i) => {
    const angle = (i * angleStep) / 2;
    return {
      angle,
      rayCloseness: RAYS.map((ray) => bell(wrapAngle(angle - ray.angle) / ray.width)),
      unevenEdge: 1 + 0.07 * angleNoise(angle, 22),
      streaks: 1 + 0.13 * angleNoise(angle, 36) + 0.12 * angleNoise(angle, 110),
      driftOffset: 5 * angleNoise(angle, 13) + 1.5 * angleNoise(angle, 41),
    };
  });

  return {
    moonRadius, dotsPerCircle, angleStep, growth, circleCount, positions, angles,
    looks: new Float32Array(circleCount * dotsPerCircle * 2),
    rayReach: new Float32Array(angleCount),
    raySize: new Float32Array(angleCount),
    ringSize: new Float32Array(angleCount),
    waveShare: new Float32Array(angleCount),
    lightDistance: new Float32Array(angleCount),
  };
}

function createEclipse(canvas: HTMLCanvasElement, getSettings: () => Settings) {
  const gl = canvas.getContext("webgl", { antialias: false, depth: false });
  if (!gl) return null;

  let renderer = createRenderer(gl);
  let layout: ReturnType<typeof createLayout> | null = null;
  let layoutKey = "";
  let colorKey = "";

  let clock = 0; // seconds since the intro began
  let idleTime = 0; // the same, scaled by the speed prop
  let sincePointer = 0;
  let lightAngle = LIGHT_START;
  let lightVelocity = 0;
  let targetAngle = LIGHT_START;
  let waves: number[] = []; // age of each wave in seconds

  let frame = 0;
  let previousTime = 0;
  let onScreen = false;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const updateLayout = (settings: Settings) => {
    const pixelRatio = window.devicePixelRatio || 1;
    const width = Math.round(canvas.clientWidth * pixelRatio);
    const height = Math.round(canvas.clientHeight * pixelRatio);
    if (!width || !height || !renderer) return false;

    const newLayoutKey = `${width} ${height} ${settings.density}`;
    if (newLayoutKey !== layoutKey) {
      layoutKey = newLayoutKey;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      layout = createLayout(width, height, settings.density);
      renderer.setLayout(width, height, layout.positions, layout.looks);
    }
    const newColorKey = `${settings.color} ${settings.accent}`;
    if (newColorKey !== colorKey) {
      colorKey = newColorKey;
      renderer.setColors(readColor(settings.color), readColor(settings.accent));
    }
    return true;
  };

  const draw = () => {
    const settings = getSettings();
    if (!updateLayout(settings) || !layout || !renderer) return;
    const {
      moonRadius, dotsPerCircle, angleStep, growth, circleCount, angles,
      looks, rayReach, raySize, ringSize, waveShare, lightDistance,
    } = layout;

    // Reduced motion shows the finished picture: intro done, nothing moving.
    const still = reducedMotion.matches;
    const motion = still ? 0 : 1;
    const introTime = still ? 1000 : clock;
    const shownLightAngle = still ? LIGHT_START : lightAngle;

    // Intro: the ring starts at the light and closes round, then the rays grow.
    const rayGrowth = easeOut((introTime - RAYS_START) / RAYS_DURATION);
    const lightStrength = smoothstep(0.1, 0.8, introTime);

    const breathing = RAYS.map(
      (_, i) => 1 + motion * 0.09 * noise(idleTime * 0.16 + i * 131),
    );

    let farthestReach = 0;
    for (let a = 0; a < angles.length; a++) {
      const { angle, rayCloseness, unevenEdge, streaks } = angles[a];
      let length = 0;
      let strength = 0;
      for (let i = 0; i < RAYS.length; i++) {
        length += rayCloseness[i] * RAYS[i].length * breathing[i];
        strength += rayCloseness[i] * RAYS[i].strength;
      }
      strength = clamp(strength);
      rayReach[a] = Math.max(
        0.001,
        (BASE_REACH + length * settings.rays) * unevenEdge * rayGrowth,
      );
      farthestReach = Math.max(farthestReach, rayReach[a]);
      raySize[a] =
        (0.25 + 0.15 * strength) * settings.glow * streaks * clamp(rayGrowth * 2);
      waveShare[a] = 0.35 + 0.65 * strength;

      const fromLight = wrapAngle(angle - shownLightAngle);
      lightDistance[a] = Math.abs(fromLight);
      const brightSide = 0.5 - 0.5 * Math.cos(fromLight - DIM_SIDE_OFFSET);
      const ringLit = smoothstep(0, 0.35, introTime - (0.3 * lightDistance[a]) / Math.PI);
      ringSize[a] = (0.38 + 0.09 * smoothstep(0, 0.2, brightSide)) * ringLit;
    }

    const maxDotShare = MAX_DOT_SHARE * clamp(settings.dotSize);
    const drift = idleTime * 0.14;

    let dot = 0;
    for (let circle = 0; circle < circleCount; circle++) {
      const radius = moonRadius * Math.pow(growth, circle);
      const spacing = radius * angleStep;
      const distance = radius / moonRadius - 1;
      const ringShare = bell(distance / 0.038);

      let wave = 0;
      if (!still) {
        for (const age of waves) {
          const progress = age / WAVE_DURATION;
          const front = -0.1 + 2.3 * (1 - Math.pow(1 - progress, 1.6));
          wave +=
            0.24 * Math.pow(1 - progress, 1.3) * smoothstep(0, 0.08, progress) *
            bell((distance - front) / (0.12 + 0.12 * progress));
        }
      }
      // Beyond the last lit circle there is nothing left to draw.
      if (distance > farthestReach && distance > LIGHT_REACH && !waves.length) break;

      const shifted = circle % 2;
      for (let i = 0; i < dotsPerCircle; i++) {
        const a = i * 2 + shifted;
        let size = 0;
        const rayLeft = 1 - distance / rayReach[a];
        if (rayLeft > 0) {
          // Slightly brighter patches travel outward along the rays.
          const patches =
            1 + motion * 0.16 * noise(distance * 2.6 - drift + angles[a].driftOffset + 2000);
          size = raySize[a] * Math.pow(rayLeft, 1.1) * patches;
        }
        size += Math.max(0, ringSize[a] - size) * ringShare;
        size += wave * waveShare[a];

        let brightness = size / MAX_DOT_SHARE;
        let orange = 0;
        if (distance < LIGHT_REACH) {
          const away = lightDistance[a];

          // The light thickens the ring into a crescent, inside a soft, wide halo.
          const thickness = 0.012 + 0.075 * bell(away / 0.3);
          const crescent =
            1.25 * Math.exp(-Math.pow(distance / thickness, 2.4)) * bell(away / 0.75);
          const halo = 0.3 * bell(away / 0.55) * Math.exp(-distance / 0.28);
          brightness += crescent * lightStrength + halo * rayGrowth;

          // Orange only on the two tips and the thin outer edge.
          const tips =
            clamp((away - 0.1) / 0.22) *
            bell(Math.max(away - 0.32, 0) / 0.33) *
            bell(distance / (thickness * 1.25));
          const outerEdge =
            0.9 * bell((distance - thickness * 1.15) / (thickness * 0.38)) * bell(away / 0.34);
          orange = clamp(Math.max(tips, outerEdge)) * lightStrength;
        }

        looks[dot * 2] = clamp(brightness) * maxDotShare * spacing;
        looks[dot * 2 + 1] = orange;
        dot++;
      }
    }
    renderer.draw(looks, dot);
  };

  const step = (seconds: number) => {
    const { speed, spring } = getSettings();
    clock += seconds;
    idleTime += seconds * speed;
    sincePointer += seconds;
    waves = waves.map((age) => age + seconds).filter((age) => age < WAVE_DURATION);

    // Without a pointer the target itself wanders slowly around the ring.
    const wander = smoothstep(IDLE_AFTER, IDLE_AFTER + 2, sincePointer);
    targetAngle += wander * 0.08 * (1 + 0.6 * noise(idleTime * 0.12 + 500)) * speed * seconds;

    // Spring: pull towards the target, minus drag. Small steps keep it stable.
    const pull = Math.max(1, spring);
    const drag = 2 * DAMPING_RATIO * Math.sqrt(pull);
    const steps = Math.ceil(seconds / 0.008);
    for (let i = 0; i < steps; i++) {
      const distance = wrapAngle(targetAngle - lightAngle);
      lightVelocity += (distance * pull - lightVelocity * drag) * (seconds / steps);
      lightAngle += lightVelocity * (seconds / steps);
    }
  };

  const loop = (time: number) => {
    const seconds = previousTime ? Math.min(0.1, (time - previousTime) / 1000) : 1 / 60;
    previousTime = time;
    step(seconds);
    draw();
    frame = requestAnimationFrame(loop);
  };

  /** Runs only when visible. Reduced motion draws one still picture instead. */
  const startOrStop = () => {
    const shouldRun = onScreen && !document.hidden && !reducedMotion.matches;
    if (shouldRun && !frame) {
      previousTime = 0;
      frame = requestAnimationFrame(loop);
    } else if (!shouldRun && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
    if (!shouldRun) draw();
  };

  const followPointer = (event: PointerEvent) => {
    if (!getSettings().interactive) return;
    sincePointer = 0;
    const box = canvas.getBoundingClientRect();
    const x = event.clientX - box.left - box.width / 2;
    const y = event.clientY - box.top - box.height / 2;
    if (Math.hypot(x, y) < 1) return; // the exact center has no angle
    targetAngle = Math.atan2(y, x);
  };
  const sendWave = () => {
    if (!getSettings().interactive || !frame) return;
    waves = [...waves, 0].slice(-MAX_WAVES);
  };
  const onContextLost = (event: Event) => {
    event.preventDefault(); // allows the browser to restore it
    renderer = null;
  };
  const onContextRestored = () => {
    renderer = createRenderer(gl);
    layoutKey = colorKey = "";
    draw();
  };

  // Resizing clears the canvas, so draw straight away to avoid a flash.
  const resizeObserver = new ResizeObserver(draw);
  resizeObserver.observe(canvas);
  const screenObserver = new IntersectionObserver((entries) => {
    onScreen = entries[entries.length - 1].isIntersecting;
    startOrStop();
  });
  screenObserver.observe(canvas);

  const listeners = new AbortController();
  const { signal } = listeners;
  document.addEventListener("visibilitychange", startOrStop, { signal });
  reducedMotion.addEventListener("change", startOrStop, { signal });
  // The whole window, so nothing lying on top of the canvas can block the pointer.
  window.addEventListener("pointermove", followPointer, { signal, capture: true });
  window.addEventListener("pointerdown", followPointer, { signal, capture: true });
  canvas.addEventListener("click", sendWave, { signal });
  canvas.addEventListener("webglcontextlost", onContextLost, { signal });
  canvas.addEventListener("webglcontextrestored", onContextRestored, { signal });

  return {
    /** Shows changed props when no animation is running to pick them up. */
    refresh: () => {
      if (!frame) draw();
    },
    destroy: () => {
      cancelAnimationFrame(frame);
      resizeObserver.disconnect();
      screenObserver.disconnect();
      listeners.abort();
    },
  };
}

export default function DotEclipse({
  color = "#f5f0e8",
  accent = "#ff5414",
  background = "#050506",
  density = 300,
  dotSize = 1,
  glow = 1,
  rays = 1,
  speed = 1,
  spring = 14,
  interactive = true,
  className,
}: DotEclipseProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const settingsRef = useRef<Settings | null>(null);
  const eclipseRef = useRef<ReturnType<typeof createEclipse>>(null);

  // Hand new props to the running animation without restarting it.
  useEffect(() => {
    settingsRef.current = {
      color, accent, density, dotSize, glow, rays, speed, spring, interactive,
    };
    eclipseRef.current?.refresh();
  }, [color, accent, density, dotSize, glow, rays, speed, spring, interactive]);

  useEffect(() => {
    if (!canvasRef.current) return;
    const eclipse = createEclipse(canvasRef.current, () => settingsRef.current!);
    eclipseRef.current = eclipse;
    return () => {
      eclipse?.destroy();
      eclipseRef.current = null;
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      className={className}
      style={{
        display: "block",
        width: "100%",
        height: "100%",
        background,
        touchAction: interactive ? "pan-y" : undefined,
      }}
      role="img"
      aria-label="Solar eclipse drawn with dots"
    />
  );
}
