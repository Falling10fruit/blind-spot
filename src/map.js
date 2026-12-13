import {
  addDoc, arrayRemove, arrayUnion, collection, deleteDoc, doc, GeoPoint, getDocs, onSnapshot, orderBy, query,
  serverTimestamp, updateDoc, writeBatch,
} from "firebase/firestore";
import { db } from "./firebase.js";
import { importLibrary, MAP_ID, latLngOf } from "./gmaps.js";
import { createInvite, friendlyInviteError, inviteLink, parseInviteInput, redeemInvite, revokeInvite } from "./invites.js";
import {
  esc, HAZARD_TYPES, STATUS_LABELS, DEFAULT_REPORT_RADIUS, DEFAULT_ALERT_RADIUS, haversineMeters, circlePath,
  formatDistance, timeAgo, formatDate, toast, copyText, getCurrentPosition, geoErrorMessage,
} from "./ui.js";

const $ = (id) => document.getElementById(id);
const els = {
  title: $("mapTitle"),
  subtitle: $("mapSubtitle"),
  role: $("mapRole"),
  codeChip: $("mapCodeChip"),
  canvas: $("activeMapCanvas"),
  stageMsg: $("mapStageMessage"),
  counts: $("reportCounts"),
  joinPrompt: $("joinPrompt"),
  joinBtn: $("joinThisMap"),
  reportToggle: $("reportModeToggle"),
  reportGps: $("reportAtGps"),
  showCleared: $("showCleared"),
  proxToggle: $("proximityToggle"),
  verifierBtn: $("verifierToolsButton"),
  inviteBtn: $("haveInviteButton"),
  optionsBtn: $("mapOptionsButton"),
  modeHint: $("reportModeHint"),
  cancelMode: $("cancelReportMode"),
  sheet: $("sheet"),
  sheetTitle: $("sheetTitle"),
  sheetBody: $("sheetBody"),
  sheetClose: $("sheetClose"),
};

const STATUS_STYLE = {
  unverified: { fill: "#f59e0b", stroke: "#b45309", fillOpacity: 0.16, z: 2 },
  verified: { fill: "#c1121f", stroke: "#8a0c16", fillOpacity: 0.24, z: 3 },
  cleared: { fill: "#5b7f6e", stroke: "#3f5a4d", fillOpacity: 0, z: 1 },
};
const FALLBACK_CENTER = { lat: -6.2088, lng: 106.8456 };
const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

let libs = null; // { Map, Circle, Polyline, AdvancedMarkerElement }
let gmap = null;
let mapPromise = null;
let view = null; // state of the currently open map
let sheetCleanup = null;

// Session-wide proximity state.
const notifiedReportIds = new Set();
const prox = { on: false, watchId: null, last: null, userMarker: null, accuracyCircle: null, centered: false, raf: 0 };

// ---------------------------------------------------------------------------------------------
// Google Map (one instance, reused across map views)
// ---------------------------------------------------------------------------------------------
function ensureMap() {
  mapPromise ??= (async () => {
    const [maps, marker] = await Promise.all([importLibrary("maps"), importLibrary("marker")]);
    libs = { Map: maps.Map, Circle: maps.Circle, Polyline: maps.Polyline, AdvancedMarkerElement: marker.AdvancedMarkerElement };
    gmap = new libs.Map(els.canvas, {
      center: FALLBACK_CENTER,
      zoom: 12,
      mapId: MAP_ID,
      gestureHandling: "greedy",
      clickableIcons: false,
      streetViewControl: false,
      mapTypeControl: false,
      fullscreenControl: false,
    });
    gmap.addListener("click", onMapClick);
    return gmap;
  })().catch((err) => {
    mapPromise = null;
    throw err;
  });
  return mapPromise;
}

const geo = (loc) =>
  loc && Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude) ? { lat: loc.latitude, lng: loc.longitude } : null;

function radiusOf(v, report) {
  const r = Number(report.dangerRadiusMeters);
  if (Number.isFinite(r) && r > 0) return r;
  const d = Number(v.data?.defaultAlertRadiusMeters);
  return Number.isFinite(d) && d > 0 ? d : DEFAULT_ALERT_RADIUS;
}

const isVerifier = (v) => !!v?.data && (v.data.verifierUids || []).includes(v.uid);
const isMember = (v) => !!v?.data && (v.data.memberUids || []).includes(v.uid);

// ---------------------------------------------------------------------------------------------
// Open / close
// ---------------------------------------------------------------------------------------------
export async function openMapView(mapId, user) {
  if (view && view.mapId === mapId && view.uid === user.uid) return;
  closeMapView();

  const v = (view = {
    mapId,
    uid: user.uid,
    data: null,
    reports: new Map(),
    unsubs: [],
    reportMode: false,
    draft: null,
    openReportId: null,
    disposed: false,
    wasVerifier: null,
    sheetKind: null,
    refreshVerifiers: null,
  });

  els.title.textContent = "Loading map…";
  els.subtitle.textContent = "";
  els.role.textContent = "";
  els.role.className = "badge";
  els.codeChip.textContent = mapId;
  els.counts.textContent = "";
  els.verifierBtn.hidden = true;
  els.inviteBtn.hidden = true;
  els.joinPrompt.hidden = true;
  stageMessage("");

  try {
    await ensureMap();
  } catch (err) {
    console.error(err);
    stageMessage("Google Maps failed to load. Check your connection and the Maps API key.");
    return;
  }
  if (v.disposed) return;

  v.unsubs.push(
    onSnapshot(
      doc(db, "maps", mapId),
      (snap) => onMapDoc(v, snap),
      (err) => {
        console.error(err);
        stageMessage(err.code === "permission-denied" ? "You don't have access to this map." : "Couldn't load this map.");
      }
    )
  );
}

export function closeMapView() {
  const v = view;
  if (!v) return;
  v.disposed = true;
  view = null;
  stopProximity();
  closeSheet();
  setReportMode(v, false);
  v.unsubs.forEach((u) => u());
  v.reports.forEach(detachReport);
  v.reports.clear();
}

