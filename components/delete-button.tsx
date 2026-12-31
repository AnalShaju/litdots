"use client";

import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";

export type DeleteButtonProps = {
  /** The card to delete. Leave about 78px free on its right for the button. */
  children: ReactNode;
  /** Name of the card. Screen readers hear "Delete" and then this name. */
  label: string;
  /** Runs once the Undo time is over and the space has closed. Remove the card here. */
  onDelete?: () => void;
  /** Runs when Undo is pressed. */
  onUndo?: () => void;
  /** Time to press Undo, in milliseconds. */
  undoTime?: number;
  /** Color of the grains and the Undo button. Any CSS color, also var(--primary). */
  accent?: string;
  /** "auto" checks <html> first, then the system. */
  theme?: "auto" | "light" | "dark";
  /** Extra CSS classes for the wrapper. Padding set here closes with the card. */
  className?: string;
};

type Phase = "idle" | "leaving" | "deleted" | "returning" | "closing" | "closed";
type Settings = Pick<DeleteButtonProps, "onDelete" | "onUndo"> & { undoTime: number };
type Elements = {
  root: HTMLElement;
  body: HTMLElement;
  card: HTMLElement;
  button: HTMLButtonElement;
  fill: HTMLElement;
  ring: SVGElement;
};

// Seconds.
const FLIGHT_DURATION = 1.32;
const WIPE_DURATION = 0.52; // the pull takes this long to reach the farthest grain
const RETURN_SPEED = 1.25;

// Milliseconds.
const RETURN_DELAY = 150; // lets the button shrink before the grains come out
const CLOSE_DURATION = 520;

// Pixels.
const GRAIN_SPACING = 2.15;
const BLEED = 60; // room around the card for grains that swing outside it
const BUTTON_CENTER = 24; // from the button's right edge, also while it is wide
const MAX_CANVAS_SIZE = 8192;

const RING_LENGTH = 47.2;
const FLOATS_PER_GRAIN = 8; // home x y, color r g b a, seed x y

// White text needs an accent darker than this (relative luminance). Lighter ones get dark text.
const LIGHT_ACCENT = 0.25;
const DARK_INK = "#0b0b0c";

const clamp = (value: number, from = 0, to = 1) => Math.min(to, Math.max(from, value));
const progress = (value: number, from: number, to: number) => clamp((value - from) / (to - from));

/* ---------------------------------- Styles --------------------------------- */

// Dark colors are plain CSS because "auto" follows <html> first and the system second. Tailwind
// would need every color repeated for each case. The light ones are classes on the outer element.
const DARK = `
  --delete-muted: #a2a2aa;
  --delete-button: linear-gradient(#fff, #d9d9de);
  --delete-button-ink: #0b0b0c;
  --delete-button-line: #fff;`;
const STYLES = `
@media (prefers-color-scheme: dark) {
  html:not(.light, [data-theme="light"]) [data-delete][data-theme="auto"] { ${DARK} }
}
html:is(.dark, [data-theme="dark"]) [data-delete][data-theme="auto"],
[data-delete][data-theme="dark"] { ${DARK} }`;
const LIGHT =
  "[--delete-muted:#62626a] [--delete-button:linear-gradient(#4b4b4e,#0c0c0d_78%)] [--delete-button-ink:#fff] [--delete-button-line:#000]";

// The mask is BLEED (60px) larger than the card on every side, so the card's shadow goes with it.
const MASK =
  "mask-no-clip mask-size-[calc(100%+120px)_calc(100%+120px)] mask-position-[-60px_-60px]";

// The button and the "deleted" text share a line: centered on low cards, near the top on tall ones.
const BUTTON_LINE = "absolute top-[min(calc(50%-24px),20px)] h-[48px]";
const BUTTON_FACE =
  "absolute inset-y-0 right-0 flex items-center justify-center [transition:opacity_.25s,translate_.45s_cubic-bezier(.22,1,.36,1)] motion-reduce:translate-none motion-reduce:[transition:opacity_.25s]";
