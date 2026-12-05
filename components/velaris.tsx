"use client";

import { useEffect, useRef, useState } from "react";

// Animated WebGL simplex-noise gradient with vignette and film grain.
const vertexShaderGLSL = `
attribute vec2 position;
varying vec2 vUv;
void main() {
  vUv = position * 0.5 + 0.5;
  gl_Position = vec4(position, 0.0, 1.0);
}
`;

const fragmentShaderGLSL = `
precision highp float;
varying vec2 vUv;

uniform vec2  u_resolution;
uniform float u_time;
uniform float u_grain;
uniform vec3  u_colors[4];
uniform vec3  u_bg;

vec3 permute(vec3 x) { return mod(((x*34.0)+1.0)*x, 289.0); }

float snoise(vec2 v){
  const vec4 C = vec4(0.211324865405187, 0.366025403784439,
           -0.577350269189626, 0.024390243902439);
  vec2 i  = floor(v + dot(v, C.yy) );
  vec2 x0 = v -   i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute( permute( i.y + vec3(0.0, i1.y, 1.0 ))
  + i.x + vec3(0.0, i1.x, 1.0 ));
  vec3 m = max(0.5 - vec3(dot(x0,x0), dot(x12.xy,x12.xy),
    dot(x12.zw,x12.zw)), 0.0);
  m = m*m ;
  m = m*m ;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * ( a0*a0 + h*h );
  vec3 g;
  g.x  = a0.x  * x0.x  + h.x  * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

void main() {
  vec2 uv = vUv;
  float ratio = u_resolution.x / u_resolution.y;
  vec2 p = uv - 0.5;
  p.x *= ratio;

  float t = u_time * 0.1;

  float n1 = snoise(p * 0.4 + vec2(t * 0.2, -t * 0.3));
  float n2 = snoise(p * 0.55 + vec2(-t * 0.15, t * 0.25) + n1 * 0.25);
  float n3 = snoise(p * 0.75 + vec2(t * 0.1, -t * 0.2) + n2 * 0.2);

  vec3 col = u_bg;

  float dist = length(p) * 1.5;
  float vignette = 1.0 - smoothstep(0.3, 1.2, dist);

  col = mix(col, u_colors[0], smoothstep(-0.2, 0.5, n1) * 0.85);
  col = mix(col, u_colors[1], smoothstep(-0.1, 0.6, n2) * 0.7);
  col = mix(col, u_colors[2], smoothstep(-0.3, 0.4, n3) * 0.6);
  col = mix(col, u_colors[3], smoothstep(0.0, 0.7, n1 * n2) * 0.5);

  float glow = smoothstep(0.8, 0.0, dist) * 0.3;
  col += u_colors[1] * glow;

  col = mix(col * 0.2, col, vignette);

  float grain = fract(sin(dot(uv, vec2(12.9898, 78.233))) * 43758.5453 + u_time);
  col += (grain - 0.5) * u_grain * 0.1;

  gl_FragColor = vec4(col, 1.0);
}
`;

// Fallback until the theme is read (and when WebGL/DOM vars are missing): zinc monochrome.
const ZINC = ["#71717a", "#3f3f46", "#27272a", "#09090b"];

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  const h = hex.trim().replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
};
const hex = (c: Rgb) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
const mix = (a: string, b: string, t: number) => { const [x, y] = [rgb(a), rgb(b)]; return hex(x.map((v, i) => v + (y[i] - v) * t) as Rgb); };

// Panel colours from the active theme (--primary / --bg set by globals.css, data-theme on <html>). Always a dark panel: white text sits on it.
function themePalette(): string[] {
  const css = getComputedStyle(document.documentElement);
  const primary = css.getPropertyValue("--primary"), bg = css.getPropertyValue("--bg");
  if (!/^\s*#[0-9a-f]{6}\s*$/i.test(primary + "") || !/^\s*#[0-9a-f]{6}\s*$/i.test(bg + "")) return ZINC;
  if (document.documentElement.dataset.scheme === "dark") return [mix(primary, bg, 0.55), mix(primary, bg, 0.75), mix(primary, bg, 0.88), bg];
  return [mix(primary, "#ffffff", 0.35), primary, mix(primary, "#000000", 0.3), mix(primary, "#000000", 0.6)];
}

const hexToRgb = (h: string): Rgb => rgb(h).map((v) => v / 255) as Rgb;

export function Velaris({
  speed = 2,
  grain = 0.3,
  className = "",
  children,
}: {
  speed?: number;
  grain?: number;
  className?: string;
  children?: React.ReactNode;
}) {
  const [colors, setColors] = useState(ZINC);
  const bg = colors[3];
  useEffect(() => {
    const sync = () => setColors(themePalette());
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => mo.disconnect();
  }, []);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const gl = canvas?.getContext("webgl");
    if (!canvas || !container || !gl) return; // no WebGL: themed background on the container shows

    const shader = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, shader(gl.VERTEX_SHADER, vertexShaderGLSL));
    gl.attachShader(program, shader(gl.FRAGMENT_SHADER, fragmentShaderGLSL));
    gl.linkProgram(program);
    gl.useProgram(program);

    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, "position");
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    const loc = (name: string) => gl.getUniformLocation(program, name);
    gl.uniform1f(loc("u_grain"), grain);
    gl.uniform3f(loc("u_bg"), ...hexToRgb(bg));
    gl.uniform3fv(loc("u_colors"), new Float32Array(colors.slice(0, 4).flatMap(hexToRgb)));
    const uRes = loc("u_resolution");
    const uTime = loc("u_time");

    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0;
    const render = (t: number) => {
      gl.uniform2f(uRes, canvas.width, canvas.height);
      gl.uniform1f(uTime, t * 0.001 * speed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      if (!still) raf = requestAnimationFrame(render);
    };

    const ro = new ResizeObserver(() => {
      const dpr = Math.min(devicePixelRatio, 2);
      canvas.width = container.clientWidth * dpr;
      canvas.height = container.clientHeight * dpr;
      gl.viewport(0, 0, canvas.width, canvas.height);
      if (still) render(0);
    });
    ro.observe(container);
    raf = requestAnimationFrame(render);

    return () => {
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [bg, colors, speed, grain]);

  return (
    <div ref={containerRef} className={`relative overflow-hidden ${className}`} style={{ background: bg }}>
      <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 size-full" />
      <div className="relative z-10 size-full">{children}</div>
    </div>
  );
}
