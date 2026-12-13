import { doc, getDoc, setDoc, GeoPoint, serverTimestamp } from "firebase/firestore";
import { auth, db } from "./firebase.js";
import { importLibrary, MAP_ID, latLngOf } from "./gmaps.js";
import { DEFAULT_ALERT_RADIUS, geoErrorMessage, getCurrentPosition, randomToken } from "./ui.js";

const MAP_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DEFAULT_CENTER = { lat: -6.2088, lng: 106.8456 }; // Jakarta
const DEFAULT_ZOOM = 13;

const $ = (id) => document.getElementById(id);
const form = $("createForm");
const titleInput = $("map_title");
const descInput = $("map_description");
const regionInput = $("map_region");
const latInput = $("lat_input");
const lngInput = $("lng_input");
const zoomOut = $("zoom_display");
const radiusInput = $("alert_radius");
const locateButton = $("useMyLocation");
const pickerStatus = $("pickerStatus");
const createButton = $("createMapButton");
const createMsg = $("createMessage");

const state = { ...DEFAULT_CENTER, zoom: DEFAULT_ZOOM };
let map = null;
let marker = null;
let started = false;

export function initCreateMap() {
  if (started) return;
  started = true;
  writeInputs();
  buildPicker().catch((err) => {
    console.error(err);
    setPickerStatus("The map couldn't load. You can still type coordinates below.", "error");
  });
}

async function buildPicker() {
  const [{ Map }, { AdvancedMarkerElement }] = await Promise.all([importLibrary("maps"), importLibrary("marker")]);

  map = new Map($("map"), {
    center: { lat: state.lat, lng: state.lng },
    zoom: state.zoom,
    mapId: MAP_ID,
    gestureHandling: "cooperative",
    clickableIcons: false,
    streetViewControl: false,
    mapTypeControl: false,
    fullscreenControl: false,
  });

  marker = new AdvancedMarkerElement({
    map,
    position: { lat: state.lat, lng: state.lng },
    gmpDraggable: true,
    title: "Map opens here: click the map or drag the pin",
  });

  map.addListener("click", (e) => {
    if (!e.latLng) return;
    e.stop?.();
    setLocation(e.latLng.lat(), e.latLng.lng(), { pan: true });
  });

  marker.addEventListener("gmp-dragend", () => {
    const p = latLngOf(marker.position);
    if (p) setLocation(p.lat, p.lng);
  });

  map.addListener("zoom_changed", () => {
    const z = map.getZoom();
    if (Number.isFinite(z)) {
      state.zoom = z;
      zoomOut.textContent = String(Math.round(z));
    }
  });

  // Optional place search; failure (e.g. Places API not enabled) shouldn't block the picker.
  try {
    const { PlaceAutocompleteElement } = await importLibrary("places");
    const search = new PlaceAutocompleteElement();
    $("search-container").replaceChildren(search);
    search.addEventListener("gmp-select", async ({ placePrediction }) => {
      const place = placePrediction.toPlace();
      await place.fetchFields({ fields: ["location", "displayName", "formattedAddress"] });
      if (!place.location) return;
      const p = latLngOf(place.location);
      map.setZoom(15);
      setLocation(p.lat, p.lng, { pan: true });
      if (!regionInput.value.trim() && place.displayName) regionInput.value = place.displayName;
    });
  } catch (err) {
    console.warn("Places search unavailable:", err);
    $("search-container").hidden = true;
  }
}

function validLatLng(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

function writeInputs() {
  latInput.value = state.lat.toFixed(6);
  lngInput.value = state.lng.toFixed(6);
  zoomOut.textContent = String(Math.round(state.zoom));
}

function setLocation(lat, lng, { pan = false, fromInput = false } = {}) {
  if (!validLatLng(lat, lng)) return;
  state.lat = lat;
  state.lng = lng;
  if (!fromInput) writeInputs();
  if (marker) marker.position = { lat, lng };
  if (map && pan) map.panTo({ lat, lng });
  setPickerStatus("");
}

function onCoordInput() {
  const lat = parseFloat(latInput.value);
  const lng = parseFloat(lngInput.value);
  const ok = validLatLng(lat, lng);
  latInput.toggleAttribute("aria-invalid", !ok);
  lngInput.toggleAttribute("aria-invalid", !ok);
  if (ok) setLocation(lat, lng, { pan: true, fromInput: true });
}
latInput.addEventListener("input", onCoordInput);
lngInput.addEventListener("input", onCoordInput);

locateButton.addEventListener("click", async () => {
  locateButton.disabled = true;
  setPickerStatus("Finding your location…");
  try {
    const pos = await getCurrentPosition();
    if (map) map.setZoom(Math.max(state.zoom, 15));
    setLocation(pos.coords.latitude, pos.coords.longitude, { pan: true });
    setPickerStatus(`Centered on you (±${Math.round(pos.coords.accuracy)} m).`, "ok");
  } catch (err) {
    setPickerStatus(geoErrorMessage(err), "error");
  } finally {
    locateButton.disabled = false;
  }
});

function setPickerStatus(text, kind = "") {
  pickerStatus.textContent = text;
  pickerStatus.className = "hint" + (kind ? ` ${kind}` : "");
}

function showMessage(text, kind = "") {
  createMsg.textContent = text;
  createMsg.className = "formMessage" + (kind ? ` ${kind}` : "");
}

async function uniqueMapCode() {
  for (let i = 0; i < 6; i++) {
    const code = randomToken(8, MAP_CODE_ALPHABET);
    if (!(await getDoc(doc(db, "maps", code))).exists()) return code;
  }
  throw new Error("Couldn't allocate a map code.");
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  if (!user) return showMessage("Sign in to create a map.", "error");

  const title = titleInput.value.trim();
  const description = descInput.value.trim();
  const regionLabel = regionInput.value.trim();
  const radius = Number(radiusInput.value);
  const lat = parseFloat(latInput.value);
  const lng = parseFloat(lngInput.value);

  if (!title) {
    titleInput.focus();
    return showMessage("Give your map a title first.", "error");
  }
  if (!validLatLng(lat, lng)) return showMessage("Pick a valid location (latitude −90…90, longitude −180…180).", "error");
  if (!Number.isFinite(radius) || radius < 10 || radius > 5000) return showMessage("Alert radius must be between 10 and 5000 m.", "error");

  createButton.disabled = true;
  showMessage("Creating your map…");
  try {
    const code = await uniqueMapCode();
    const zoom = Math.min(22, Math.max(1, Math.round(map?.getZoom() ?? state.zoom)));
    await setDoc(doc(db, "maps", code), {
      title,
      description,
      ...(regionLabel ? { regionLabel } : {}),
      initialCenter: new GeoPoint(lat, lng),
      initialZoom: zoom,
      defaultAlertRadiusMeters: radius,
      createdBy: user.uid,
      createdAt: serverTimestamp(),
      verifierUids: [user.uid],
      memberUids: [user.uid],
    });
    form.reset();
    radiusInput.value = String(DEFAULT_ALERT_RADIUS);
    writeInputs();
    showMessage("");
    window.location.hash = `#map/${code}`;
  } catch (err) {
    console.error(err);
    showMessage(err?.code === "unavailable" ? "You're offline. Creating a map needs a connection." : "Couldn't create the map. Try again.", "error");
  } finally {
    createButton.disabled = false;
  }
});
