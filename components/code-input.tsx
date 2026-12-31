"use client";

import { OTPInput, REGEXP_ONLY_DIGITS } from "input-otp";
import {
  animate,
  motion,
  MotionConfig,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from "motion/react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ClipboardEvent, CSSProperties, KeyboardEvent } from "react";

export type CodeInputProps = {
  /** Number of digits, from 4 to 8. */
  length?: number;
  /** Gets the full code. Return true if it is right. An error counts as wrong. */
  onComplete: (code: string) => boolean | Promise<boolean>;
  /** Shown when the code is right. */
  successText?: string;
  /** Shown under the field when the code is wrong. */
  errorText?: string;
  /**
   * Color of the cursor, the ring and the grains. Any CSS color, also var(--primary).
   * One that is too dark to see in dark mode is made lighter. In light mode, one that is
   * too light to see on white is made darker for the cursor and the ring.
   */
  accent?: string;
  /** "auto" checks <html> first, then the system. */
  theme?: "auto" | "light" | "dark";
  disabled?: boolean;
  /** Extra CSS classes for the wrapper. */
  className?: string;
};

type Phase = "typing" | "checking" | "wrong" | "joining" | "verified";
type View = {
  phase: Phase;
  code: string;
  /** The last change made the code shorter, so the tile slides back. */
  back: boolean;
  /** The last code was wrong, and nothing was typed since. */
  failed: boolean;
  /** Width of the field once it says "Verified", in pixels. */
  smallWidth: number;
};
type Settings = Pick<CodeInputProps, "onComplete"> & { length: number; still: boolean };
type Elements = {
  box: HTMLElement;
  input: HTMLInputElement;
  paint: HTMLElement;
  canvas: HTMLCanvasElement;
  word: HTMLElement;
};

// Seconds.
const CHECK_DELAY = 0.26; // lets the last digit land first
const JOIN_DURATION = 0.17;
const SWEEP_DURATION = 0.68;
const SWEEP_REST = 0.09;
const FALL_DELAY = 0.15;
const FALL_DURATION = 0.47;
const KNOCK_DELAY = 0.042; // the knock goes from place to place
const NOD_DELAY = 0.07;

// Pixels.
const SMALL_WIDTH = 204;
const WORD_ROOM = 100; // the check mark, its gap and the space on both sides of the text
const GRAIN_SIZE = 1.3; // in pixels of the screen

const START: View = {
  phase: "typing",
  code: "",
  back: false,
  failed: false,
  smallWidth: SMALL_WIDTH,
};

const clamp = (value: number, from = 0, to = 1) => Math.min(to, Math.max(from, value));
const toDigits = (text: string) => text.replace(/\D/g, "");

/* ---------------------------------- Styles --------------------------------- */

// Dark colors are plain CSS because "auto" follows <html> first and the system second. Tailwind
// would need every color repeated for each case. The light ones are classes on the outer element.
// An accent that is too dark to see on the dark field, like black, is made lighter.
const DARK = `
  --code-ink: #fafafa;
  --code-line: #303036;
  --code-frame: #121214;
  --code-card: #202024;
  --code-dot: #5d5d66;
  --code-bad: #ff6b5e;
  @supports (color: oklch(from red l c h)) {
    --code-accent: oklch(from var(--code-accent-prop) max(l, .55) c h);
  }
  --code-ring: var(--code-accent);`;

// White text needs an accent darker than .25 (relative luminance). On a lighter one all three
// channels below drop to almost black. Being CSS, this follows every change of theme or accent.
const LUMINANCE = "(.2126 * r + .7152 * g + .0722 * b)";
const ON_ACCENT = `clamp(.0033, (.25 - ${LUMINANCE}) * 1000, 1)`;

// The ring and the cursor lie on a white tile in light mode and need 3:1 contrast there, which is a
// luminance of .3. A lighter accent is dimmed to just under that. A darker one is multiplied by 1.
const DIM = `min(1, .298 / max(.001, ${LUMINANCE}))`;
const STYLES = `
[data-code-input] {
  --code-accent: var(--code-accent-prop);
  --code-ring: var(--code-accent);
  --code-on-accent: #fff;
  @supports (color: color(from red srgb-linear r g b)) {
    --code-ring: color(from var(--code-accent) srgb-linear calc(r * ${DIM}) calc(g * ${DIM}) calc(b * ${DIM}));
    --code-on-accent: color(from var(--code-accent) srgb-linear ${ON_ACCENT} ${ON_ACCENT} ${ON_ACCENT});
  }
}
@media (prefers-color-scheme: dark) {
  html:not(.light, [data-theme="light"]) [data-code-input][data-theme="auto"] { ${DARK} }
}
html:is(.dark, [data-theme="dark"]) [data-code-input][data-theme="auto"],
[data-code-input][data-theme="dark"] { ${DARK} }
@keyframes code-blink { 0%, 55% { opacity: 1 } 60%, 95% { opacity: 0 } }`;
const LIGHT =
  "[--code-ink:#0b0b0c] [--code-line:#e4e4e9] [--code-frame:#f3f3f6] [--code-card:#fff] [--code-dot:#b9b9c2] [--code-bad:#d92d20]";

// Only for the small CSS transitions. Motion gets skipAnimations below.
const STILL = "motion-reduce:**:animate-none! motion-reduce:**:transition-none!";

// Everything that is smaller on phones.
const SIZES =
  "h-[100px] [--code-space:6px] rounded-[32px] [--code-cursor:32px] [--code-font:36px] [--code-radius:24px] max-[431px]:h-[88px] max-[431px]:[--code-space:5px] max-[431px]:rounded-[29px] max-[431px]:[--code-cursor:28px] max-[431px]:[--code-font:31px] max-[431px]:[--code-radius:21px]";

// The tile's two sides are placed on their own, so it can stretch on its way.
// It may bounce up to 6px past the first place, which keeps its ring inside the field.
const TILE =
  "absolute inset-y-0 left-[max(-6px,calc((var(--code-cell)_+_var(--code-gap))_*_var(--code-left)))] right-[calc(100%_-_var(--code-cell)_-_(var(--code-cell)_+_var(--code-gap))_*_var(--code-right))] rounded-(--code-radius) border border-(--code-line) bg-(--code-card) opacity-0 [--code-cell:calc((100%_-_(var(--code-length)_-_1)_*_var(--code-gap))_/_var(--code-length))] [transition:opacity_.2s,box-shadow_.2s]";
const TILE_FOCUS =
  "group-focus-within/code:opacity-100 group-focus-within/code:[box-shadow:0_0_0_2px_var(--code-ring)]";

// An empty place is a dot. The dot stretches into the cursor, then the digit takes over.
const DOT =
  "size-[8px] rounded-[5px] bg-(--code-dot) [grid-area:1/1] [transition:width_.25s_cubic-bezier(.3,1.4,.5,1),height_.3s_cubic-bezier(.3,1.4,.5,1),background_.2s,scale_.2s,opacity_.15s]";
const CURSOR =
  "group-focus-within/code:h-(--code-cursor) group-focus-within/code:w-[2.5px] group-focus-within/code:animate-[code-blink_1.1s_.5s_infinite] group-focus-within/code:bg-(--code-ring)";

// Inner corners close while the places join. The two outer ones stay round.
const INNER_CORNERS = "rounded-[calc(var(--code-radius)_*_var(--code-corner))]";

/* ---------------------------------- Motion --------------------------------- */

const EASE = [0.25, 0.1, 0.25, 1] as const; // the same as "ease" in CSS
const NOW = { duration: 0 };

// The front side of the tile is faster than the one behind it.
const TILE_FRONT = { duration: 0.26, ease: [0.3, 1.1, 0.4, 1] } as const;
const TILE_REAR = { duration: 0.42, ease: [0.3, 1.3, 0.45, 1] } as const;
const TILE_FORWARD = { "--code-left": TILE_REAR, "--code-right": TILE_FRONT };
const TILE_BACK = { "--code-left": TILE_FRONT, "--code-right": TILE_REAR };

const JOIN = {
  "--code-open": { duration: 0.38, ease: [0.3, 1.1, 0.4, 1] },
  "--code-corner": { duration: 0.38, ease: EASE },
} as const;
const SHRINK = { duration: 0.7, ease: [0.3, 1.25, 0.4, 1] } as const;
const WORD_IN = {
  opacity: { duration: 0.3, delay: 0.16, ease: EASE },
  y: { duration: 0.55, delay: 0.16, ease: [0.3, 1.4, 0.5, 1] },
} as const;
const CHECK_IN = { duration: 0.4, delay: 0.34, ease: EASE } as const;

// These run from 0 to 1, and the steps below are read from that. Keyframes would ease every step
// on its own, which looks different.
const POP = { duration: 0.33, ease: [0.2, 0.8, 0.3, 1] } as const;
const POP_STEPS = [0, 0.6, 1];
const KNOCK = { duration: 0.43, ease: [0.3, 0.7, 0.3, 1] } as const;
const KNOCK_STEPS = [0, 0.25, 0.6, 1];
const FALL = { duration: FALL_DURATION, ease: [0.45, 0, 0.8, 0.5] } as const;
const FALL_STEPS = [0, 0.28, 1];

/* ----------------------------------- Grain --------------------------------- */

/** Draws light over a hill in white, for any color behind it. Sharp, with grain on top. */
function paintLight(context: OffscreenCanvasRenderingContext2D, columns: number, rows: number) {
  const { width, height } = context.canvas;
  const noise = new Float32Array(columns * rows);
  for (let i = 0; i < noise.length; i++) noise[i] = Math.random() + Math.random() - 1;
  const image = context.createImageData(width, height);
  const pixels = image.data.fill(255);

  // Per column: the hill, how steep it is, the light in the sky, and the nearest grains.
  const across = Array.from({ length: width }, (_, column) => {
    const x = column / width;
    const slope = (0.16 * 7.2 * Math.cos(x * 7.2 + 0.6) * height) / width;
    const grain = clamp(((column + 0.5) * columns) / width - 0.5, 0, columns - 1);
    const left = Math.floor(grain);
    return {
      hill: 0.8 + 0.16 * Math.sin(x * 7.2 + 0.6),
      sharpness: height / Math.hypot(1, slope), // the edge is one pixel wide, also on a slope
      sky: 0.44 * Math.exp(-(((x - 0.5) * 3.4) ** 2) * 1.1),
      left,
      right: Math.min(left + 1, columns - 1),
      mix: grain - left,
    };
  });

  for (let row = 0, i = 3; row < height; row++) {
    const y = row / height;
    const fade = Math.exp(-(((y + 0.25) * 1.5) ** 2) * 1.1);
    const grain = clamp(((row + 0.5) * rows) / height - 0.5, 0, rows - 1);
    const above = Math.floor(grain) * columns;
    const below = Math.min(Math.floor(grain) + 1, rows - 1) * columns;
    const mix = grain - Math.floor(grain);
    for (let column = 0; column < width; column++, i += 4) {
      const { hill, sharpness, sky, left, right, mix: mixX } = across[column];
      let light = sky * fade;
      const covered = clamp((y - hill) * sharpness + 0.5);
      if (covered > 0) {
        const land = 0.62 * Math.exp(-Math.max(0, y - hill) * 7);
        light += (Math.max(light, land) - light) * covered;
      }
      const top = noise[above + left] + (noise[above + right] - noise[above + left]) * mixX;
      const bottom = noise[below + left] + (noise[below + right] - noise[below + left]) * mixX;
      const speck = top + (bottom - top) * mix;
      pixels[i] = 255 * clamp(light + speck * 0.36 * Math.sqrt(light * (1 - light)));
    }
  }
  context.putImageData(image, 0, 0);
}

/**
 * Prepares the picture. The returned function shows it from the left up to `front`, in grains, or
 * all of it without `front`. All of it is only the white part, and the accent behind it is CSS.
 */
function createGrain(canvas: HTMLCanvasElement, width: number, height: number, accent: string) {
  const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.max(1, Math.round(width * pixelRatio));
  canvas.height = Math.max(1, Math.round(height * pixelRatio));
  canvas.style.width = `${width}px`;
  const columns = Math.ceil(canvas.width / GRAIN_SIZE);
  const rows = Math.ceil(canvas.height / GRAIN_SIZE);

  const context = canvas.getContext("2d");
  const light = new OffscreenCanvas(canvas.width, canvas.height).getContext("2d");
  const mask = new OffscreenCanvas(columns, rows).getContext("2d");
  if (!context || !light || !mask) return () => {};
  paintLight(light, columns, rows);

  // One pixel per grain, so a frame only touches a few of them.
  const image = mask.createImageData(columns, rows);
  const edges = new Float32Array(columns * rows); // when the front reaches each grain
  for (let i = 0; i < edges.length; i++) {
    edges[i] = (i % columns) / columns + (Math.random() - 0.5) * 0.4;
  }
  return (front?: number) => {
    context.globalCompositeOperation = "copy";
    if (front === undefined) {
      context.drawImage(light.canvas, 0, 0);
      return;
    }
    for (let i = 0; i < edges.length; i++) image.data[i * 4 + 3] = edges[i] < front ? 255 : 0;
    mask.putImageData(image, 0, 0);
    context.drawImage(mask.canvas, 0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "source-in";
    context.fillStyle = accent;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalCompositeOperation = "source-atop";
    context.drawImage(light.canvas, 0, 0);
  };
}

/* --------------------------------- Behavior -------------------------------- */

function createField(
  { box, input, paint, canvas, word }: Elements,
  getSettings: () => Settings,
  initial: View,
  show: (view: View) => void,
) {
  let view = initial;
  let alive = true;
  let timer = 0;
  let sweeping: { stop: () => void } | null = null;

  const update = (change: Partial<View>) => {
    if (!alive) return;
    view = { ...view, ...change };
    show(view);
  };
  const getCells = () => Array.from(box.querySelectorAll("[data-cell]"));
  // After destroy() the timer is gone, so whatever waits here never goes on.
  const wait = (seconds: number) =>
    new Promise<void>((resolve) => {
      timer = window.setTimeout(resolve, seconds * 1000);
    });

  /** The accent sweeps in from the left, and each digit changes color as it passes. */
  const sweep = (draw: ReturnType<typeof createGrain>) =>
    new Promise<void>((resolve) => {
      const cells = getCells();
      const drawAt = (progress: number) => {
        const front = progress * progress * (3 - 2 * progress) * 1.42 - 0.21;
        draw(front);
        cells.forEach((cell, i) => {
          cell.toggleAttribute("data-lit", front > (i + 0.62) / cells.length);
        });
      };
      const finish = () => {
        draw();
        paint.toggleAttribute("data-painted", true);
        for (const cell of cells) cell.toggleAttribute("data-lit", true);
        resolve();
      };
      if (getSettings().still) finish();
      else {
        sweeping = animate(0, 1, {
          duration: SWEEP_DURATION,
          ease: "linear",
          onUpdate: drawAt,
          onComplete: finish,
        });
      }
    });

  const accept = async () => {
    const { still } = getSettings();
    // This takes a few frames, so it comes first, while nothing slides yet.
    const accent = getComputedStyle(paint).color;
    const draw = createGrain(canvas, paint.clientWidth, paint.clientHeight, accent);
    update({ phase: "joining" });
    await wait(still ? 0 : JOIN_DURATION);
    await sweep(draw);
    await wait(still ? 0 : SWEEP_REST);
    // A long text gets a wider pill, but never wider than the field was.
    const widest = Math.max(SMALL_WIDTH, box.offsetWidth);
    update({
      phase: "verified",
      smallWidth: clamp(word.scrollWidth + WORD_ROOM, SMALL_WIDTH, widest),
    });
  };

  const reject = async () => {
    const { still, length } = getSettings();
    update({ phase: "wrong", failed: true });
    if (!still) await wait(FALL_DELAY + (length - 1) * KNOCK_DELAY + FALL_DURATION);
    update({ phase: "typing", code: "", back: false });
    // Back to the field, unless the visitor went somewhere else in the meantime.
    if (!document.activeElement || document.activeElement === document.body) {
      input.readOnly = false; // before the focus, so a phone sees a field it can type in
      input.focus({ preventScroll: true });
    }
  };

  const check = async () => {
    input.blur();
    update({ phase: "checking" });
    let right = false;
    try {
      right = await getSettings().onComplete(view.code);
    } catch {
      // Counts as wrong, so the visitor can try again.
    }
    if (!alive) return;
    if (right) await accept();
    else await reject();
  };

  return {
    type(text: string) {
      if (view.phase !== "typing") return;
      const { length } = getSettings();
      const code = text.slice(0, length);
      // input-otp selects the last digit of a full code, so one key too many would replace it.
      const extra = code.length === length && view.code.length === length;
      if (extra && code.slice(0, -1) === view.code.slice(0, -1)) return;
      update({ code, back: code.length < view.code.length, failed: false });
      clearTimeout(timer);
      if (code.length === length) timer = window.setTimeout(check, CHECK_DELAY * 1000);
    },
    destroy() {
      clearTimeout(timer);
      sweeping?.stop();
      // React can hide a page and show it again later. A check that was cut off starts over.
      if (view.phase !== "verified" && view.code.length >= getSettings().length) {
        canvas.width = canvas.height = 0;
        paint.removeAttribute("data-painted");
        for (const cell of getCells()) cell.removeAttribute("data-lit");
        update(START);
      }
      alive = false;
    },
  };
}

/* ----------------------------------- Parts --------------------------------- */

type DigitProps = { char: string; index: number; count: number; phase: Phase; still: boolean };

function Digit({ char, index, count, phase, still }: DigitProps) {
  const pop = useMotionValue(still ? 1 : 0);
  const nod = useMotionValue(0);
  const fall = useMotionValue(0);
  const fade = useMotionValue(0);
  const away = useMotionValue(0);

  const popY = useTransform(pop, POP_STEPS, [26, -4, 0]);
  const popScale = useTransform(pop, POP_STEPS, [0.55, 1.06, 1]);
  const popOpacity = useTransform(pop, POP_STEPS, [0, 1, 1]);
  const fallY = useTransform(fall, FALL_STEPS, [0, -7, 70]);
  const rotate = useTransform(fall, FALL_STEPS, [0, 0, index % 2 ? 24 : -20]);
  const color = useTransform(() => (fall.get() > 0 ? "var(--code-bad)" : "inherit"));
  const x = useTransform(() => away.get() * ((count - 1) / 2 - index) * 14);
  const y = useTransform(() => popY.get() + nod.get() + fallY.get());
  const scale = useTransform(() => popScale.get() * (1 - 0.3 * away.get()));
  const opacity = useTransform(() => popOpacity.get() * (1 - fade.get()));

  useLayoutEffect(() => {
    if (still) return;
    pop.set(0);
    const popping = animate(pop, 1, POP);
    return () => popping.stop();
  }, [char, pop, still]);

  useLayoutEffect(() => {
    if (phase === "verified") {
      const animations = [
        animate(fade, 1, still ? NOW : { duration: 0.16, ease: EASE }),
        animate(away, 1, still ? NOW : { duration: 0.3, ease: EASE }),
      ];
      return () => animations.forEach((animation) => animation.stop());
    }
    if (still) return;
    if (phase === "checking") {
      const nodding = animate(nod, [0, -9, 0, 0], {
        duration: 0.8,
        times: [0, 0.28, 0.6, 1],
        ease: "easeInOut",
        delay: index * NOD_DELAY,
        repeat: Infinity,
      });
      return () => {
        nodding.stop();
        nod.set(0);
      };
    }
    if (phase === "wrong") {
      const falling = animate(fall, 1, { ...FALL, delay: FALL_DELAY + index * KNOCK_DELAY });
      return () => falling.stop();
    }
  }, [phase, index, still, nod, fall, fade, away]);

  return (
    <motion.span
      data-digit
      className="relative z-2 [grid-area:1/1]"
      style={{ x, y, scale, rotate, opacity, color }}
    >
      {char}
    </motion.span>
  );
}

type CellProps = Omit<DigitProps, "char"> & { char: string | null; isNext: boolean };

function Cell({ char, isNext, ...place }: CellProps) {
  const { index, count, phase, still } = place;
  const joined = phase === "joining" || phase === "verified";
  const knock = useMotionValue(0);
  const x = useTransform(knock, KNOCK_STEPS, [0, 7, -4, 0]);
  const rotate = useTransform(knock, KNOCK_STEPS, [0, 5, -2.5, 0]);

  useLayoutEffect(() => {
    if (phase !== "wrong" || still) return;
    const knocking = animate(knock, 1, { ...KNOCK, delay: index * KNOCK_DELAY });
    return () => {
      knocking.stop();
      knock.set(0);
    };
  }, [phase, index, still, knock]);

  return (
    <motion.span
      data-cell
      style={{ x, rotate }}
      className={`relative grid min-w-0 flex-1 place-items-center border text-(length:--code-font)/[1] font-[540] tracking-[-0.04em] text-(--code-ink) tabular-nums data-lit:text-(--code-on-accent) [transition:background_.2s,border-color_.25s,color_.25s] ${INNER_CORNERS} ${
        index === 0 ? "rounded-l-(--code-radius)" : ""
      } ${index === count - 1 ? "rounded-r-(--code-radius)" : ""} ${
        char ? "bg-(--code-card) data-lit:bg-transparent" : ""
      } ${char && !joined ? "border-(--code-line)" : "border-transparent"} ${joined ? "" : "z-1 overflow-hidden"}`}
    >
      <span className={`${DOT} ${char ? "scale-0 opacity-0" : ""} ${isNext ? CURSOR : ""}`} />
      {char && <Digit char={char} {...place} />}
    </motion.span>
  );
}

/* --------------------------------- Component ------------------------------- */

export default function CodeInput({
  length = 6,
  onComplete,
  successText = "Verified",
  errorText = "That code isn’t right. Try again.",
  accent = "#006eff",
  theme = "auto",
  disabled = false,
  className = "",
}: CodeInputProps) {
  const count = clamp(Math.round(length), 4, 8);
  const still = useReducedMotion() ?? false;

  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const paintRef = useRef<HTMLSpanElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wordRef = useRef<HTMLSpanElement>(null);
  const settingsRef = useRef<Settings>({ onComplete, length: count, still });
  const viewRef = useRef(START);
  const fieldRef = useRef<ReturnType<typeof createField>>(null);
  const statusId = useId();

  const [{ phase, code, back, failed, smallWidth }, setView] = useState(START);

  useEffect(() => {
    settingsRef.current = { onComplete, length: count, still };
  }, [onComplete, count, still]);

  useEffect(() => {
    const input = inputRef.current!;
    const field = createField(
      {
        box: boxRef.current!,
        input,
        paint: paintRef.current!,
        canvas: canvasRef.current!,
        word: wordRef.current!,
      },
      () => settingsRef.current,
      viewRef.current,
      (view) => {
        viewRef.current = view;
        setView(view);
      },
    );
    fieldRef.current = field;
    // The browser may have filled the field before React was ready.
    if (input.value !== viewRef.current.code) field.type(toDigits(input.value));
    return () => {
      field.destroy();
      fieldRef.current = null;
    };
  }, []);

  const joined = phase === "joining" || phase === "verified";
  const verified = phase === "verified";
  const place = Math.min(code.length, count - 1);

  /** A whole code replaces what is there. input-otp has already added anything shorter. */
  const handlePaste = (event: ClipboardEvent) => {
    const digits = toDigits(event.clipboardData.getData("text/plain"));
    if (digits.length >= count) fieldRef.current?.type(digits);
  };
  // Digits are only added and removed at the end, so the caret stays there.
  const handleKeyDown = (event: KeyboardEvent) => {
    if (/^(Arrow|Home|End)/.test(event.key)) event.preventDefault();
  };
  const handleClick = () => inputRef.current?.setSelectionRange(code.length, code.length);

  return (
    <MotionConfig skipAnimations={still}>
      <div
        data-code-input
        data-theme={theme}
        className={`${LIGHT} ${STILL} ${disabled && phase === "typing" ? "opacity-50" : ""} ${className}`}
        style={{ "--code-accent-prop": accent, "--code-length": count } as CSSProperties}
      >
        <style href="code-input" precedence="medium">
          {STYLES}
        </style>
        <motion.div
          ref={boxRef}
          initial={false}
          // Places keep their size, so a longer code makes a wider field: 456px for 6 digits.
          animate={{ maxWidth: verified ? smallWidth : count * 74 + 12 }}
          transition={SHRINK}
          className={`group/code relative isolate mx-auto w-full touch-manipulation border border-(--code-line) bg-(--code-frame) [transition:border-color_.3s] ${SIZES}`}
        >
          <OTPInput
            ref={inputRef}
            value={code}
            onChange={(text) => fieldRef.current?.type(text)}
            maxLength={count}
            pattern={REGEXP_ONLY_DIGITS}
            pasteTransformer={toDigits}
            inputMode="numeric"
            autoComplete="one-time-code"
            aria-label={`${count} digit code`}
            aria-describedby={statusId}
            aria-invalid={failed || undefined}
            disabled={disabled}
            readOnly={phase !== "typing"}
            tabIndex={verified ? -1 : undefined}
            onPaste={handlePaste}
            onKeyDown={handleKeyDown}
            onClick={handleClick}
            containerClassName="size-full p-[8px]"
            render={({ slots }) => (
              <motion.div
                aria-hidden="true"
                initial={false}
                animate={{ "--code-open": joined ? 0 : 1, "--code-corner": joined ? 0 : 1 }}
                transition={JOIN}
                className="relative flex h-full gap-(--code-gap) [--code-gap:calc(var(--code-space)_*_var(--code-open))]"
              >
                <motion.span
                  initial={false}
                  animate={{ "--code-left": place, "--code-right": place }}
                  transition={back ? TILE_BACK : TILE_FORWARD}
                  className={`${TILE} ${code.length < count ? TILE_FOCUS : ""}`}
                />
                {slots.map(({ char }, i) => (
                  <Cell
                    key={i}
                    char={char}
                    isNext={i === code.length}
                    index={i}
                    count={count}
                    phase={phase}
                    still={still}
                  />
                ))}
                <span
                  ref={paintRef}
                  className={`absolute inset-0 overflow-hidden rounded-(--code-radius) text-(--code-accent) data-painted:bg-(--code-accent) ${joined ? "z-1" : "z-0"}`}
                >
                  <canvas ref={canvasRef} className="absolute top-0 left-1/2 h-full -translate-x-1/2" />
                </span>
              </motion.div>
            )}
          />

          <motion.span
            aria-hidden="true"
            initial={false}
            animate={{ opacity: verified ? 1 : 0, y: verified ? 0 : 12 }}
            transition={verified ? WORD_IN : NOW}
            className="pointer-events-none absolute inset-0 z-4 flex items-center justify-center gap-[10px] px-[24px] text-[21px]/[1.5] font-[560] tracking-[-0.025em] text-(--code-on-accent)"
          >
            <svg
              viewBox="0 0 26 26"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="size-[26px] flex-none"
            >
              <motion.path
                d="M5.5 13.8l5 5L21 7.5"
                strokeDasharray="24"
                initial={false}
                animate={{ strokeDashoffset: verified ? 0 : 24 }}
                transition={verified ? CHECK_IN : NOW}
              />
            </svg>
            {/* Tight letter spacing pushes the last letter out a little. The 2px keep it whole. */}
            <span ref={wordRef} className="-mr-[2px] truncate pr-[2px]">
              {successText}
            </span>
          </motion.span>
        </motion.div>

        <div
          aria-hidden="true"
          className={`mt-[14px] min-h-[26px] text-center text-[15.5px]/[1.5] text-balance text-(--code-bad) [transition:opacity_.25s,translate_.3s] ${failed ? "" : "translate-y-[-5px] opacity-0"}`}
        >
          {errorText}
        </div>
        <div id={statusId} role="status" className="sr-only">
          {failed ? errorText : joined ? successText : ""}
        </div>
      </div>
    </MotionConfig>
  );
}