function stageMessage(text) {
  els.stageMsg.textContent = text;
  els.stageMsg.hidden = !text;
}

function onMapDoc(v, snap) {
  if (v.disposed) return;
  if (!snap.exists()) {
    els.title.textContent = "Map not found";
    stageMessage("This map doesn't exist or was deleted. Check the code and try again.");
    return;
  }
  const first = !v.data;
  v.data = snap.data();

  if (first) {
    gmap.setCenter(geo(v.data.initialCenter) || FALLBACK_CENTER);
    gmap.setZoom(Number.isFinite(v.data.initialZoom) ? v.data.initialZoom : 13);
    subscribeReports(v);
  } else {
    v.reports.forEach((e) => paintReport(v, e)); // default radius may have changed
  }
  renderHeader(v);
  applyRole(v);
  v.refreshVerifiers?.();
}

function renderHeader(v) {
  const d = v.data;
  els.title.textContent = d.title || d.name || "Untitled map";
  els.subtitle.textContent = [d.regionLabel, d.description].filter(Boolean).join(" · ");
  const role = d.createdBy === v.uid ? "Creator" : isVerifier(v) ? "Verifier" : isMember(v) ? "Member" : "Viewer";
  els.role.textContent = role;
  els.role.className = `badge ${role.toLowerCase()}`;
}

function applyRole(v) {
  const verifier = isVerifier(v);
  els.verifierBtn.hidden = !verifier;
  els.inviteBtn.hidden = verifier;
  els.joinPrompt.hidden = isMember(v);
  if (!verifier && v.sheetKind === "verifierTools") closeSheet();
  if (v.wasVerifier !== null && v.wasVerifier !== verifier && v.openReportId) openReportSheet(v, v.openReportId);
  v.wasVerifier = verifier;
}

// ---------------------------------------------------------------------------------------------
// Real-time reports (onSnapshot + docChanges, updated in place)
// ---------------------------------------------------------------------------------------------
function subscribeReports(v) {
  v.unsubs.push(
    onSnapshot(
      collection(db, "maps", v.mapId, "reports"),
      (snap) => {
        if (v.disposed) return;
        let openChanged = false;
        for (const change of snap.docChanges()) {
          const id = change.doc.id;
          if (change.type === "added") addReport(v, id, change.doc.data());
          else if (change.type === "modified") updateReport(v, id, change.doc.data());
          else if (change.type === "removed") removeReport(v, id);
          if (id === v.openReportId) openChanged = true;
        }
        updateCounts(v);
        if (openChanged && v.reports.has(v.openReportId)) renderReportInfo(v, v.openReportId);
        checkProximity();
      },
      (err) => {
        console.error(err);
        toast("Lost connection to hazard reports. Retrying when you're back online.", { kind: "error" });
      }
    )
  );
}

function addReport(v, id, data) {
  if (v.reports.has(id)) return updateReport(v, id, data);
  const pin = document.createElement("div");
  const marker = new libs.AdvancedMarkerElement({ content: pin, gmpClickable: true });
  marker.addEventListener("gmp-click", () => openReportSheet(v, id));
  const circle = new libs.Circle({ clickable: false });
  const dash = new libs.Polyline({ clickable: false, strokeOpacity: 0 });
  const entry = { id, data, pin, marker, circle, dash };
  v.reports.set(id, entry);
  paintReport(v, entry);
}

function updateReport(v, id, data) {
  const entry = v.reports.get(id);
  if (!entry) return addReport(v, id, data);
  entry.data = data;
  paintReport(v, entry);
}

function removeReport(v, id) {
  const entry = v.reports.get(id);
  if (!entry) return;
  detachReport(entry);
  v.reports.delete(id);
  if (v.openReportId === id) {
    closeSheet();
    toast("That report was removed by a verifier.");
  }
}

function detachReport(entry) {
  entry.marker.map = null;
  entry.circle.setMap(null);
  entry.dash.setMap(null);
}

function paintReport(v, entry) {
  const { data } = entry;
  const status = STATUS_STYLE[data.status] ? data.status : "unverified";
  const style = STATUS_STYLE[status];
  const pos = geo(data.location);
  if (!pos) return detachReport(entry);

  const radius = radiusOf(v, data);
  const visible = status !== "cleared" || els.showCleared.checked;
  const showRadius = visible && status !== "cleared";

  entry.pin.className = `hazardPin ${status}`;
  entry.pin.innerHTML = `<span>${status === "cleared" ? "✓" : "!"}</span>`;
  entry.marker.position = pos;
  entry.marker.title = `${HAZARD_TYPES[data.hazardType] || "Hazard"} (${STATUS_LABELS[status]})`;
  entry.marker.zIndex = style.z;
  entry.marker.map = visible ? gmap : null;

  entry.circle.setOptions({
    center: pos,
    radius,
    fillColor: style.fill,
    fillOpacity: style.fillOpacity,
    strokeColor: style.stroke,
    strokeOpacity: status === "verified" ? 0.95 : 0,
    strokeWeight: status === "verified" ? 2.5 : 0,
    zIndex: style.z,
    map: showRadius ? gmap : null,
  });

  if (showRadius && status === "unverified") {
    entry.dash.setOptions({
      path: circlePath(pos, radius),
      icons: [{ icon: { path: "M 0,-1 0,1", strokeOpacity: 0.9, strokeColor: style.stroke, scale: 2.5 }, offset: "0", repeat: "11px" }],
      zIndex: style.z,
      map: gmap,
    });
  } else {
    entry.dash.setMap(null);
  }
}

function updateCounts(v) {
  const c = { unverified: 0, verified: 0, cleared: 0 };
  v.reports.forEach((e) => (c[e.data.status] = (c[e.data.status] || 0) + 1));
  els.counts.innerHTML = `
    <span class="legendItem"><i class="swatch verified"></i>${c.verified} verified</span>
    <span class="legendItem"><i class="swatch unverified"></i>${c.unverified} unverified</span>
    <span class="legendItem"><i class="swatch cleared"></i>${c.cleared} cleared</span>`;
}

