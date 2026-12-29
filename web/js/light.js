// Light on the globe: a soft key light, haze at the edge and the thin blue air
// around it. One shape is drawn, and each point of the screen is traced to the
// real globe, so the light stays on it at every tilt, zoom and window size.
// It is lighting only. It says nothing about the time of day or the weather.
const VERTEX = `#version 300 es
in vec2 at; out vec2 p; void main() { p = at; gl_Position = vec4(at, 0., 1.); }`;
const FRAGMENT = `#version 300 es
precision highp float;
in vec2 p; out vec4 color;
uniform mat4 back; uniform vec3 sun, air; uniform vec2 strength; // strength: all of it, the shade
void main() {
  vec4 a = back * vec4(p, -1., 1.), b = back * vec4(p, 1., 1.);
  vec3 from = a.xyz / a.w, ray = normalize(b.xyz / b.w - from);
  float along = -dot(from, ray), off = sqrt(max(0., dot(from, from) - along * along));
  float edge = max(fwidth(off), 1e-5), inside = 1. - smoothstep(1. - edge, 1. + edge * .5, off);
  vec3 near = from + ray * along;
  float side = .5 + .5 * dot(normalize(near + 1e-6), sun);
  // Outside: air that thins out quickly, brighter on the lit side.
  float glow = exp(-(off - 1.) * 26.) * .62 * mix(.35, 1., side) + exp(-(off - 1.) * 7.) * .16 * side;
  // Inside: shade away from the light, and haze towards the edge.
  vec3 n = from + ray * (along - sqrt(max(0., 1. - off * off)));
  float facing = clamp(-dot(n, ray), 0., 1.), lit = dot(n, sun);
  float shade = (1. - smoothstep(-.25, .7, lit)) * strength.y, haze = pow(1. - facing, 3.6) * .7 * mix(.45, 1., side);
  vec4 globe = vec4(air * haze, haze + shade * (1. - haze)), sky = vec4(air * glow, glow);
  color = mix(sky, globe, inside) * strength.x;
}`;

function invert(m) {
  const a = Array.from({ length: 4 }, (_, r) => [...Array.from({ length: 4 }, (_, c) => m[c * 4 + r]), ...[0, 1, 2, 3].map((c) => +(c === r))]);
  for (let c = 0; c < 4; c++) {
    let best = c;
    for (let r = c + 1; r < 4; r++) if (Math.abs(a[r][c]) > Math.abs(a[best][c])) best = r;
    if (!a[best][c]) return null;
    [a[c], a[best]] = [a[best], a[c]];
    const by = a[c][c];
    a[c] = a[c].map((v) => v / by);
    for (let r = 0; r < 4; r++) if (r !== c) { const f = a[r][c]; a[r] = a[r].map((v, k) => v - f * a[c][k]); }
  }
  return Float32Array.from({ length: 16 }, (_, k) => a[k % 4][4 + (k >> 2)]);
}
const less = (a, b) => a.map((v, i) => v - b[i]), unit = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
/** The place in the globe's own space that a point of the screen comes from. */
const point = (m, x, y, z) => { const v = [0, 1, 2, 3].map((r) => m[r] * x + m[4 + r] * y + m[8 + r] * z + m[12 + r]); return v.slice(0, 3).map((q) => q / v[3]); };

/** @param {() => boolean} dark whether the space around the globe is dark */
export function lightLayer(dark, { full = 4.2, none = 6 } = {}) {
  let map, program, buffer, u;
  return {
    id: "light", type: "custom", renderingMode: "2d",
    onAdd(owner, gl) {
      map = owner;
      program = gl.createProgram();
      for (const [kind, text] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
        const s = gl.createShader(kind);
        gl.shaderSource(s, text);
        gl.compileShader(s);
        gl.attachShader(program, s);
      }
      gl.bindAttribLocation(program, 0, "at");
      gl.linkProgram(program);
      // Lighting is decoration: if a graphics card refuses it, the map goes on without.
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { program = null; return; }
      u = Object.fromEntries(["back", "sun", "air", "strength"].map((n) => [n, gl.getUniformLocation(program, n)]));
      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    },
    onRemove(_, gl) { if (program) { gl.deleteProgram(program); gl.deleteBuffer(buffer); } program = null; },
    render(gl, { defaultProjectionData: d }) {
      const left = Math.min(1, Math.max(0, (none - map.getZoom()) / (none - full))) * d.projectionTransition;
      const back = program && left > 0.01 && invert(d.mainMatrix);
      if (!back) return;
      const ahead = unit(less(point(back, 0, 0, 1), point(back, 0, 0, -1)));
      const right = unit(less(point(back, 1, 0, 1), point(back, -1, 0, 1))), up = unit(less(point(back, 0, 1, 1), point(back, 0, -1, 1)));
      const sun = unit(ahead.map((v, i) => -v * 0.72 - right[i] * 0.5 + up[i] * 0.52));
      gl.useProgram(program);
      gl.uniformMatrix4fv(u.back, false, back);
      gl.uniform3fv(u.sun, sun);
      gl.uniform3fv(u.air, dark() ? [0.36, 0.66, 1] : [0.42, 0.68, 0.98]);
      gl.uniform2f(u.strength, left, dark() ? 0.42 : 0.24);
      gl.bindVertexArray?.(null);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.STENCIL_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
  };
}