const ICON = {
  viewBox: "0 0 20 20",
  className: "size-[20px] flex-none overflow-visible",
  fill: "none",
  stroke: "currentColor",
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/* ---------------------------------- Painter -------------------------------- */

// Every grain is moved by the graphics chip, so 12,000 cost almost nothing.
const VERTEX_SHADER = `
attribute vec2 home;
attribute vec4 color;
attribute vec2 seed;
uniform vec2 size, origin, target, stretch;
uniform float time, px, reach;
uniform vec3 accent;
varying vec4 tint;
varying float radius;
void main() {
  vec2 from = home * stretch;
  vec2 away = from - target;
  float d = length(away);
  // The pull reaches near grains first, then starts slow and gets fast.
  float start = d / reach * ${WIPE_DURATION} + seed.x * .10;
  float q = clamp((time - start) / (.50 + .16 * seed.y), 0., 1.);
  float pull = q * q * (1.6 * q + .1 * (1. - q)) / 1.6;
  vec2 side = vec2(-away.y, away.x) / max(d, 1.);
  float wave = sin(from.x * .035 + seed.y * 2.4 + time * 3.) * (1. - pull) * q;
  vec2 p = mix(from, target, pull);
  p.y = mix(from.y, target.y, smoothstep(0., .92, q) * .55 + pull * .45); // narrows into a stream
  p += side * wave * (9. + 15. * seed.x)
     + vec2(-3. * seed.x, (seed.y - .5) * 16.) * sin(q * 3.1416) * .9;
  float r = mix(1.45, mix(.65, 1.15, seed.x), smoothstep(0., .4, q));
  float on = step(.0001, q) * (1. - smoothstep(.95, 1., q));
  vec3 deep = mix(accent, mix(accent, vec3(1.), .52), step(.72, seed.y));
  vec3 c = mix(color.rgb, deep, smoothstep(.0, .26, q) * (.86 + .14 * seed.x));
  tint = vec4(c, 1.) * color.a * on;
  radius = r * px;
  vec2 s = (origin + p) * px / size * 2. - 1.;
  gl_Position = vec4(s.x, -s.y, 0., 1.);
  gl_PointSize = radius * 2. + 1.;
}`;

const FRAGMENT_SHADER = `
precision mediump float;
varying vec4 tint;
varying float radius;
void main() {
  float d = length(gl_PointCoord - .5) * (radius * 2. + 1.);
  gl_FragColor = tint * clamp(radius + .5 - d, 0., 1.);
}`;

/**
 * Where things are, in the card's own pixels: from its top left corner, before any scaled parent
 * makes them larger or smaller. The canvas and the mask are scaled together with the card, so
 * these fit at any scale.
 */
type Layout = {
  width: number;
  height: number;
  targetX: number;
  targetY: number;
  /** Position and scale of the card on the screen. */
  screenX: number;
  screenY: number;
  scaleX: number;
  scaleY: number;
};

/** One card's grains on their way to the button, or back. */
type Flight = {
  painter: Painter;
  buffer: WebGLBuffer | null;
  count: number;
  /** The visible canvas, right under this card's button. */
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  /** Canvas pixels per pixel of the card. */
  pixelRatio: number;
  originX: number;
  originY: number;
  /** The size and scale that the canvas was made for. */
  canvasKey: string;
  layout: Layout;
  /** Size of the card when its grains were taken. */
  grainWidth: number;
  grainHeight: number;
  accent: number[];
  time: number;
  direction: 1 | -1;
  elements: Elements;
  onEnd: () => void;
};

type Painter = NonNullable<ReturnType<typeof createPainter>>;

/** The one WebGL canvas. It stays off the page and each card copies its part from it. */
function createPainter() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const gl = canvas.getContext("webgl", { antialias: false, premultipliedAlpha: true });
  if (!gl) return null;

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

  const attributes = (
    [
      ["home", 2, 0],
      ["color", 4, 8],
      ["seed", 2, 24],
    ] as const
  ).map(([name, size, offset]) => {
    const location = gl.getAttribLocation(program, name);
    gl.enableVertexAttribArray(location);
    return { location, size, offset };
  });
  const uniform = (name: string) => gl.getUniformLocation(program, name);
  const size = uniform("size");
  const origin = uniform("origin");
  const target = uniform("target");
  const stretch = uniform("stretch");
  const time = uniform("time");
  const px = uniform("px");
  const reach = uniform("reach");
  const accent = uniform("accent");

  return {
    isLost: () => gl.isContextLost(),
    load(grains: Float32Array) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, grains, gl.STATIC_DRAW);
      return buffer;
    },
    unload: (buffer: WebGLBuffer | null) => gl.deleteBuffer(buffer),
    draw(flight: Flight, seconds: number, distance: number) {
      const { width, height } = flight.canvas;
      const { layout } = flight;
      if (canvas.width < width) canvas.width = width;
      if (canvas.height < height) canvas.height = height;
      gl.viewport(0, canvas.height - height, width, height);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindBuffer(gl.ARRAY_BUFFER, flight.buffer);
      for (const attribute of attributes) {
        gl.vertexAttribPointer(
          attribute.location, attribute.size, gl.FLOAT, false,
          FLOATS_PER_GRAIN * 4, attribute.offset,
        );
      }
      gl.uniform2f(size, width, height);
      gl.uniform2f(origin, flight.originX, flight.originY);
      gl.uniform2f(target, layout.targetX, layout.targetY);
      gl.uniform2f(stretch, layout.width / flight.grainWidth, layout.height / flight.grainHeight);
      gl.uniform1f(time, seconds);
      gl.uniform1f(px, flight.pixelRatio);
      gl.uniform1f(reach, distance);
      gl.uniform3fv(accent, flight.accent);
      gl.drawArrays(gl.POINTS, 0, flight.count);

      flight.context.clearRect(0, 0, width, height);
      flight.context.drawImage(canvas, 0, 0, width, height, 0, 0, width, height);
    },
    release: () => gl.getExtension("WEBGL_lose_context")?.loseContext(),
  };
}

