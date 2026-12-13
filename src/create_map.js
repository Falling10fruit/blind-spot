import { importLibrary, setOptions } from "@googlemaps/js-api-loader";

// Thanks gemini
let map;
let marker;

setOptions({
  key: import.meta.env.VITE_GOOGLE_MAPS_API_KEY,
  v: 'weekly'
});
initMap();

async function initMap() {
  // 1. Import required modern libraries
  const { Map } = await importLibrary("maps");
  const { AdvancedMarkerElement } = await importLibrary("marker");
  const { PlaceAutocompleteElement } = await importLibrary("places");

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
  map.addListener("gmp-click", (event) => {
    const clickedLocation = event.latLng;
    marker.position = clickedLocation;
    map.panTo(clickedLocation);
    updateCoordinates(clickedLocation.toJSON());
  });

  // 5. Listen for marker drag end
  marker.addListener("gmp-dragend", () => {
    const newPosition = marker.position;
    updateCoordinates({ lat: newPosition.lat, lng: newPosition.lng });
  });

  // 6. Set up Places Autocomplete on the search input
  const container = document.getElementById("search-container");
  const placeAutocomplete = new PlaceAutocompleteElement();
  container.appendChild(placeAutocomplete);

  placeAutocomplete.addEventListener("gmp-select", async ({ placePrediction }) => {
    const place = placePrediction.toPlace();

    // Fetch the new Place class equivalents of geometry, name, and formatted_address
    await place.fetchFields({
      fields: ["location", "displayName", "formattedAddress"],
    });

    if (!place.location) return;

    const location = place.location;
    map.setCenter(location);
    map.setZoom(16);
    marker.position = location;
    updateCoordinates(location.toJSON());
  });
}

let coords_recorded = {lat: -6.2088, lng: 106.8456}

// Helper to display/store the chosen latitude and longitude
function updateCoordinates(coords) {
  document.getElementById("lat-lng").textContent =
    `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`;

  coords_recorded = coords;
}

function generate_code() {
  const chars = 'QWERTYUIOPASDFGHJKLZXCVBNM1234567890';
  let final_code = '';
  for (let i = 0; i < 8; i++) {
    final_code += chars[Math.floor(Math.random() * 36)];
  }
  return final_code;
}

const name_input = document.getElementById("map_name");
const password_input = document.getElementById("map_password");
const password_check = document.getElementById("using_password");

import { doc, setDoc, collection, updateDoc, arrayUnion } from "firebase/firestore";
import { db, user_ref } from "./main";

const create_button = document.getElementById("createMapButton");
const create_msg = document.getElementById("createMessage");
const code_result = document.getElementById("codeResult");
const copy_button = document.getElementById("copyCodeButton");

// Disable the password field when "not using a password" is on
function syncPasswordField() {
  password_input.disabled = password_check.checked;
  if (password_check.checked) password_input.value = "";
}
password_check.addEventListener("change", syncPasswordField);
syncPasswordField();

create_button.onclick = async () => {
  create_msg.className = "formMessage";
  if (!name_input.value.trim()) {
    create_msg.textContent = "Give your map a name first.";
    create_msg.classList.add("error");
    return;
  }
  if (!password_check.checked && !password_input.value) {
    create_msg.textContent = "Enter a password, or switch on \"not using a password\".";
    create_msg.classList.add("error");
    return;
  }

  create_button.disabled = true;
  const code = generate_code();
  const is_using_password = password_check.checked;
  try {
    await setDoc(doc(db, "maps", code), {
      name: name_input.value.trim(),
      uses_password: !is_using_password,
      password: password_input.value
    });
    await updateDoc(user_ref, { saved_maps: arrayUnion(code) });

    create_msg.textContent = "";
    document.getElementById("code_display").innerText = code;
    code_result.hidden = false;
    code_result.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    console.error(err);
    create_msg.textContent = "Couldn't create the map. Try again.";
    create_msg.classList.add("error");
  } finally {
    create_button.disabled = false;
  }
};

copy_button.onclick = async () => {
  try {
    await navigator.clipboard.writeText(document.getElementById("code_display").innerText);
    copy_button.textContent = "Copied!";
    setTimeout(() => (copy_button.textContent = "Copy code"), 1500);
  } catch { /* clipboard unavailable */ }
};
