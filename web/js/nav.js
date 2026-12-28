// Moving between views. app.js fills these in, so views need not import it.
export const nav = {
  view: "overview", params: {},
  go(view, params) { location.hash = href(view, params).slice(1); },
  openAlert() {}, closeAlert() {}, report() {}, emergency() {},
};
export function href(view, params = {}) {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== "" && v != null)).toString();
  return `#/${view}${q ? `?${q}` : ""}`;
}
export function parse(hash) {
  const [path, q] = hash.replace(/^#\/?/, "").split("?");
  return { view: path, params: Object.fromEntries(new URLSearchParams(q)) };
}
