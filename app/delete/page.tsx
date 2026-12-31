"use client";

import { useEffect, useRef, useState } from "react";
import DeleteButton from "@/components/delete-button";

const RETURN_DELAY = 1000;

export default function DeleteDemo() {
  const [dark, setDark] = useState(false);
  const [deleted, setDeleted] = useState(false);

  useEffect(() => {
    if (!deleted) return;
    const timer = setTimeout(() => setDeleted(false), RETURN_DELAY);
    return () => clearTimeout(timer);
  }, [deleted]);

  return (
    <div className={dark ? "dark scheme-dark" : "scheme-light"}>
      <main className="grid min-h-svh grid-cols-1 place-items-center bg-white p-4 text-[#0b0b0c] dark:bg-black dark:text-[#fafafa]">
        <button
          type="button"
          aria-label={dark ? "Use light theme" : "Use dark theme"}
          onClick={() => setDark(!dark)}
          className="fixed top-3.5 right-3.5 grid size-10 cursor-pointer place-items-center rounded-xl border border-[#e6e6ea] focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-[#006eff] dark:border-[#29292d]"
        >
          <svg viewBox="0 0 20 20" className="size-5" aria-hidden="true">
            <path d="M16.5 11.8A7 7 0 018.2 3.5a7 7 0 108.3 8.3z" fill="currentColor" />
          </svg>
        </button>

        {/* 1.6 times bigger on wide screens. */}
        <div className="w-full max-w-[500px] rounded-[34px] border border-[#e6e6ea] bg-[#f5f5f8] p-2 min-[880px]:[zoom:1.6] dark:border-[#29292d] dark:bg-[#111113]">
          {/* Keeps the frame's height while the card is gone. */}
          <div className="h-[88px]">
            {!deleted && (
              <DeleteButton
                label="Launch notes"
                theme={dark ? "dark" : "light"}
                onDelete={() => setDeleted(true)}
              >
                {/* The right padding keeps text clear of the delete button. */}
                <div className="flex h-[88px] items-center gap-[15px] rounded-[25px] border border-[#e6e6ea] bg-white pr-[78px] pl-[13px] dark:border-[#29292d] dark:bg-[#1a1a1d]">
                  <Picture />
                  <div className="min-w-0">
                    <p className="truncate text-[17.5px] leading-[1.35] font-[570] tracking-[-0.025em]">
                      Launch notes
                    </p>
                    <p className="truncate text-[14.5px] leading-[1.4] text-[#62626a] dark:text-[#a2a2aa]">
                      Document, 14 pages
                    </p>
                  </div>
                </div>
              </DeleteButton>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}

/* --------------------------------- Picture --------------------------------- */

const VERTEX_SHADER = "attribute vec2 a; void main() { gl_Position = vec4(a, 0., 1.); }";

// A moon over four hills, lit from the top left.
const FRAGMENT_SHADER = `
precision highp float;
uniform float size;
vec3 L;

float hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * .1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
// A round body lit from L, drawn over v.
float ball(float v, vec2 u, vec2 c, float R, float glow) {
  vec2 q = u - c;
  float d = length(q);
  vec2 dir = q / max(d, 1e-4);
  float side = max(dot(dir, normalize(L.xy + 1e-4)), 0.) * length(L.xy);
  v += glow * exp(-max(d - R, 0.) * (7. + 4. * (1. - side))) * side * step(R, d) * max(.25, .55 + L.z);
  vec3 n = vec3(q / R, sqrt(max(1. - d * d / (R * R), 0.)));
  float lit = smoothstep(-.10, 1.02, dot(n, L));
  lit = lit * .98 + .05 * (1. - n.z);
  return mix(v, lit, smoothstep(R + .002, R - .002, d));
}
void main() {
  L = normalize(vec3(-.62, -.58, .42));
  vec2 p = vec2(gl_FragCoord.x, size - gl_FragCoord.y);
  vec2 u = p / size - .5; // 0 is the middle, y goes down
  float v = .05 + .09 * max(dot(u, L.xy), 0.);
  v = ball(v, u, vec2(.0, -.10), .235, .62);
  for (int i = 0; i < 4; i++) {
    float k = float(i), dir = mod(k, 2.) < .5 ? 1. : -1.;
    float e = .155 + k * .088 + .060 * sin(u.x * (3.6 + k * .5) * dir + k * 2.1) + .020 * sin(u.x * 8. - k * 2.);
    float slope = .060 * (3.6 + k * .5) * dir * cos(u.x * (3.6 + k * .5) * dir + k * 2.1);
    float face = clamp(.62 + .9 * slope * L.x * 2.2 - .38 * L.y * step(L.y, 0.) - .55 * max(L.y, 0.), .24, 1.)
      * clamp(.75 + L.z * .6, .12, 1.);
    float edge = face * exp(-max(u.y - e, 0.) * 8.5);
    v = mix(v * (1. - .3 * exp(-max(e - u.y, 0.) * 24.)), edge, smoothstep(e - .002, e + .002, u.y));
  }
  float g = hash(floor(p)) + hash(floor(p) + 71.7) - 1.;
  v = clamp(v + g * .40 * sqrt(max(v * (1. - v), 0.)), 0., 1.);
  vec3 col = mix(vec3(0., .35, .93), vec3(0., .44, 1.), smoothstep(0., .12, v));
  col = mix(col, vec3(.52, .77, 1.), smoothstep(.08, .55, v));
  col = mix(col, vec3(.97, .985, 1.), smoothstep(.5, .95, v));
  gl_FragColor = vec4(col, 1.);
}`;

/** Draws the picture once and hands back the graphics memory straight away. */
function drawPicture(target: HTMLCanvasElement) {
  const pixelRatio = Math.min(2, window.devicePixelRatio || 1);
  const size = Math.round(target.getBoundingClientRect().width * pixelRatio);
  target.width = target.height = size;

  const source = document.createElement("canvas");
  source.width = source.height = size;
  const gl = source.getContext("webgl", { alpha: false });
  if (!gl) return;
  const program = gl.createProgram();
  for (const [type, code] of [
    [gl.VERTEX_SHADER, VERTEX_SHADER],
    [gl.FRAGMENT_SHADER, FRAGMENT_SHADER],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, code);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const corner = gl.getAttribLocation(program, "a");
  gl.enableVertexAttribArray(corner);
  gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
  gl.uniform1f(gl.getUniformLocation(program, "size"), size);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  target.getContext("2d")?.drawImage(source, 0, 0);
  gl.getExtension("WEBGL_lose_context")?.loseContext();
}

function Picture() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvasRef.current) drawPicture(canvasRef.current);
  }, []);
  return <canvas ref={canvasRef} aria-hidden="true" className="size-[62px] flex-none rounded-2xl" />;
}