// Shared by every delete button on the page.
let sharedPainter: Painter | null = null;
let buttonCount = 0;
const flights = new Set<Flight>();
let frame = 0;
let previousTime = 0;

function getPainter() {
  if (!sharedPainter || sharedPainter.isLost()) sharedPainter = createPainter();
  return sharedPainter;
}

function setMask(card: HTMLElement, mask: string) {
  card.style.setProperty("-webkit-mask-image", mask);
  card.style.setProperty("mask-image", mask);
}

function drawFlight(flight: Flight) {
  const { card, button, fill } = flight.elements;
  const { width, height, targetX, targetY } = flight.layout;
  const time = clamp(flight.time, 0, FLIGHT_DURATION);
  const reach = Math.hypot(Math.max(targetX, width - targetX), Math.max(targetY, height - targetY));
  flight.painter.draw(flight, time, reach);

  // The real card is wiped away just behind the first grains, so it stays sharp until the end.
  const front = ((time - 0.03) / WIPE_DURATION) * reach;
  const center = `${targetX + BLEED}px ${targetY + BLEED}px`;
  setMask(
    card,
    time === FLIGHT_DURATION
      ? "linear-gradient(transparent, transparent)"
      : `radial-gradient(circle at ${center}, transparent ${Math.max(0, front - 34)}px, #000 ${Math.max(0.01, front + 4)}px)`,
  );

  // The button fills up and shakes a little while grains arrive.
  const filled = progress(time, 0.34, 1.16);
  fill.style.clipPath = `circle(${filled * 170}% at calc(100% - ${BUTTON_CENTER}px) 50%)`;
  button.style.borderColor = filled > 0.55 ? "var(--delete-fill)" : "";
  button.style.color = filled > 0.4 ? "var(--delete-ink)" : "";
  const swell = Math.sin(Math.PI * progress(time, 0.28, 1.3)) * 0.1;
  const shake = Math.sin(time * 46) * 0.012 * Math.sin(Math.PI * progress(time, 0.35, 1.2));
  button.style.transform = `scale(${1 + swell + shake})`;
}

function drawFrame(now: number) {
  const seconds = previousTime ? Math.min(0.034, (now - previousTime) / 1000) : 1 / 60;
  previousTime = now;
  // Measured again on every frame, so the grains stay on a card that moves or changes size.
  for (const flight of flights) {
    flight.layout = measure(flight.elements);
    fitCanvas(flight);
  }
  for (const flight of [...flights]) {
    flight.time += seconds * (flight.direction < 0 ? -RETURN_SPEED : 1);
    drawFlight(flight);
    if (flight.direction > 0 ? flight.time >= FLIGHT_DURATION : flight.time <= 0) {
      endFlight(flight);
      flight.onEnd();
    }
  }
  frame = flights.size ? requestAnimationFrame(drawFrame) : 0;
}

function endFlight(flight: Flight) {
  flights.delete(flight);
  flight.painter.unload(flight.buffer);
  flight.canvas.remove();
  const { style } = flight.elements.button;
  style.transform = style.borderColor = style.color = "";
  if (!flights.size) {
    cancelAnimationFrame(frame);
    frame = 0;
  }
}

/** Turns the card into grains. Null means that can't work here, so the card should fade. */
function startFlight(elements: Elements, direction: 1 | -1, onEnd: () => void): Flight | null {
  const { body, card, fill } = elements;
  if (!isUpright(card)) return null;
  const painter = getPainter();
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");
  if (!painter || !context) return null;

  const accent = getComputedStyle(fill).backgroundColor;
  const layout = measure(elements);
  const grains = takeGrains(card, layout, accent);
  if (!grains) return null;

  canvas.className = "pointer-events-none absolute z-1";
  body.append(canvas);
  const flight: Flight = {
    painter,
    buffer: painter.load(grains),
    count: grains.length / FLOATS_PER_GRAIN,
    canvas,
    context,
    pixelRatio: 1,
    originX: 0,
    originY: 0,
    canvasKey: "",
    layout,
    grainWidth: layout.width,
    grainHeight: layout.height,
    accent: readColor(accent),
    time: direction > 0 ? 0 : FLIGHT_DURATION,
    direction,
    elements,
    onEnd,
  };
  fitCanvas(flight);
  flights.add(flight);
  if (!frame) {
    previousTime = 0;
    frame = requestAnimationFrame(drawFrame);
  }
  return flight;
}