// ---------------------------------------------------------------------------------------------
// Bottom sheet (mobile) / side panel (desktop)
// ---------------------------------------------------------------------------------------------
function openSheet(title, html, cleanup = null) {
  closeSheet();
  els.sheetTitle.textContent = title;
  els.sheetBody.innerHTML = html;
  els.sheet.hidden = false;
  els.sheetBody.scrollTop = 0;
  requestAnimationFrame(() => els.sheet.classList.add("open"));
  sheetCleanup = cleanup;
  return els.sheetBody;
}

function closeSheet() {
  if (sheetCleanup) {
    const fn = sheetCleanup;
    sheetCleanup = null;
    fn();
  }
  els.sheet.classList.remove("open");
  els.sheet.hidden = true;
  if (view) {
    view.openReportId = null;
    view.sheetKind = null;
    view.refreshVerifiers = null;
  }
}

// ---------------------------------------------------------------------------------------------
// Report details + verifier actions
// ---------------------------------------------------------------------------------------------
function openReportSheet(v, id) {
  const entry = v.reports.get(id);
  if (!entry) return;
  const verifier = isVerifier(v);
  const body = openSheet(
    HAZARD_TYPES[entry.data.hazardType] || "Hazard report",
    `<div id="reportInfo" class="reportInfo"></div>
     ${
       verifier
         ? `<div class="verifierBox">
              <span class="eyebrow">Verifier tools</span>
              <div class="field">
                <label for="verifierNote">Verifier note <span class="hint">(optional)</span></label>
                <textarea id="verifierNote" rows="2" maxlength="1000" placeholder="e.g. Confirmed by survey team, area marked with signs"></textarea>
              </div>
              <div class="resultActions">
                <button type="button" class="primaryButton danger" data-status="verified">Verify Hazard</button>
                <button type="button" class="secondaryButton" data-status="cleared">Mark Cleared</button>
              </div>
              <p class="formMessage" id="verifyMsg" role="alert"></p>
              <button type="button" class="linkButton dangerText" id="deleteReport">Delete report (spam / duplicate)</button>
            </div>`
         : `<div class="verifierBox muted">
              <p class="hint">Only invited verifiers can verify or clear reports on this map.</p>
              <button type="button" class="linkButton" id="sheetHaveInvite">Have a Verifier Invite Code?</button>
            </div>`
     }`
  );
  v.openReportId = id;
  renderReportInfo(v, id);

  if (!verifier) {
    body.querySelector("#sheetHaveInvite").onclick = () => openRedeemSheet(v);
    return;
  }

  const note = body.querySelector("#verifierNote");
  note.value = entry.data.verifierNote || "";
  const msg = body.querySelector("#verifyMsg");
  body.querySelectorAll("[data-status]").forEach((btn) => {
    btn.onclick = async () => {
      const status = btn.dataset.status;
      body.querySelectorAll("[data-status]").forEach((b) => (b.disabled = true));
      msg.textContent = "Saving…";
      msg.className = "formMessage";
      try {
        await updateDoc(doc(db, "maps", v.mapId, "reports", id), {
          status,
          verifiedBy: v.uid,
          verifiedAt: serverTimestamp(),
          verifierNote: note.value.trim() || null,
        });
        msg.textContent = status === "verified" ? "Marked as a verified hazard." : "Marked as cleared.";
        msg.className = "formMessage ok";
      } catch (err) {
        console.error(err);
        msg.textContent = err.code === "permission-denied" ? "You're not a verifier on this map." : "Couldn't update. Try again.";
        msg.className = "formMessage error";
      } finally {
        if (v.openReportId === id) renderReportInfo(v, id);
      }
    };
  });

  body.querySelector("#deleteReport").onclick = async () => {
    if (!window.confirm("Delete this report permanently? Use this only for spam or duplicates.")) return;
    try {
      await deleteDoc(doc(db, "maps", v.mapId, "reports", id));
    } catch (err) {
      console.error(err);
      toast("Couldn't delete the report.", { kind: "error" });
    }
  };
}

function renderReportInfo(v, id) {
  const box = els.sheetBody.querySelector("#reportInfo");
  const entry = v.reports.get(id);
  if (!box || !entry) return;
  const d = entry.data;
  const status = STATUS_STYLE[d.status] ? d.status : "unverified";
  const pos = geo(d.location);
  const dist = prox.last && pos ? haversineMeters(prox.last, pos) : null;
  els.sheetTitle.textContent = HAZARD_TYPES[d.hazardType] || "Hazard report";

  box.innerHTML = `
    <div class="statusRow">
      <span class="statusBadge ${status}">${esc(STATUS_LABELS[status])}</span>
      ${dist != null ? `<span class="distance">${esc(formatDistance(dist))} from you</span>` : ""}
    </div>
    ${status !== "cleared" ? `<p class="safetyInline">Stay outside the ${esc(radiusOf(v, d))} m danger radius. Never touch or move suspected munitions.</p>` : ""}
    <dl class="facts">
      <dt>Danger radius</dt><dd>${esc(radiusOf(v, d))} m</dd>
      <dt>Reported</dt><dd title="${esc(formatDate(d.reportedAt))}">${esc(timeAgo(d.reportedAt))}${d.reportedBy === v.uid ? " · by you" : ""}</dd>
      ${
        d.verifiedAt || d.verifiedBy
          ? `<dt>${status === "cleared" ? "Cleared" : "Checked"}</dt><dd title="${esc(formatDate(d.verifiedAt))}">${esc(timeAgo(d.verifiedAt))}${d.verifiedBy === v.uid ? " · by you" : " · by a verifier"}</dd>`
          : ""
      }
      <dt>Location</dt><dd><button type="button" class="linkButton mono" id="copyCoords">${pos ? `${pos.lat.toFixed(6)}, ${pos.lng.toFixed(6)}` : "—"}</button></dd>
    </dl>
    ${d.description ? `<p class="reportDesc">${esc(d.description)}</p>` : `<p class="hint">No description provided.</p>`}
    ${d.verifierNote ? `<blockquote class="verifierNote"><span class="coordsLabel">Verifier note</span>${esc(d.verifierNote)}</blockquote>` : ""}`;

  const copyBtn = box.querySelector("#copyCoords");
  if (pos) copyBtn.onclick = async () => toast((await copyText(`${pos.lat},${pos.lng}`)) ? "Coordinates copied." : "Couldn't copy.");

  els.sheetBody.querySelectorAll("[data-status]").forEach((b) => (b.disabled = b.dataset.status === status));
}

