import { importLibrary } from "@googlemaps/js-api-loader";

// Thanks gemini
let map;
let marker;

async function initMap() {
  // 1. Import required modern libraries
  const { Map } = await importLibrary("maps");
  const { AdvancedMarkerElement } = await importLibrary("marker");
  const { Autocomplete } = await importLibrary("places");

  const defaultCenter = { lat: -6.2088, lng: 106.8456 }; // Jakarta

  // 2. Initialize the map (mapId is required for AdvancedMarkerElement)
  map = new Map(document.getElementById("map"), {
    center: defaultCenter,
    zoom: 13,
    mapId: "DEMO_MAP_ID",
  });

  // 3. Create a draggable marker
  marker = new AdvancedMarkerElement({
    map: map,
    position: defaultCenter,
    gmpDraggable: true,
    title: "Drag me or click anywhere on the map",
  });

  updateCoordinates(defaultCenter);

  // 4. Listen for map clicks to move the marker
  map.addListener("click", (event) => {
    const clickedLocation = event.latLng;
    marker.position = clickedLocation;
    map.panTo(clickedLocation);
    updateCoordinates(clickedLocation.toJSON());
  });

  // 5. Listen for marker drag end
  marker.addListener("dragend", () => {
    const newPosition = marker.position;
    updateCoordinates({ lat: newPosition.lat, lng: newPosition.lng });
  });

  // 6. Set up Places Autocomplete on the search input
  const input = document.getElementById("search-input");
  const autocomplete = new Autocomplete(input, {
    fields: ["geometry", "name", "formatted_address"],
  });

  autocomplete.addListener("place_changed", () => {
    const place = autocomplete.getPlace();
    if (!place.geometry || !place.geometry.location) return;

    const location = place.geometry.location;
    map.setCenter(location);
    map.setZoom(16);
    marker.position = location;
    updateCoordinates(location.toJSON());
  });
}

// Helper to display/store the chosen latitude and longitude
function updateCoordinates(coords) {
  document.getElementById("lat-lng").textContent =
    `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`;

}