/* --------------------------------- Measuring ------------------------------- */

/** How much larger something is on the screen than in its own pixels. */
function getScale(onScreen: number, own: number) {
  const scale = onScreen / own;
  return Math.abs(scale - 1) < 0.002 ? 1 : scale; // the browser rounds some sizes
}

function measure({ card, button }: Elements): Layout {
  const box = card.getBoundingClientRect();
  const cardStyle = getComputedStyle(card);
  const scaleX = getScale(box.width, parseFloat(cardStyle.width));
  const scaleY = getScale(box.height, parseFloat(cardStyle.height));

  // The button swells and changes its width, but its middle and its right edge can be trusted.
  const buttonBox = button.getBoundingClientRect();
  const buttonWidth = parseFloat(getComputedStyle(button).width);
  const middleX = (buttonBox.left + buttonBox.width / 2 - box.left) / scaleX;
  const middleY = (buttonBox.top + buttonBox.height / 2 - box.top) / scaleY;
  return {
    width: box.width / scaleX,
    height: box.height / scaleY,
    targetX: middleX + buttonWidth / 2 - BUTTON_CENTER,
    targetY: middleY,
    screenX: box.left,
    screenY: box.top,
    scaleX,
    scaleY,
  };
}

/** Grains can follow a scaled parent, but not one that is rotated, skewed or mirrored. */
function isUpright(card: HTMLElement) {
  for (let element: Element | null = card; element; element = element.parentElement) {
    const { transform, rotate, scale } = getComputedStyle(element);
    if (!/^none$|(^| )0deg$/.test(rotate) || scale.includes("-")) return false;
    if (transform === "none") continue;
    const matrix = new DOMMatrixReadOnly(transform);
    const { m12, m13, m14, m21, m23, m24, m31, m32 } = matrix;
    if ([m12, m13, m14, m21, m23, m24, m31, m32].some((value) => Math.abs(value) > 0.0001)) return false;
    if (matrix.m11 <= 0 || matrix.m22 <= 0) return false;
  }
  return true;
}

/** Puts the canvas around the card, as sharp as the screen. Does nothing while the size is the same. */
function fitCanvas(flight: Flight) {
  const { canvas, layout } = flight;
  const { width, height, scaleX, scaleY } = layout;
  const screenRatio = Math.min(2, window.devicePixelRatio || 1);
  const key = [width.toFixed(1), height.toFixed(1), scaleX.toFixed(2), scaleY.toFixed(2), screenRatio].join();
  if (key === flight.canvasKey) return;
  flight.canvasKey = key;

  canvas.style.display = "none"; // or the old size would count as part of the page
  const room = getRoom(flight.elements.card, layout);
  const fullWidth = room.left + width + room.right;
  const fullHeight = room.top + height + room.bottom;
  flight.pixelRatio = Math.min(
    screenRatio * Math.max(scaleX, scaleY),
    MAX_CANVAS_SIZE / Math.max(fullWidth, fullHeight),
  );
  flight.originX = room.left;
  flight.originY = room.top;
  canvas.width = Math.round(fullWidth * flight.pixelRatio);
  canvas.height = Math.round(fullHeight * flight.pixelRatio);
  canvas.style.cssText = `left:${-room.left}px;top:${-room.top}px;width:${fullWidth}px;height:${fullHeight}px`;
}

/** Space for grains around the card that doesn't make the page, or a scroll area, larger. */
function getRoom(card: HTMLElement, { width, height, screenX, screenY, scaleX, scaleY }: Layout) {
  const page = document.documentElement;
  let area = card.parentElement ?? page;
  while (area !== page && (area === document.body || getComputedStyle(area).overflow === "visible")) {
    area = area.parentElement ?? page;
  }
  const box = area.getBoundingClientRect();
  const areaScaleX = getScale(box.width, area.offsetWidth);
  const areaScaleY = getScale(box.height, area.offsetHeight);
  const left = box.left + (area === page ? 0 : area.clientLeft - area.scrollLeft) * areaScaleX;
  const top = box.top + (area === page ? 0 : area.clientTop - area.scrollTop) * areaScaleY;
  const right = left + area.scrollWidth * areaScaleX;
  const bottom = top + area.scrollHeight * areaScaleY;
  const fit = (space: number) => Math.floor(clamp(space, 0, BLEED));
  return {
    left: fit((screenX - left) / scaleX),
    top: fit((screenY - top) / scaleY),
    right: fit((right - screenX) / scaleX - width),
    bottom: fit((bottom - screenY) / scaleY - height),
  };
}

