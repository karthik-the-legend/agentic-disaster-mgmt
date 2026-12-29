// The Earth on the website: NASA's Blue Marble on a sphere, drawn with plain WebGL and no
// library. The canvas fills the whole stage, so the Earth can move and grow behind the words.
// Nothing turns by itself, and nothing is drawn while the picture stays the same.
const VERT = `#version 300 es
in vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }`;
const FRAG = `#version 300 es
precision highp float;
uniform sampler2D map, near; uniform vec4 box; uniform float detail, close; uniform vec2 size, middle, look; uniform float radius, ready; uniform vec3 sun; out vec4 color;
const float PI = 3.14159265;
float line(float v, float w) { float d = abs(fract(v - .5) - .5) / w; return 1. - smoothstep(.3, 1.2, d); }
void main() {
  vec2 q = vec2(gl_FragCoord.x - middle.x, gl_FragCoord.y - (size.y - middle.y)) / radius;
  float r = length(q), px = 1. / radius; vec3 s = normalize(sun);
  float side = .5 + .5 * dot(normalize(vec3(q, .25)), s);
  float glow = r < 1. ? 0. : exp(-(r - 1.) * 24.) * .7 * mix(.22, 1., side) + exp(-(r - 1.) * 5.5) * .2 * side * side;
  vec4 sky = vec4(vec3(.26, .6, 1.) * glow, glow);
  if (r > 1. + px) { color = sky; return; }
  vec3 n = vec3(q, sqrt(max(0., 1. - r * r)));
  float t = look.y, y = n.y * cos(t) + n.z * sin(t), z = n.z * cos(t) - n.y * sin(t);
  float lon = atan(n.x, z) + look.x, lat = asin(clamp(y, -1., 1.));
  vec2 uv = vec2(fract(lon / (2. * PI) + .5), .5 - lat / PI);
  vec3 c = textureLod(map, uv, detail).rgb;
  if (close > 0.) { // a sharper picture of one region, faded at its edges
    vec2 g = (vec2(fract(lon / (2. * PI) + .5) * 360. - 180., degrees(lat)) - box.xy) / (box.zw - box.xy), e = smoothstep(vec2(0.), vec2(.08), g) * smoothstep(vec2(0.), vec2(.08), 1. - g);
    c = mix(c, textureLod(near, vec2(g.x, 1. - g.y), 0.).rgb, e.x * e.y * close);
  }
  float sea = smoothstep(.02, .15, c.b - c.r);
  c = mix(vec3(.05, .11, .2), mix(vec3(dot(c, vec3(.3, .59, .11))), c, 1.12) * (1. - .34 * smoothstep(.3, .85, c.r)) * vec3(.98, 1.02, 1.1) + vec3(.008, .02, .045), ready);
  // Lines every 15 degrees, fine enough to feel like a chart and not a cage.
  float w = max(px / max(n.z, .15) * 3.82, 1e-4); // one pixel, in steps of 15 degrees
  float grid = max(line(lat * 12. / PI, w), line(lon * 12. / PI, w / max(cos(lat), .08)) * step(abs(lat), 1.4));
  float lit = dot(n, s), day = mix(.1, 1.08, smoothstep(-.3, .85, lit)), rim = pow(1. - n.z, 3.2);
  c = c * day + vec3(.55, .78, 1.) * grid * .085 * (.35 + day);
  c += sea * ready * pow(max(dot(reflect(-s, n), vec3(0., 0., 1.)), 0.), 18.) * vec3(.22, .28, .32);
  c += vec3(.24, .56, 1.) * rim * mix(.18, .95, side);
  color = mix(vec4(c, 1.), sky, smoothstep(1. - px, 1. + px, r));
}`;
const RAD = Math.PI / 180, still = matchMedia("(prefers-reduced-motion:reduce)");

/** Where a place is, for a camera: [x, y, facing] in pixels. Facing below 0 is the far side. */
export function project(lon, lat, cam) {
  const a = (lon - cam.lon) * RAD, b = lat * RAD, s = cam.lat * RAD, y = Math.sin(b), z = Math.cos(b) * Math.cos(a);
  return [cam.x + cam.r * Math.cos(b) * Math.sin(a), cam.y - cam.r * (y * Math.cos(s) - z * Math.sin(s)), z * Math.cos(s) + y * Math.sin(s)];
}

/**
 * @param canvas  fills the stage
 * @param start   the first camera: { lon, lat, x, y, r, sun: [x, y, z] }, places in pixels
 * @param moved   called after each picture with the camera, to place the markers
 * @param near    { src, box: [west, south, east, north] }, a sharper picture, fetched when the camera first comes close
 * Gives null when the computer cannot draw it. The page then keeps its still picture.
 */
