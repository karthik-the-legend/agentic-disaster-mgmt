// Server access, live updates, and settings kept in this browser.

export const state = {
  incidents: [], byId: new Map(), runs: new Map(), system: null,
  updatedAt: null, offline: false, selected: null,
};

export const saved = {
  get(key, fallback) {
    try { return JSON.parse(localStorage.getItem(`adms.${key}`)) ?? fallback; } catch { return fallback; }
  },
  set(key, value) { localStorage.setItem(`adms.${key}`, JSON.stringify(value)); },
};

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export async function api(path, { method = "GET", body } = {}) {
  const headers = {};
  if (body) headers["Content-Type"] = "application/json";
  const key = sessionStorage.getItem("adms.key");
  if (key) headers["X-API-Key"] = key;
  let res;
  try {
    res = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  } catch {
    setOffline(true);
    throw new ApiError("Cannot reach the ADMS server. Check that it is running, then try again.", 0);
  }
  setOffline(res.headers.has("X-From-Cache"));
  if (!res.ok) {
    const detail = (await res.json().catch(() => ({}))).detail;
    if (res.status === 401) throw new ApiError("This server needs an access key. Add it on the System tab.", 401);
    if (res.status === 429) throw new ApiError("Too many requests in the last minute. Wait a moment, then try again.", 429);
    throw new ApiError(typeof detail === "string" ? detail : "That did not work. Check the details and try again.", res.status);
  }
  return res.json();
}

const listeners = {};
export const on = (event, fn) => (listeners[event] ??= []).push(fn);
export const emit = (event, data) => (listeners[event] ?? []).forEach((fn) => fn(data));

function setOffline(value) {
  if (state.offline === value) return;
  state.offline = value;
  emit("offline", value);
}

export async function loadFeed() {
  const data = await api("/feed");
  state.incidents = data.incidents;
  state.byId = new Map(data.incidents.map((i) => [i.id, i]));
  state.updatedAt = data.updated_at;
  emit("feed");
}

export async function loadSystem() {
  state.system = await api("/sources");
  emit("system");
}

let retry = 0;
export function connect() {
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/live`);
  ws.onopen = () => {
    // Catch up on whatever happened while disconnected.
    if (retry) { loadFeed().catch(() => {}); loadSystem().catch(() => {}); }
    retry = 0;
  };
  ws.onmessage = async ({ data }) => {
    const msg = JSON.parse(data);
    if (msg.type === "feed_updated") {
      await Promise.all([loadFeed(), loadSystem()]).catch(() => {});
      emit("added", msg.data.added);
    } else if (msg.type === "run") {
      state.runs.set(msg.data.incident_id, msg.data);
      emit("run", msg.data);
      if (msg.data.state !== "running") loadFeed().catch(() => {});
    } else if (msg.type === "review_decision") {
      emit("reviewed", msg.data);
      loadFeed().catch(() => {});
    }
  };
  ws.onclose = () => {
    setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++));
    if (retry > 1) loadFeed().catch(() => {});
  };
}

export function distanceKm(aLat, aLon, bLat, bLon) {
  const r = Math.PI / 180;
  const s = Math.sin(((bLat - aLat) * r) / 2) ** 2
    + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLon - aLon) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(s));
}