/* --------------------------------- Snapshot -------------------------------- */

/** Reads any CSS color as red, green and blue from 0 to 1. */
function readColor(value: string) {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return [0, 0, 0];
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  return Array.from(context.getImageData(0, 0, 1, 1).data.slice(0, 3), (channel) => channel / 255);
}

/** How bright a color looks, from 0 for black to 1 for white. */
function getLuminance(color: string) {
  const [red, green, blue] = readColor(color).map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** Finds an element or text in the card's own pixels. */
type Locate = (target: Element | Range) => DOMRect;

/** Paints the card into a small canvas and reads one grain from every pixel. */
function takeGrains(card: HTMLElement, layout: Layout, accent: string) {
  const { screenX, screenY, scaleX, scaleY } = layout;
  const locate: Locate = (target) => {
    const box = target.getBoundingClientRect();
    return new DOMRect(
      (box.left - screenX) / scaleX, (box.top - screenY) / scaleY,
      box.width / scaleX, box.height / scaleY,
    );
  };
  try {
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(layout.width / GRAIN_SPACING);
    canvas.height = Math.ceil(layout.height / GRAIN_SPACING);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return null;
    context.scale(1 / GRAIN_SPACING, 1 / GRAIN_SPACING);
    context.textBaseline = "middle";
    for (const child of card.children) paintElement(context, child, locate, accent);

    const { width, height } = canvas;
    const pixels = context.getImageData(0, 0, width, height).data;
    const grains = new Float32Array(width * height * FLOATS_PER_GRAIN);
    let next = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const pixel = (y * width + x) * 4;
        if (pixels[pixel + 3] < 40) continue;
        grains[next++] = (x + 0.5) * GRAIN_SPACING;
        grains[next++] = (y + 0.5) * GRAIN_SPACING;
        for (let channel = 0; channel < 4; channel++) grains[next++] = pixels[pixel + channel] / 255;
        grains[next++] = Math.random();
        grains[next++] = Math.random();
      }
    }
    return next ? grains.slice(0, next) : null;
  } catch {
    return null; // an empty card, or a browser too old for the canvas calls above
  }
}

function paintElement(
  context: CanvasRenderingContext2D, element: Element, locate: Locate, accent: string,
) {
  const style = getComputedStyle(element);
  if (style.display === "none") return;
  const box = locate(element);
  const visible = style.visibility === "visible";
  const radii = [
    style.borderTopLeftRadius,
    style.borderTopRightRadius,
    style.borderBottomRightRadius,
    style.borderBottomLeftRadius,
  ].map((radius) => (parseFloat(radius) || 0) * (radius.includes("%") ? box.width / 100 : 1));

  context.save();
  context.globalAlpha *= Number(style.opacity);
  const outline = new Path2D();
  outline.roundRect(box.left, box.top, box.width, box.height, radii);

  if (visible) {
    context.fillStyle = style.backgroundColor;
    context.fill(outline);
    const background = readBackground(context, style.backgroundImage, box, accent);
    if (background) {
      context.fillStyle = background;
      context.fill(outline);
    }
    if (isPicture(element)) {
      context.save();
      context.clip(outline);
      paintPicture(context, element, style, box, accent);
      context.restore();
    }
    paintBorder(context, style, box, outline);
  }

  if (style.overflow !== "visible") context.clip(outline);
  for (const child of element.childNodes) {
    if (child instanceof Element) paintElement(context, child, locate, accent);
    else if (child instanceof Text && visible) paintText(context, child, style, locate);
  }
  context.restore();
}

/** A gradient from the background's own colors. Image files can't be read, so they use the accent. */
function readBackground(
  context: CanvasRenderingContext2D, image: string, box: DOMRect, accent: string,
) {
  if (image.includes("url(")) return accent;
  const colors = image.match(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\([^()]*\)/g);
  if (!colors) return null;
  const angle = (parseFloat(image.match(/(-?[\d.]+)deg/)?.[1] ?? "180") * Math.PI) / 180;
  const x = Math.sin(angle);
  const y = -Math.cos(angle);
  const reach = (Math.abs(x) * box.width + Math.abs(y) * box.height) / 2;
  const centerX = box.left + box.width / 2;
  const centerY = box.top + box.height / 2;
  const gradient = context.createLinearGradient(
    centerX - x * reach, centerY - y * reach, centerX + x * reach, centerY + y * reach,
  );
  colors.forEach((color, i) => gradient.addColorStop(i / Math.max(1, colors.length - 1), color));
  return gradient;
}