// ---------------------------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------------------------
function setReportMode(v, on) {
  if (v) v.reportMode = on;
  els.reportToggle.setAttribute("aria-pressed", String(on));
  els.reportToggle.classList.toggle("on", on);
  els.reportToggle.textContent = on ? "Report Hazard: tap map" : "Report Hazard";
  els.modeHint.hidden = !on;
  document.body.classList.toggle("reportMode", on);
  gmap?.setOptions({ draggableCursor: on ? "crosshair" : null });
}

function onMapClick(e) {
  const v = view;
  if (!v?.data || !v.reportMode || !e.latLng) return;
  e.stop?.();
  openNewReportSheet(v, e.latLng.lat(), e.latLng.lng());
}

function removeDraft(v) {
  if (!v?.draft) return;
  v.draft.marker.map = null;
  v.draft.circle.setMap(null);
  v.draft = null;
}

function openNewReportSheet(v, lat, lng, accuracy = null) {
  if (!v.data) return;
  const body = openSheet(
    "Report a hazard",
    `<form id="reportForm" class="sheetForm" novalidate>
       <p class="safetyInline">Report from where you are. Do not walk closer to get a better position.</p>
       <fieldset class="field">
         <legend>Hazard type</legend>
         <div class="chipGroup">
           ${Object.entries(HAZARD_TYPES)
             .map(([k, label], i) => `<label class="chip"><input type="radio" name="hazardType" value="${k}" ${i === 0 ? "checked" : ""}/><span>${esc(label)}</span></label>`)
             .join("")}
         </div>
       </fieldset>
       <div class="field">
         <label for="dangerRadiusNum">Danger radius <span class="hint">(metres)</span></label>
         <div class="radiusRow">
           <input id="dangerRadiusRange" type="range" min="10" max="1000" step="5" value="${DEFAULT_REPORT_RADIUS}" aria-label="Danger radius slider" />
           <input id="dangerRadiusNum" type="number" min="5" max="5000" step="1" value="${DEFAULT_REPORT_RADIUS}" inputmode="numeric" />
         </div>
       </div>
       <div class="field">
         <label for="reportDesc">Description</label>
         <textarea id="reportDesc" rows="3" maxlength="1000" placeholder="What did you see? Size, shape, markings, nearby landmarks…"></textarea>
       </div>
       <div class="coords"><span class="coordsLabel">Location</span><span id="draftCoords" class="mono"></span></div>
       <p class="hint">Drag the blue pin to fine-tune the position.</p>
       <div class="resultActions">
         <button type="button" class="secondaryButton" id="cancelReport">Cancel</button>
         <button type="submit" class="primaryButton" id="submitReport">Submit report</button>
       </div>
       <p class="formMessage" id="reportMsg" role="alert"></p>
     </form>`,
    () => removeDraft(v)
  );

  const pin = document.createElement("div");
  pin.className = "hazardPin draft";
  pin.innerHTML = "<span>+</span>";
  const draft = (v.draft = {
    pos: { lat, lng },
    marker: new libs.AdvancedMarkerElement({ map: gmap, position: { lat, lng }, content: pin, gmpDraggable: true, zIndex: 50, title: "New report location" }),
    circle: new libs.Circle({
      map: gmap, center: { lat, lng }, radius: DEFAULT_REPORT_RADIUS, clickable: false,
      fillColor: "#1673ff", fillOpacity: 0.12, strokeColor: "#1673ff", strokeOpacity: 0.85, strokeWeight: 2, zIndex: 40,
    }),
  });

  const coordsEl = body.querySelector("#draftCoords");
  const writeCoords = () => {
    coordsEl.textContent = `${draft.pos.lat.toFixed(6)}, ${draft.pos.lng.toFixed(6)}${accuracy ? ` (GPS ±${Math.round(accuracy)} m)` : ""}`;
  };
  writeCoords();
  draft.marker.addEventListener("gmp-dragend", () => {
    const p = latLngOf(draft.marker.position);
    if (!p) return;
    draft.pos = p;
    accuracy = null;
    draft.circle.setCenter(p);
    writeCoords();
  });

  const range = body.querySelector("#dangerRadiusRange");
  const num = body.querySelector("#dangerRadiusNum");
  range.oninput = () => {
    num.value = range.value;
    draft.circle.setRadius(Number(range.value));
  };
  num.oninput = () => {
    const r = Number(num.value);
    if (Number.isFinite(r) && r >= 5 && r <= 5000) {
      range.value = String(Math.min(1000, r));
      draft.circle.setRadius(r);
    }
  };

  gmap.panTo(draft.pos);
  if (window.matchMedia("(max-width: 899px)").matches) gmap.panBy(0, Math.round(window.innerHeight * 0.22));

  body.querySelector("#cancelReport").onclick = closeSheet;
  body.querySelector("#reportForm").onsubmit = (e) => {
    e.preventDefault();
    const msg = body.querySelector("#reportMsg");
    const hazardType = body.querySelector("input[name='hazardType']:checked")?.value;
    const radius = Math.round(Number(num.value));
    const description = body.querySelector("#reportDesc").value.trim();
    if (!HAZARD_TYPES[hazardType]) {
      msg.textContent = "Pick a hazard type.";
      msg.className = "formMessage error";
      return;
    }
    if (!Number.isFinite(radius) || radius < 5 || radius > 5000) {
      msg.textContent = "Danger radius must be between 5 and 5000 m.";
      msg.className = "formMessage error";
      return;
    }

    const pending = addDoc(collection(db, "maps", v.mapId, "reports"), {
      location: new GeoPoint(draft.pos.lat, draft.pos.lng),
      hazardType,
      description,
      dangerRadiusMeters: radius,
      status: "unverified",
      reportedBy: v.uid,
      reportedAt: serverTimestamp(),
      verifiedBy: null,
      verifiedAt: null,
      verifierNote: null,
    });
    closeSheet();
    setReportMode(v, false);
    if (!navigator.onLine) toast("You're offline. The report is saved on this device and will sync when you reconnect.");
    pending
      .then(() => toast("Report submitted. It stays unverified until a verifier checks it.", { kind: "ok" }))
      .catch((err) => {
        console.error(err);
        toast("Your report couldn't be saved. Try again.", { kind: "error" });
      });
  };
}

