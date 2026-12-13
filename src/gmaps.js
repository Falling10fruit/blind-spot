import { setOptions, importLibrary } from "@googlemaps/js-api-loader";

// setOptions must run exactly once, before the first importLibrary call.
setOptions({
  key: import.meta.env.VITE_GOOGLE_MAPS_API_KEY,
  v: "weekly",
});

// AdvancedMarkerElement requires a map id. Set VITE_GOOGLE_MAPS_MAP_ID for a styled production map.
export const MAP_ID = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || "DEMO_MAP_ID";

export { importLibrary };

export function latLngOf(p) {
  if (!p) return null;
  return typeof p.lat === "function" ? { lat: p.lat(), lng: p.lng() } : { lat: Number(p.lat), lng: Number(p.lng) };
}