function paintBorder(
  context: CanvasRenderingContext2D, style: CSSStyleDeclaration, box: DOMRect, outline: Path2D,
) {
  const top = parseFloat(style.borderTopWidth);
  const right = parseFloat(style.borderRightWidth);
  const bottom = parseFloat(style.borderBottomWidth);
  const left = parseFloat(style.borderLeftWidth);
  if (!top && !right && !bottom && !left) return;

  context.save();
  if (top === right && top === bottom && top === left) {
    context.strokeStyle = style.borderTopColor;
    context.lineWidth = top * 2; // half of it falls outside the card
    context.stroke(outline);
  } else {
    context.clip(outline);
    context.fillStyle = style.borderTopColor;
    context.fillRect(box.left, box.top, box.width, top);
    context.fillStyle = style.borderBottomColor;
    context.fillRect(box.left, box.bottom - bottom, box.width, bottom);
    context.fillStyle = style.borderLeftColor;
    context.fillRect(box.left, box.top, left, box.height);
    context.fillStyle = style.borderRightColor;
    context.fillRect(box.right - right, box.top, right, box.height);
  }
  context.restore();
}

type Picture = HTMLCanvasElement | HTMLImageElement | HTMLVideoElement;

const isPicture = (element: Element): element is Picture =>
  element instanceof HTMLCanvasElement ||
  element instanceof HTMLImageElement ||
  element instanceof HTMLVideoElement;

function paintPicture(
  context: CanvasRenderingContext2D, picture: Picture, style: CSSStyleDeclaration,
  box: DOMRect, accent: string,
) {
  let width = 0;
  let height = 0;
  if (picture instanceof HTMLImageElement) {
    width = picture.naturalWidth;
    height = picture.naturalHeight;
  } else if (picture instanceof HTMLVideoElement) {
    width = picture.videoWidth;
    height = picture.videoHeight;
  } else {
    ({ width, height } = picture);
  }
  if (!width || !height) return; // still loading, or broken

  if (!isReadable(picture)) {
    context.fillStyle = accent;
    context.fillRect(box.left, box.top, box.width, box.height);
    return;
  }

  let scaleX = box.width / width;
  let scaleY = box.height / height;
  if (style.objectFit === "cover") scaleX = scaleY = Math.max(scaleX, scaleY);
  if (style.objectFit === "contain") scaleX = scaleY = Math.min(scaleX, scaleY);
  context.drawImage(
    picture,
    box.left + (box.width - width * scaleX) / 2,
    box.top + (box.height - height * scaleY) / 2,
    width * scaleX,
    height * scaleY,
  );
}

/** Tests on a canvas of its own, because one blocked picture blocks reading the whole canvas. */
function isReadable(picture: Picture) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const context = canvas.getContext("2d");
  try {
    context?.drawImage(picture, 0, 0, 1, 1);
    context?.getImageData(0, 0, 1, 1);
    return true;
  } catch {
    return false;
  }
}

function paintText(
  context: CanvasRenderingContext2D, node: Text, style: CSSStyleDeclaration, locate: Locate,
) {
  if (!node.data.trim()) return;
  context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
  context.fillStyle = style.color;

  const range = document.createRange();
  const paint = (from: number, to: number) => {
    range.setStart(node, from);
    range.setEnd(node, to);
    const box = locate(range);
    let text = node.data.slice(from, to);
    if (style.textTransform === "uppercase") text = text.toUpperCase();
    if (style.textTransform === "lowercase") text = text.toLowerCase();
    if (style.textTransform === "capitalize") text = text.replace(/(^|\s)\S/g, (c) => c.toUpperCase());
    context.fillText(text, box.left, box.top + box.height / 2);
  };

  // Text on several lines is painted word by word, each where the browser put it.
  range.selectNodeContents(node);
  const oneLine = range.getClientRects().length === 1 && !/^\s|\s$|\s\s|\n/.test(node.data);
  if (oneLine) paint(0, node.length);
  else for (const word of node.data.matchAll(/\S+/g)) paint(word.index, word.index + word[0].length);
}

/* --------------------------------- Behavior -------------------------------- */

