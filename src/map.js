import { setOptions, importLibrary } from "@googlemaps/js-api-loader"

import { auth, db } from "./main";
import { collection, getDoc } from "firebase/firestore"

setOptions({
  key: import.meta.env.VITE_GOOGLE_MAPS_API_KEY,
  v: 'weekly'
});

export default async function get_map(map_element) {
  const { Map, InfoWindow } = await importLibrary('maps');
  const { AdvancedMarkerElement } = await importLibrary('marker');

  const map = new Map(map_element, {
    center: { lat: -6.2088, lng: 106.8456 },
    zoom: 11,
    mapId: 'DEMO_MAP_ID',
  });

  const info_window = new InfoWindow();
}