async function reportAtGps(v) {
  if (prox.last && Date.now() - prox.last.ts < 30000) {
    return openNewReportSheet(v, prox.last.lat, prox.last.lng, prox.last.accuracy);
  }
  els.reportGps.disabled = true;
  const t = toast("Getting your GPS position…", { timeout: 0 });
  try {
    const pos = await getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 });
    if (view !== v) return;
    openNewReportSheet(v, pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
  } catch (err) {
    toast(geoErrorMessage(err), { kind: "error" });
  } finally {
    t?.remove();
    els.reportGps.disabled = false;
  }
}

// ---------------------------------------------------------------------------------------------
// Verifier tools: invites
// ---------------------------------------------------------------------------------------------
function openVerifierTools(v) {
  let unsub = null;
  let unsubRedemptions = null;
  let redemptions = new Map();
  const inviteLabels = new Map();
  const body = openSheet(
    "Verifier Tools",
    `<form id="inviteCreateForm" class="sheetForm">
       <p class="hint">Invite trusted people, such as survey teams or mine-action staff, to verify and clear reports on this map. Anyone with an active invite link becomes a verifier.</p>
       <div class="field">
         <label for="inviteLabel">Label</label>
         <input id="inviteLabel" type="text" maxlength="80" placeholder="Field Survey Team" required />
       </div>
       <div class="field">
         <label for="inviteUses">How many people can use it?</label>
         <select id="inviteUses">
           <option value="1">1 person (single use)</option>
           <option value="5">Up to 5 people</option>
           <option value="10">Up to 10 people</option>
           <option value="25">Up to 25 people</option>
         </select>
       </div>
       <button class="primaryButton" type="submit">Generate invite link</button>
       <p class="formMessage" id="inviteCreateMsg" role="alert"></p>
     </form>
     <h4 class="sheetSub">Invites</h4>
     <div id="inviteList" class="inviteList"><p class="hint">Loading…</p></div>
     <h4 class="sheetSub">Verifiers</h4>
     <p class="hint">${v.data.createdBy === v.uid ? "Removing someone takes away their verifier access; they stay a member of the map. If the invite they used still has uses left, revoke it too." : "Only the map creator can remove verifiers."}</p>
     <div id="verifierList" class="inviteList"><p class="hint">Loading…</p></div>`,
    () => {
      unsub?.();
      unsubRedemptions?.();
    }
  );
  v.sheetKind = "verifierTools";

  const verifierList = body.querySelector("#verifierList");
  const renderVerifiers = () => {
    if (!v.data) return;
    const creator = v.data.createdBy;
    const amCreator = v.uid === creator;
    const uids = [...(v.data.verifierUids || [])].sort((a, b) => (a === creator ? -1 : b === creator ? 1 : 0));
    verifierList.replaceChildren(
      ...uids.map((uid) => {
        const r = redemptions.get(uid);
        const name = uid === creator ? "Map creator" : r?.name || "Verifier";
        const via = r
          ? `Joined via “${inviteLabels.get(r.inviteCode) || r.inviteCode}” · ${timeAgo(r.redeemedAt)}`
          : uid === creator ? "Created this map" : "Verifier";
        const el = document.createElement("div");
        el.className = "inviteItem";
        el.innerHTML = `
          <div class="inviteMain">
            <strong>${esc(name)}${uid === v.uid ? " (you)" : ""}</strong>
            <span class="hint">${esc(via)}</span>
          </div>
          ${amCreator && uid !== creator ? `<div class="inviteActions"><button type="button" class="secondaryButton small dangerText">Remove</button></div>` : ""}`;
        el.querySelector("button")?.addEventListener("click", async (e) => {
          const btn = e.currentTarget;
          if (!window.confirm(`Remove ${name}'s verifier access on this map?`)) return;
          btn.disabled = true;
          try {
            await removeVerifier(v, uid);
            toast(`${name} is no longer a verifier.`, { kind: "ok" });
          } catch (err) {
            console.error(err);
            toast("Couldn't remove that verifier.", { kind: "error" });
            btn.disabled = false;
          }
        });
        return el;
      })
    );
  };
  v.refreshVerifiers = renderVerifiers;
  unsubRedemptions = onSnapshot(
    collection(db, "maps", v.mapId, "redemptions"),
    (snap) => {
      redemptions = new Map(snap.docs.map((d) => [d.id, d.data()]));
      renderVerifiers();
    },
    (err) => {
      console.error(err);
      renderVerifiers();
    }
  );

  const form = body.querySelector("#inviteCreateForm");
  const msg = body.querySelector("#inviteCreateMsg");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const label = body.querySelector("#inviteLabel").value.trim();
    const maxUses = Number(body.querySelector("#inviteUses").value);
    if (!label) {
      msg.textContent = "Give the invite a label so you can recognise it later.";
      msg.className = "formMessage error";
      return;
    }
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    msg.textContent = "Creating…";
    msg.className = "formMessage";
    try {
      const code = await createInvite(v.mapId, v.uid, { label, maxUses });
      form.reset();
      const copied = await copyText(inviteLink(v.mapId, code));
      msg.textContent = copied ? "Invite link copied to clipboard." : "Invite created. Copy it from the list below.";
      msg.className = "formMessage ok";
    } catch (err) {
      console.error(err);
      msg.textContent = "Couldn't create the invite.";
      msg.className = "formMessage error";
    } finally {
      submit.disabled = false;
    }
  };

  const list = body.querySelector("#inviteList");
  unsub = onSnapshot(
    query(collection(db, "maps", v.mapId, "invites"), orderBy("createdAt", "desc")),
    (snap) => {
      snap.docs.forEach((d) => inviteLabels.set(d.id, d.data().label));
      renderVerifiers();
      if (snap.empty) {
        list.innerHTML = `<p class="hint">No invites yet.</p>`;
        return;
      }
      list.replaceChildren(...snap.docs.map((d) => inviteItem(v, d.id, d.data())));
    },
    (err) => {
      console.error(err);
      list.innerHTML = `<p class="hint error">Couldn't load invites.</p>`;
    }
  );
}