function createDeleter(
  elements: Elements,
  getSettings: () => Settings,
  show: (phase: Phase, fade: boolean) => void,
  announce: (message: string) => void,
) {
  const { root, card, button, fill, ring } = elements;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let phase: Phase = "idle";
  let fades = false;
  let flight: Flight | null = null;
  let countdown: Animation | null = null;
  let timer = 0;
  buttonCount++;

  const setPhase = (next: Phase) => {
    phase = next;
    show(next, fades);
  };

  const reset = () => {
    flight = null;
    setMask(card, "");
    fill.style.clipPath = "";
    root.style.height = root.style.padding = root.style.margin = "";
    setPhase("idle");
  };

  const waitForUndo = () => {
    flight = null;
    setPhase("deleted");
    announce("deleted");
    countdown = ring.animate([{ strokeDashoffset: 0 }, { strokeDashoffset: RING_LENGTH }], {
      duration: getSettings().undoTime,
      fill: "forwards",
    });
    countdown.onfinish = close;
  };

  const finish = () => {
    setPhase("closed");
    getSettings().onDelete?.();
  };

  /** The Undo time is over: close the space, then hand over to onDelete. */
  const close = () => {
    if (document.activeElement === button) focusNeighbor(button);
    root.style.height = `${root.offsetHeight}px`;
    void root.offsetHeight; // starts the transition from the full height
    root.style.height = root.style.padding = root.style.margin = "0px";
    setPhase("closing");
    timer = window.setTimeout(finish, reducedMotion.matches ? 0 : CLOSE_DURATION);
  };

  /** Reads the accent once per delete, so a change in between never recolors a running one. */
  const readAccent = () => {
    root.style.removeProperty("--delete-fill");
    const accent = getComputedStyle(fill).backgroundColor;
    root.style.setProperty("--delete-fill", accent);
    root.style.setProperty("--delete-ink", getLuminance(accent) > LIGHT_ACCENT ? DARK_INK : "#fff");
  };

  const remove = () => {
    readAccent();
    fades = reducedMotion.matches;
    if (!fades) {
      flight = startFlight(elements, 1, waitForUndo);
      fades = !flight;
    }
    if (fades) waitForUndo();
    else setPhase("leaving");
  };

  const undo = () => {
    countdown?.cancel();
    announce("is back");
    if (fades) {
      reset();
    } else {
      setPhase("returning");
      // A new snapshot, because the card's size or theme may have changed meanwhile.
      timer = window.setTimeout(() => {
        flight = startFlight(elements, -1, reset);
        if (flight) return;
        fades = true;
        reset();
        card.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: "ease" });
      }, RETURN_DELAY);
    }
    getSettings().onUndo?.();
  };

  return {
    press() {
      if (phase === "idle") remove();
      else if (phase === "deleted") undo();
    },
    /** Resting the mouse on Undo stops the clock. */
    hold(on: boolean) {
      if (phase !== "deleted") return;
      if (on) countdown?.pause();
      else if (countdown?.playState === "paused") countdown.play();
    },
    destroy() {
      clearTimeout(timer);
      if (countdown) countdown.onfinish = null;
      countdown?.cancel();
      if (flight) endFlight(flight);
      // The Undo time was already over, so this delete still counts. Any other one is dropped.
      if (phase === "closing") finish();
      else if (phase !== "closed") reset();
      announce("");
      if (--buttonCount === 0) {
        sharedPainter?.release();
        sharedPainter = null;
      }
    },
  };
}

/** Keeps keyboard users in the list when the button they are on goes away. */
function focusNeighbor(button: HTMLButtonElement) {
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-delete-button]")).filter(
    (other) => other === button || !other.closest('[data-phase="closing"], [data-phase="closed"]'),
  );
  const index = buttons.indexOf(button);
  (buttons[index + 1] ?? buttons[index - 1])?.focus({ preventScroll: true });
}

/* --------------------------------- Component ------------------------------- */

