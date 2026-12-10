// Visitor counting is off unless the site owner switches it on in js/config.js.
// It loads nothing and sends nothing by default, and it always respects a
// browser's "Do Not Track" and "Global Privacy Control" signals.
//
//   analytics: { provider: "goatcounter", code: "your-code" }          → https://your-code.goatcounter.com
//   analytics: { provider: "plausible", domain: "example.org" }        → plausible.io
//   analytics: { provider: "plausible", domain: "…", src: "https://stats.example.org/js/script.js" }
//
// Both services count page views without cookies and without a consent banner.
const config = (globalThis.ATLAS_CONFIG || {}).analytics || {};
let active = false;

const optedOut = () =>
  navigator.doNotTrack === "1" || globalThis.doNotTrack === "1" || navigator.globalPrivacyControl === true;

function load(src, attrs = {}) {
  const script = document.createElement("script");
  script.async = true;
  script.src = src;
  for (const [key, value] of Object.entries(attrs)) script.setAttribute(key, value);
  document.head.appendChild(script);
}

export function startAnalytics() {
  if (active || optedOut() || !/^https?:$/.test(location.protocol) || /^(localhost|127\.|\[::1\])/.test(location.hostname)) return;
  if (config.provider === "goatcounter" && /^[a-z0-9-]+$/i.test(config.code || "")) {
    // The app is one page with several views, so views are counted by hand in trackView.
    globalThis.goatcounter = { no_onload: true };
    load("https://gc.zgo.at/count.js", { "data-goatcounter": `https://${config.code}.goatcounter.com/count` });
    active = true;
  } else if (config.provider === "plausible" && config.domain) {
    globalThis.plausible = globalThis.plausible || function queue(...args) { (globalThis.plausible.q = globalThis.plausible.q || []).push(args); };
    load(config.src || "https://plausible.io/js/script.manual.js", { "data-domain": config.domain });
    active = true;
  }
}

/** Count one view of the app (or one trial page). Does nothing unless analytics is switched on. */
export function trackView(name) {
  if (!active) return;
  const path = location.pathname + (name && name !== "atlas" ? `?view=${name}` : "");
  if (config.provider === "goatcounter") {
    const send = () => globalThis.goatcounter?.count?.({ path, title: document.title });
    if (globalThis.goatcounter?.count) send(); else setTimeout(send, 1500);
  } else if (config.provider === "plausible") {
    globalThis.plausible("pageview", { u: location.origin + path });
  }
}
