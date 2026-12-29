// Server access, live updates, and settings kept in this browser.

export const state = {
  records: [], incidents: [], byId: new Map(), runs: new Map(), system: null,
  updatedAt: null, offline: false, refreshing: false,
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
    if (res.status === 401) throw new ApiError("This server needs an access key. Add it in Settings.", 401);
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
  state.refreshing = state.system.refreshing;
  emit("system");
}

/** When a source last gave data. A check in which every source failed brings none. */
export function dataTime() {
  const times = (state.system?.sources ?? []).map((s) => s.last_success).filter(Boolean);
  return times.length ? times.reduce((a, b) => (new Date(a) > new Date(b) ? a : b)) : state.system ? null : state.updatedAt;
}
/** Whether the source a region depends on has ever answered. Until then a count of none means nothing. */
export function hasRead(region) {
  const list = (state.system?.sources ?? []).filter((s) => region !== "IN" || s.id === "sachet");
  return state.updatedAt !== null && list.some((s) => s.last_success);
}
/** The last check is so old that the list must not be read as current. */
export function isStale() {
  if (state.offline) return true;
  const at = dataTime();
  if (!at) return state.system?.sources.every((s) => s.ok === false) ?? false;
  return Date.now() - new Date(at) > 3000 * (state.system?.interval_s ?? 300);
}
function setRefreshing(value) {
  state.refreshing = value;
  emit("refreshing", value);
}
export async function refreshNow() {
  setRefreshing(true);
  try {
    const change = await api("/feed/refresh", { method: "POST" });
    await Promise.all([loadFeed(), loadSystem()]);
    return change;
  } finally { setRefreshing(false); }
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
      setRefreshing(false);
      emit("added", msg.data.added);
    } else if (msg.type === "refresh_started") {
      setRefreshing(true);
    } else if (msg.type === "outlines_updated") {
      loadFeed().catch(() => {});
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
    state.refreshing = false;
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

/** Incidents the agents have worked on, newest first. */
export async function loadRecords() {
  state.records = (await api("/incidents?limit=300")).incidents.map((r) => ({ ...r, severity: r.final_severity ?? r.severity }));
  emit("records");
}
