// Shared helpers: escaping, labels, geo maths, toasts, random tokens.

export function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}

export const HAZARD_TYPES = {
  uxo: "UXO (unexploded ordnance)",
  landmine: "Landmine",
  cluster_munition: "Cluster munition",
  tripwire: "Tripwire",
  other: "Other explosive hazard",
};

export const STATUS_LABELS = {
  unverified: "Unverified",
  verified: "Verified hazard",
  cleared: "Cleared",
};

export const DEFAULT_REPORT_RADIUS = 150;
export const DEFAULT_ALERT_RADIUS = 250;

const EARTH_RADIUS_M = 6371008.8;
const toRad = (d) => (d * Math.PI) / 180;
const toDeg = (r) => (r * 180) / Math.PI;

export function haversineMeters(a, b) {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Point at `meters` from `center` along `bearingDeg` (great-circle).
export function offsetPoint(center, meters, bearingDeg) {
  const d = meters / EARTH_RADIUS_M;
  const brng = toRad(bearingDeg);
  const lat1 = toRad(center.lat);
  const lng1 = toRad(center.lng);
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng));
  const lng2 = lng1 + Math.atan2(Math.sin(brng) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return { lat: toDeg(lat2), lng: ((toDeg(lng2) + 540) % 360) - 180 };
}

export function circlePath(center, meters, steps = 72) {
  const pts = [];
  for (let i = 0; i <= steps; i++) pts.push(offsetPoint(center, meters, (360 * i) / steps));
  return pts;
}

export function formatDistance(m) {
  if (!Number.isFinite(m)) return "";
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
export function timeAgo(ts) {
  const date = ts?.toDate ? ts.toDate() : ts instanceof Date ? ts : null;
  if (!date) return "just now";
  const s = (date.getTime() - Date.now()) / 1000;
  const units = [["year", 31536000], ["month", 2592000], ["week", 604800], ["day", 86400], ["hour", 3600], ["minute", 60]];
  for (const [unit, sec] of units) if (Math.abs(s) >= sec) return rtf.format(Math.round(s / sec), unit);
  return "just now";
}

export function formatDate(ts) {
  const date = ts?.toDate ? ts.toDate() : null;
  return date ? date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "pending…";
}

// Unbiased random token from `alphabet` using the Web Crypto API.
export function randomToken(length, alphabet) {
  const out = [];
  const limit = 256 - (256 % alphabet.length);
  while (out.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const b of bytes) {
      if (b < limit) out.push(alphabet[b % alphabet.length]);
      if (out.length === length) break;
    }
  }
  return out.join("");
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

let toastStack;
export function toast(message, { title = "", kind = "info", timeout = 4500 } = {}) {
  toastStack ??= document.getElementById("toastStack");
  if (!toastStack) return;
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.setAttribute("role", kind === "danger" ? "alert" : "status");
  el.innerHTML = `${title ? `<strong>${esc(title)}</strong>` : ""}<span>${esc(message)}</span><button type="button" class="toastClose" aria-label="Dismiss">×</button>`;
  const remove = () => {
    el.classList.add("leaving");
    setTimeout(() => el.remove(), 200);
  };
  el.querySelector(".toastClose").onclick = remove;
  toastStack.prepend(el);
  while (toastStack.children.length > 4) toastStack.lastElementChild.remove();
  if (timeout) setTimeout(remove, timeout);
  return el;
}

export function getCurrentPosition(options = { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }) {
  return new Promise((resolve, reject) => {
    if (!("geolocation" in navigator)) return reject(new Error("Geolocation isn't available on this device."));
    navigator.geolocation.getCurrentPosition(resolve, reject, options);
  });
}

export function geoErrorMessage(err) {
  switch (err?.code) {
    case 1: return "Location permission was denied. Enable it in your browser settings.";
    case 2: return "Your position couldn't be determined. Try moving to open sky.";
    case 3: return "Getting your location timed out. Try again.";
    default: return err?.message || "Couldn't get your location.";
  }
}