function inviteItem(v, code, inv) {
  const usedUp = inv.usedCount >= inv.maxUses;
  const state = inv.revoked ? "Revoked" : usedUp ? "Used up" : "Active";
  const active = state === "Active";
  const link = inviteLink(v.mapId, code);
  const el = document.createElement("div");
  el.className = `inviteItem ${active ? "" : "inactive"}`;
  el.innerHTML = `
    <div class="inviteMain">
      <strong>${esc(inv.label)}</strong>
      <span class="mono">${esc(code)}</span>
      <span class="hint">${esc(state)} · ${inv.usedCount}/${inv.maxUses} used · ${esc(timeAgo(inv.createdAt))}</span>
    </div>
    ${
      active
        ? `<div class="inviteActions">
             <button type="button" class="secondaryButton small" data-act="copy">Copy link</button>
             ${navigator.share ? `<button type="button" class="secondaryButton small" data-act="share">Share</button>` : ""}
             <button type="button" class="secondaryButton small dangerText" data-act="revoke">Revoke</button>
           </div>`
        : ""
    }`;
  el.querySelector("[data-act=copy]")?.addEventListener("click", async () =>
    toast((await copyText(link)) ? "Invite link copied." : "Couldn't copy. Long-press the code instead.")
  );
  el.querySelector("[data-act=share]")?.addEventListener("click", () =>
    navigator.share({ title: `MapSpot verifier invite: ${v.data?.title || ""}`, text: `Verifier invite for “${v.data?.title || "a MapSpot map"}”`, url: link }).catch(() => {})
  );
  el.querySelector("[data-act=revoke]")?.addEventListener("click", async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await revokeInvite(v.mapId, code);
      toast("Invite revoked.");
    } catch (err) {
      console.error(err);
      toast("Couldn't revoke the invite.", { kind: "error" });
      btn.disabled = false;
    }
  });
  return el;
}

async function removeVerifier(v, uid) {
  const batch = writeBatch(db);
  batch.update(doc(db, "maps", v.mapId), { verifierUids: arrayRemove(uid) });
  // Deleting their redemption lets the creator re-invite them later.
  batch.delete(doc(db, "maps", v.mapId, "redemptions", uid));
  await batch.commit();
}

// ---------------------------------------------------------------------------------------------
// Map options: share, leave, delete
// ---------------------------------------------------------------------------------------------
function openMapOptions(v) {
  if (!v.data) return;
  const creator = v.data.createdBy === v.uid;
  const verifier = isVerifier(v);
  const shareUrl = `${window.location.origin}/#map/${v.mapId}`;
  const body = openSheet(
    "Map Options",
    `<div class="sheetForm">
       <div class="field">
         <span class="coordsLabel">Map code</span>
         <div class="resultActions">
           <button type="button" class="secondaryButton" id="optCopyCode">Copy code <span class="mono">${esc(v.mapId)}</span></button>
           ${navigator.share ? `<button type="button" class="secondaryButton" id="optShare">Share link</button>` : ""}
         </div>
         <p class="hint">Anyone with the code can view and join this map, so only share it with people you trust.</p>
       </div>
       ${
         !creator && isMember(v)
           ? `<div class="dangerZone">
                <h4>Leave map</h4>
                <p class="hint">It will disappear from Your Maps${verifier ? " and you'll lose verifier access" : ""}. You can rejoin with the code${verifier ? ", but you'd need a new invite to verify again" : ""}.</p>
                <button type="button" class="secondaryButton dangerText" id="optLeave">Leave map</button>
                <p class="formMessage" id="optLeaveMsg" role="alert"></p>
              </div>`
           : ""
       }
       ${
         creator
           ? `<div class="dangerZone">
                <h4>Delete map</h4>
                <p class="hint">Permanently deletes this map, its ${v.reports.size} report${v.reports.size === 1 ? "" : "s"} and all invites, for everyone. This can't be undone.</p>
                <div class="field">
                  <label for="optDeleteConfirm">Type <span class="mono">${esc(v.mapId)}</span> to confirm</label>
                  <input id="optDeleteConfirm" type="text" autocomplete="off" autocapitalize="characters" spellcheck="false" />
                </div>
                <button type="button" class="primaryButton danger" id="optDelete" disabled>Delete map for everyone</button>
                <p class="formMessage" id="optDeleteMsg" role="alert"></p>
              </div>`
           : ""
       }
     </div>`
  );

  body.querySelector("#optCopyCode").onclick = async () =>
    toast((await copyText(v.mapId)) ? "Map code copied." : `Map code: ${v.mapId}`);
  const share = body.querySelector("#optShare");
  if (share) share.onclick = () => navigator.share({ title: v.data.title, text: `Join “${v.data.title}” on MapSpot with code ${v.mapId}`, url: shareUrl }).catch(() => {});

  const leave = body.querySelector("#optLeave");
  if (leave) {
    leave.onclick = async () => {
      if (!window.confirm(`Leave “${v.data.title}”?`)) return;
      const msg = body.querySelector("#optLeaveMsg");
      leave.disabled = true;
      try {
        const batch = writeBatch(db);
        batch.update(doc(db, "maps", v.mapId), { memberUids: arrayRemove(v.uid), verifierUids: arrayRemove(v.uid) });
        if (verifier) batch.delete(doc(db, "maps", v.mapId, "redemptions", v.uid));
        await batch.commit();
        const title = v.data.title;
        closeSheet();
        window.location.hash = "#yourMaps";
        toast(`You left “${title}”.`, { kind: "ok" });
      } catch (err) {
        console.error(err);
        msg.textContent = err.code === "unavailable" ? "You're offline. Leaving needs a connection." : "Couldn't leave the map. Try again.";
        msg.className = "formMessage error";
        leave.disabled = false;
      }
    };
  }

  const del = body.querySelector("#optDelete");
  if (del) {
    const confirmInput = body.querySelector("#optDeleteConfirm");
    const msg = body.querySelector("#optDeleteMsg");
    confirmInput.oninput = () => {
      confirmInput.value = confirmInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
      del.disabled = confirmInput.value !== v.mapId;
    };
    del.onclick = async () => {
      if (confirmInput.value !== v.mapId) return;
      del.disabled = true;
      confirmInput.disabled = true;
      const title = v.data.title;
      try {
        await deleteMapCascade(v.mapId, (text) => {
          msg.textContent = text;
          msg.className = "formMessage";
        });
        closeSheet();
        window.location.hash = "#yourMaps";
        toast(`Deleted “${title}”.`, { kind: "ok" });
      } catch (err) {
        console.error(err);
        msg.textContent = err.code === "unavailable"
          ? "You're offline. Deleting needs a connection."
          : "Deletion stopped partway. The map still exists. Try again to finish.";
        msg.className = "formMessage error";
        del.disabled = false;
        confirmInput.disabled = false;
      }
    };
  }
}