export function makeGlobe(canvas, { start, moved, small, src, near }) {
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;
  const cam = { ...start, sun: [...start.sun] };
  let goal = null, frame = 0, last = 0, slow = 0, ready = 0, img = null, close = null, asked = false, closeAt = 0, u, ratio = Math.min(devicePixelRatio, 1.5), wide = 0, high = 0;
  function build() {
    const program = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(program, s); }
    gl.bindAttribLocation(program, 0, "p");
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    u = Object.fromEntries(["size", "middle", "look", "radius", "ready", "sun", "near", "box", "detail", "close"].map((n) => [n, gl.getUniformLocation(program, n)]));
    gl.uniform1i(u.near, 1);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([10, 26, 46]));
    return true;
  }
  if (!build()) return null;
  const send = (unit, picture, wrap) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, picture);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  function paste() {
    send(0, img, gl.REPEAT);
    if (!ready) { ready = 1; draw(performance.now()); api.shown?.(); }
    ask();
  }
  // The small picture first, so that the Earth is never empty while the sharp one arrives.
  for (const url of [small, src]) {
    const next = new Image();
    next.onload = () => { if (!img || next.width > img.width) { img = next; if (!gl.isContextLost()) paste(); } };
    next.src = url;
  }
  function fetchNear() {
    asked = true;
    const next = new Image();
    next.onload = () => { close = next; closeAt = performance.now(); if (!gl.isContextLost()) { send(1, close, gl.CLAMP_TO_EDGE); ask(); } };
    next.src = near.src;
  }
  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
  function draw(now) {
    frame = 0;
    if (last && now - last < 200) { slow = Math.max(0, slow + (now - last > 40 ? 1 : -0.5)); if (slow > 14 && ratio > 0.7) { ratio *= 0.75; slow = 0; } } // draw less finely
    last = now;
    if (goal) {
      const t = Math.min(1, (now - goal.at) / goal.ms), k = ease(t);
      for (const n of ["lon", "lat", "x", "y", "r"]) cam[n] = goal.from[n] + (goal.to[n] - goal.from[n]) * k;
      cam.sun = goal.from.sun.map((v, i) => v + (goal.to.sun[i] - v) * k);
      if (t === 1) goal = null;
    }
    const w = Math.round(wide * ratio), h = Math.round(high * ratio);
    if (!w || !h) return;
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(u.size, w, h);
    gl.uniform2f(u.middle, cam.x * ratio, cam.y * ratio);
    gl.uniform1f(u.radius, cam.r * ratio);
    gl.uniform2f(u.look, cam.lon * RAD, cam.lat * RAD);
    gl.uniform3f(u.sun, ...cam.sun);
    gl.uniform1f(u.ready, ready);
    gl.uniform4f(u.box, ...near.box);
    gl.uniform1f(u.detail, img ? Math.max(0, Math.log2(img.width / (2 * Math.PI * cam.r * ratio))) : 0);
    const clear = close ? Math.min(1, (now - closeAt) / 400) : 0;
    gl.uniform1f(u.close, clear);
    if (!asked && cam.r > 0.7 * high && img) fetchNear();
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    moved(cam);
    if (goal || (close && clear < 1)) ask(); else last = 0;
  }
  const ask = () => { frame ||= requestAnimationFrame(draw); };
  new ResizeObserver(() => { wide = canvas.clientWidth; high = canvas.clientHeight; ask(); }).observe(canvas);
  wide = canvas.clientWidth; high = canvas.clientHeight;
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(frame); frame = 1; });
  canvas.addEventListener("webglcontextrestored", () => { frame = 0; build(); if (img) paste(); if (close) send(1, close, gl.CLAMP_TO_EDGE); });
  const api = {
    cam,
    /** Goes to another camera, the short way round. */
    fly(to, ms = 1500) {
      const lon = to.lon === undefined ? cam.lon : cam.lon + ((((to.lon - cam.lon) % 360) + 540) % 360) - 180, end = { ...cam, ...to, lon };
      if (still.matches || !ms) { Object.assign(cam, end); goal = null; } else goal = { from: { ...cam, sun: [...cam.sun] }, to: end, at: performance.now(), ms };
      ask();
    },
    nudge(lon, lat, zoom = 1) { goal = null; cam.lon += lon; cam.lat = Math.max(-75, Math.min(75, cam.lat + lat)); cam.r = Math.max(90, Math.min(4 * high, cam.r * zoom)); ask(); api.turned?.(); },
  };
  let grab = null;
  canvas.addEventListener("pointerdown", (e) => { grab = [e.clientX, e.clientY]; canvas.setPointerCapture(e.pointerId); });
  canvas.addEventListener("pointermove", (e) => {
    if (!grab) return;
    const k = 57 / cam.r;
    api.nudge((grab[0] - e.clientX) * k, (e.clientY - grab[1]) * k);
    grab = [e.clientX, e.clientY];
  });
  for (const n of ["pointerup", "pointercancel"]) canvas.addEventListener(n, () => { grab = null; });
  ask();
  return api;
}
