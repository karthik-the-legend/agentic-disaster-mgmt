// The Earth on the website: one picture (NASA Blue Marble) on a sphere, drawn with
// plain WebGL. No library. It turns slowly, stops when it is out of sight, hidden or
// not wanted, and hands the page a flat picture when a computer cannot draw it.
const VERT = "attribute vec2 p;varying vec2 v;void main(){v=p;gl_Position=vec4(p,0.,1.);}";
const FRAG = `precision highp float;varying vec2 v;uniform sampler2D map;uniform vec2 look;uniform float zoom;uniform float ready;
void main(){
  vec2 q=v/zoom;float r=length(q);vec3 sun=normalize(vec3(-.55,.5,.75));
  if(r>1.){float g=exp(-(r-1.)*30.)*(.55+.45*dot(normalize(vec3(q,.2)),sun));gl_FragColor=vec4(vec3(.28,.66,1.)*g,g);return;}
  vec3 n=vec3(q,sqrt(1.-r*r));float a=look.y,s=sin(a),c=cos(a);
  vec3 e=vec3(n.x,n.y*c+n.z*s,n.z*c-n.y*s);
  float lon=atan(e.x,e.z)+look.x,lat=asin(clamp(e.y,-1.,1.));
  vec2 uv=vec2(fract(lon/6.2831853+.5),.5-lat/3.14159265);
  vec3 col=mix(vec3(.04,.1,.18),texture2D(map,uv).rgb*1.25+vec3(.01,.025,.05),ready);
  float day=clamp(dot(n,sun)*1.15+.32,.16,1.12);float rim=pow(1.-n.z,3.);
  float sea=smoothstep(.02,.16,col.b-col.r)*pow(max(dot(reflect(-sun,n),vec3(0.,0.,1.)),0.),22.)*.35*ready;
  gl_FragColor=vec4(col*day+vec3(.25,.6,1.)*rim*.75+sea,smoothstep(1.,.994,r));
}`;
const RAD = Math.PI / 180, still = matchMedia("(prefers-reduced-motion:reduce)");

/** canvas: where to draw. place(list): called after every frame with [x, y, front] for each point. */
export function makeGlobe(canvas, { points, place, small, src }) {
  const gl = canvas.getContext("webgl", { alpha: true, antialias: false, powerPreference: "low-power" });
  if (!gl) return null;
  const look = { lon: 78, lat: 18, zoom: 0.86 };
  let want = !still.matches, seen = true, frame = 0, last = 0, goal = null, ready = 0, u, ratio = Math.min(devicePixelRatio, 1.75), slow = 0;
  function build() {
    const program = gl.createProgram();
    for (const [type, code] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) { const s = gl.createShader(type); gl.shaderSource(s, code); gl.compileShader(s); gl.attachShader(program, s); }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(program, 0, "p");
    gl.vertexAttribPointer(gl.getAttribLocation(program, "p"), 2, gl.FLOAT, false, 0, 0);
    u = Object.fromEntries(["look", "zoom", "ready"].map((n) => [n, gl.getUniformLocation(program, n)]));
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, 1, 1, 0, gl.RGB, gl.UNSIGNED_BYTE, new Uint8Array([10, 26, 46]));
    return true;
  }
  if (!build()) return null;
  // The small picture comes first, so the Earth is not empty while the sharp one arrives.
  let img = null;
  const paste = () => {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, img);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    ready = 1;
    ask();
  };
  for (const url of [small, src]) {
    const next = new Image();
    next.onload = () => { if (!img || next.width > img.width) { img = next; if (!gl.isContextLost()) paste(); } };
    next.src = url;
  }

  function draw(now) {
    frame = 0;
    const dt = Math.min(60, now - (last || now)), size = Math.round(canvas.clientWidth * ratio);
    if (last && now - last < 200) { slow += now - last > 45 ? 1 : -0.5; slow = Math.max(0, slow); if (slow > 25 && ratio > 0.8) { ratio *= 0.75; slow = 0; } } // draw less finely
    last = now;
    if (canvas.width !== size) canvas.width = canvas.height = size;
    if (goal) {
      const t = Math.min(1, (now - goal.at) / goal.ms), k = 1 - (1 - t) ** 3;
      for (const n of ["lon", "lat", "zoom"]) look[n] = goal.from[n] + (goal.to[n] - goal.from[n]) * k;
      if (t === 1) goal = null;
    } else if (want) look.lon -= dt * 0.0035;
    gl.viewport(0, 0, size, size);
    gl.uniform2f(u.look, look.lon * RAD, look.lat * RAD);
    gl.uniform1f(u.zoom, look.zoom);
    gl.uniform1f(u.ready, ready);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    place(points.map(([lon, lat]) => {
      const a = (lon - look.lon) * RAD, b = lat * RAD, s = look.lat * RAD;
      const x = Math.cos(b) * Math.sin(a), y0 = Math.sin(b), z0 = Math.cos(b) * Math.cos(a);
      return [50 + 50 * look.zoom * x, 50 - 50 * look.zoom * (y0 * Math.cos(s) - z0 * Math.sin(s)), z0 * Math.cos(s) + y0 * Math.sin(s)];
    }));
    if (seen && !document.hidden && (goal || want)) ask(); else last = 0;
  }
  const ask = () => { frame ||= requestAnimationFrame(draw); };
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; if (seen) ask(); }).observe(canvas);
  document.addEventListener("visibilitychange", ask);
  new ResizeObserver(ask).observe(canvas);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); cancelAnimationFrame(frame); frame = 1; });
  canvas.addEventListener("webglcontextrestored", () => { frame = 0; build(); if (img) paste(); });
  const bound = () => { look.lat = Math.max(-75, Math.min(75, look.lat)); look.zoom = Math.max(0.7, Math.min(2.6, look.zoom)); ask(); };
  let grab = null;
  canvas.addEventListener("pointerdown", (e) => { grab = [e.clientX, e.clientY]; goal = null; want = false; canvas.setPointerCapture(e.pointerId); api.changed?.(); });
  canvas.addEventListener("pointermove", (e) => {
    if (!grab) return;
    const k = 115 / (canvas.clientWidth * look.zoom);
    look.lon -= (e.clientX - grab[0]) * k; look.lat += (e.clientY - grab[1]) * k; grab = [e.clientX, e.clientY];
    bound();
  });
  for (const n of ["pointerup", "pointercancel"]) canvas.addEventListener(n, () => { grab = null; });
  const api = {
    get turning() { return want; },
    turn(on) { want = on; goal = null; ask(); },
    nudge(lon, lat, zoom = 1) { goal = null; want = false; look.lon += lon; look.lat += lat; look.zoom *= zoom; bound(); },
    fly(lon, lat, zoom) {
      want = false;
      const from = { ...look }, to = { lon: look.lon + ((((lon - look.lon) % 360) + 540) % 360) - 180, lat, zoom };
      if (still.matches) { Object.assign(look, to); goal = null; } else goal = { from, to, at: performance.now(), ms: 1200 };
      ask();
    },
  };
  ask();
  return api;
}