// Firestore doesn't cascade: delete subcollections first (rules need the map doc to still exist), then the map.
async function deleteMapCascade(mapId, progress = () => {}) {
  for (const sub of ["reports", "invites", "redemptions"]) {
    progress(`Deleting ${sub}…`);
    const snap = await getDocs(collection(db, "maps", mapId, sub));
    for (let i = 0; i < snap.docs.length; i += 400) {
      const batch = writeBatch(db);
      snap.docs.slice(i, i + 400).forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
  progress("Deleting map…");
  await deleteDoc(doc(db, "maps", mapId));
}

function openRedeemSheet(v) {
  const body = openSheet(
    "Have a Verifier Invite Code?",
    `<form id="redeemForm" class="sheetForm">
       <p class="hint">Paste the invite link or code a verifier of this map shared with you.</p>
       <div class="field">
         <label for="redeemInput">Invite code or link</label>
         <input id="redeemInput" type="text" autocomplete="off" spellcheck="false" autocapitalize="off" placeholder="e.g. 7kQm2RfXa9Pt" required />
       </div>
       <button class="primaryButton" type="submit">Redeem invite</button>
       <p class="formMessage" id="redeemMsg" role="alert"></p>
     </form>`
  );
  const form = body.querySelector("#redeemForm");
  const msg = body.querySelector("#redeemMsg");
  form.onsubmit = async (e) => {
    e.preventDefault();
    const parsed = parseInviteInput(body.querySelector("#redeemInput").value, v.mapId);
    if (!parsed) return;
    const submit = form.querySelector("button[type=submit]");
    submit.disabled = true;
    msg.textContent = "Checking invite…";
    msg.className = "formMessage";
    try {
      const res = await redeemInvite(parsed.mapId, parsed.code, v.uid);
      closeSheet();
      toast(res.status === "already" ? "You're already a verifier on this map." : `You're now a verifier on “${res.title}”.`, {
        kind: "ok",
        title: "Verifier clearance",
      });
      if (parsed.mapId !== v.mapId) window.location.hash = `#map/${parsed.mapId}`;
    } catch (err) {
      msg.textContent = friendlyInviteError(err);
      msg.className = "formMessage error";
    } finally {
      submit.disabled = false;
    }
  };
}

// ---------------------------------------------------------------------------------------------
// Opt-in, foreground-only proximity alerts
// ---------------------------------------------------------------------------------------------
function renderProxButton() {
  els.proxToggle.textContent = `Proximity Alerts: ${prox.on ? "ON" : "OFF"}`;
  els.proxToggle.setAttribute("aria-pressed", String(prox.on));
  els.proxToggle.classList.toggle("on", prox.on);
}

async function startProximity() {
  if (!("geolocation" in navigator)) {
    toast("Location isn't available on this device.", { kind: "error" });
    return;
  }
  let permission = "Notification" in window ? Notification.permission : "unsupported";
  if (permission === "default") {
    try {
      permission = await Notification.requestPermission();
    } catch {
      permission = "denied";
    }
  }
  prox.on = true;
  prox.centered = false;
  renderProxButton();
  startWatch();
  if (permission !== "granted") {
    toast("System notifications are off, so alerts will appear inside MapSpot only.", { timeout: 7000 });
  }
}

function startWatch() {
  if (prox.watchId != null || !prox.on) return;
  prox.watchId = navigator.geolocation.watchPosition(onPosition, onPositionError, {
    enableHighAccuracy: true,
    maximumAge: 5000,
    timeout: 30000,
  });
}

function pauseWatch() {
  if (prox.watchId == null) return;
  navigator.geolocation.clearWatch(prox.watchId);
  prox.watchId = null;
}

function stopProximity() {
  pauseWatch();
  cancelAnimationFrame(prox.raf);
  prox.on = false;
  prox.last = null;
  notifiedReportIds.clear();
  if (prox.userMarker) prox.userMarker.map = null;
  prox.accuracyCircle?.setMap(null);
  prox.userMarker = null;
  prox.accuracyCircle = null;
  renderProxButton();
}

// Foreground only: stop GPS when the page is hidden, resume when it is visible again.
document.addEventListener("visibilitychange", () => {
  if (!prox.on) return;
  if (document.hidden) pauseWatch();
  else startWatch();
});

function onPosition(pos) {
  if (!prox.on) return;
  const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
  const accuracy = pos.coords.accuracy || 0;
  prox.last = { ...p, accuracy, ts: Date.now() };
  if (!gmap || !libs) return;

  if (!prox.userMarker) {
    const dot = document.createElement("div");
    dot.className = "userDot";
    prox.userMarker = new libs.AdvancedMarkerElement({ map: gmap, position: p, content: dot, zIndex: 999, title: "You are here" });
    prox.accuracyCircle = new libs.Circle({
      map: gmap, center: p, radius: accuracy, clickable: false,
      fillColor: "#1673ff", fillOpacity: 0.1, strokeColor: "#1673ff", strokeOpacity: 0.35, strokeWeight: 1, zIndex: 0,
    });
  } else {
    tweenUserMarker(p);
    prox.accuracyCircle.setCenter(p);
    prox.accuracyCircle.setRadius(accuracy);
  }
  if (!prox.centered) {
    prox.centered = true;
    gmap.panTo(p);
  }
  checkProximity();
  if (view?.openReportId) renderReportInfo(view, view.openReportId);
}

function tweenUserMarker(to, ms = 800) {
  const from = latLngOf(prox.userMarker.position);
  cancelAnimationFrame(prox.raf);
  if (!from || reducedMotion) {
    prox.userMarker.position = to;
    return;
  }
  const t0 = performance.now();
  const step = (now) => {
    if (!prox.userMarker) return;
    const k = Math.min(1, (now - t0) / ms);
    const e = 1 - (1 - k) ** 3;
    prox.userMarker.position = { lat: from.lat + (to.lat - from.lat) * e, lng: from.lng + (to.lng - from.lng) * e };
    if (k < 1) prox.raf = requestAnimationFrame(step);
  };
  prox.raf = requestAnimationFrame(step);
}

let lastGeoErrorAt = 0;
function onPositionError(err) {
  if (err.code === 1) {
    stopProximity();
    toast(geoErrorMessage(err), { kind: "error", title: "Proximity alerts off" });
    return;
  }
  if (Date.now() - lastGeoErrorAt > 60000) {
    lastGeoErrorAt = Date.now();
    toast(geoErrorMessage(err), { kind: "error" });
  }
}

function checkProximity() {
  const v = view;
  if (!prox.on || !prox.last || !v?.data) return;
  for (const [id, entry] of v.reports) {
    const { status } = entry.data;
    const pos = geo(entry.data.location);
    if ((status !== "unverified" && status !== "verified") || !pos) {
      notifiedReportIds.delete(id);
      continue;
    }
    const radius = radiusOf(v, entry.data);
    const distance = haversineMeters(prox.last, pos);
    if (distance <= radius && !notifiedReportIds.has(id)) {
      notifiedReportIds.add(id);
      alertHazard(v, entry, distance, radius);
    } else if (distance > radius * 1.5) {
      notifiedReportIds.delete(id); // left the area: re-entry alerts again
    }
  }
}

function alertHazard(v, entry, distance, radius) {
  const type = HAZARD_TYPES[entry.data.hazardType] || "Explosive hazard";
  const status = STATUS_LABELS[entry.data.status] || "Unverified";
  const title = `⚠ ${type} nearby`;
  const body = `${status} · ${formatDistance(distance)} away (danger radius ${Math.round(radius)} m). Stop. Do not go forward; if you must move, retrace your exact steps.`;

  const t = toast(body, { title, kind: "danger", timeout: 20000 });
  if (t) {
    t.classList.add("clickable");
    t.addEventListener("click", (e) => {
      if (!e.target.closest(".toastClose")) openReportSheet(v, entry.id);
    });
  }
  try {
    navigator.vibrate?.([300, 150, 300, 150, 300]);
  } catch { /* unsupported */ }

  systemNotify(title, {
    body,
    tag: `mapspot-hazard-${entry.id}`,
    renotify: true,
    requireInteraction: entry.data.status === "verified",
    icon: "/favicon.png",
    badge: "/favicon.png",
    vibrate: [300, 150, 300, 150, 300],
    data: { url: `/#map/${v.mapId}` },
  });
}

async function systemNotify(title, options) {
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  try {
    // serviceWorker.ready never settles if no worker is registered, so cap the wait.
    const reg = await Promise.race([navigator.serviceWorker?.ready, new Promise((r) => setTimeout(() => r(null), 1500))]);
    if (reg?.showNotification) {
      await reg.showNotification(title, options);
      return;
    }
  } catch (err) {
    console.warn("Service worker notification failed:", err);
  }
  try {
    new Notification(title, options);
  } catch (err) {
    console.warn("Notification fallback failed:", err); // e.g. Android Chrome requires the SW path
  }
}

// ---------------------------------------------------------------------------------------------
// Static UI wiring
// ---------------------------------------------------------------------------------------------
els.reportToggle.addEventListener("click", () => {
  if (!view?.data) return;
  const on = !view.reportMode;
  if (on) closeSheet();
  setReportMode(view, on);
});
els.cancelMode.addEventListener("click", () => view && setReportMode(view, false));
els.reportGps.addEventListener("click", () => view?.data && reportAtGps(view));
els.showCleared.addEventListener("change", () => view?.reports.forEach((e) => paintReport(view, e)));
els.proxToggle.addEventListener("click", () => (prox.on ? stopProximity() : startProximity()));
els.verifierBtn.addEventListener("click", () => view && isVerifier(view) && openVerifierTools(view));
els.inviteBtn.addEventListener("click", () => view && openRedeemSheet(view));
els.optionsBtn.addEventListener("click", () => view?.data && openMapOptions(view));
els.sheetClose.addEventListener("click", closeSheet);
els.codeChip.addEventListener("click", async () => {
  if (!view) return;
  toast((await copyText(view.mapId)) ? `Map code ${view.mapId} copied. Share it so others can join.` : `Map code: ${view.mapId}`);
});
els.joinBtn.addEventListener("click", async () => {
  const v = view;
  if (!v) return;
  els.joinBtn.disabled = true;
  try {
    await updateDoc(doc(db, "maps", v.mapId), { memberUids: arrayUnion(v.uid) });
    toast("Joined. This map now appears in Your Maps.", { kind: "ok" });
  } catch (err) {
    console.error(err);
    toast("Couldn't join the map.", { kind: "error" });
  } finally {
    els.joinBtn.disabled = false;
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !view) return;
  if (!els.sheet.hidden) closeSheet();
  else if (view.reportMode) setReportMode(view, false);
});