export default function DeleteButton({
  children,
  label,
  onDelete,
  onUndo,
  undoTime = 4500,
  accent = "#006eff",
  theme = "auto",
  className = "",
}: DeleteButtonProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const fillRef = useRef<HTMLSpanElement>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  const settingsRef = useRef<Settings>({ undoTime });
  const deleterRef = useRef<ReturnType<typeof createDeleter>>(null);

  const [{ phase, fade }, setView] = useState({ phase: "idle" as Phase, fade: false });
  const [message, setMessage] = useState("");

  useEffect(() => {
    settingsRef.current = { onDelete, onUndo, undoTime };
  }, [onDelete, onUndo, undoTime]);

  useEffect(() => {
    const deleter = createDeleter(
      {
        root: rootRef.current!,
        body: bodyRef.current!,
        card: cardRef.current!,
        button: buttonRef.current!,
        fill: fillRef.current!,
        ring: ringRef.current!,
      },
      () => settingsRef.current,
      (phase, fade) => setView({ phase, fade }),
      setMessage,
    );
    deleterRef.current = deleter;
    return () => {
      deleter.destroy();
      deleterRef.current = null;
    };
  }, []);

  const gone = phase === "deleted" || phase === "closing";
  const lidOpen = phase === "leaving" || phase === "returning";

  return (
    <div
      ref={rootRef}
      data-delete
      data-phase={phase}
      data-theme={theme}
      hidden={phase === "closed"}
      className={`box-border ${LIGHT} [transition:height_.5s_cubic-bezier(.22,1,.36,1),margin_.5s_cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none ${phase === "closing" ? "overflow-hidden" : ""} ${className}`}
      style={{ "--delete-accent": accent } as CSSProperties}
    >
      <style href="delete-button" precedence="medium">
        {STYLES}
      </style>
      <div ref={bodyRef} className="relative">
        <div
          ref={cardRef}
          inert={phase !== "idle"}
          className={`flow-root ${MASK} ${fade ? "[transition:opacity_.3s]" : ""} ${fade && gone ? "opacity-0" : ""}`}
        >
          {children}
        </div>

        <div
          aria-hidden="true"
          className={`${BUTTON_LINE} pointer-events-none right-[140px] left-[18px] flex items-center text-[16px]/[1.5] text-(--delete-muted) [transition:opacity_.35s] ${gone ? "opacity-100" : "opacity-0"}`}
        >
          <span className="truncate">{label} deleted</span>
        </div>

        <button
          ref={buttonRef}
          data-delete-button
          type="button"
          aria-label={gone ? `Undo delete ${label}` : `Delete ${label}`}
          onClick={() => deleterRef.current?.press()}
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") deleterRef.current?.hold(true);
          }}
          onPointerLeave={() => deleterRef.current?.hold(false)}
          className={`group/delete ${BUTTON_LINE} right-[18px] z-2 cursor-pointer overflow-hidden rounded-[16px] border bg-(image:--delete-button) focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-(--delete-accent) motion-reduce:transition-none ${
            gone
              ? "w-[114px] border-(--delete-fill) text-(--delete-ink) [box-shadow:none]"
              : "w-[48px] border-(--delete-button-line) text-(--delete-button-ink) [box-shadow:inset_0_1px_0_#ffffff59,0_2px_5px_#0000002e]"
          } ${
            phase === "closing"
              ? "opacity-0 [transition:opacity_.2s]"
              : "[transition:width_.55s_cubic-bezier(.3,1.35,.45,1),border-color_.2s,box-shadow_.2s]"
          }`}
        >
          {/* Grows from the middle of the trash icon, 24px from the right. */}
          <span
            ref={fillRef}
            className={`absolute -inset-px bg-(--delete-fill,var(--delete-accent)) ${phase === "idle" ? "opacity-0" : "opacity-100"} ${fade ? "[transition:opacity_.3s]" : "[clip-path:circle(0_at_calc(100%_-_24px)_50%)]"}`}
          />
          <span className={`${BUTTON_FACE} w-[46px] ${gone ? "translate-y-[-14px] opacity-0" : ""}`}>
            <svg {...ICON} strokeWidth="1.7">
              <path
                d="M3.5 5.5h13M7.8 5.3V3.8c0-.6.4-1 1-1h2.4c.6 0 1 .4 1 1v1.5"
                className={`origin-[16px_5.5px] [transition:transform_.4s_cubic-bezier(.3,1.6,.5,1)] motion-reduce:transform-none! motion-reduce:transition-none ${lidOpen ? "transform-[rotate(34deg)_translateY(-1px)]" : "group-hover/delete:transform-[rotate(11deg)]"}`}
              />
              <path d="M5 8.3l.6 7.3c.1.9.8 1.6 1.7 1.6h5.4c.9 0 1.6-.7 1.7-1.6L15 8.3M8.5 10.5v3.7M11.5 10.5v3.7" />
            </svg>
          </span>
          <span
            className={`${BUTTON_FACE} w-[112px] gap-[9px] text-[16px]/[1.5] font-[530] text-(--delete-ink) ${gone ? "" : "translate-y-[14px] opacity-0"}`}
          >
            <svg {...ICON} strokeWidth="2.2">
              <circle cx="10" cy="10" r="7.5" opacity=".32" />
              <circle
                ref={ringRef}
                cx="10"
                cy="10"
                r="7.5"
                strokeDasharray={RING_LENGTH}
                transform="rotate(-90 10 10)"
              />
            </svg>
            Undo
          </span>
        </button>

        <div role="status" className="sr-only">
          {message && `${label} ${message}`}
        </div>
      </div>
    </div>
  );
}
