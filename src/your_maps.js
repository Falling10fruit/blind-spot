import { documentId, onSnapshot, query, where, collection } from "firebase/firestore";
import { db, user_ref } from "./main";

const list = document.getElementById("mapList");

let map_ref;

let old_list = [];
let unsub = () => { };
export default function begin_listing() {
  onSnapshot(user_ref, (snap) => {
    const data = snap.data();
    if (data.saved_maps != old_list) {
      unsub();
      old_list = data.saved_maps;
  
      console.log(old_list)
      unsub = onSnapshot(query(
        collection(db, "maps"), where(documentId(), "in", old_list)
      ), (snap) => {
        list.replaceChildren()
  
        snap.forEach(generate_item)
      });
    }
  });
}

function generate_item(doc) {
  const data = doc.data();

  const template = document.createElement("div");
  template.setAttribute("class", "mapItem")
  template.innerHTML = `<h2>${data.name} →</h2>`
  list.appendChild(template);
  template.onclick = () => {
    map_ref = doc.ref;
  };
}

const map = document.getElementById("mainMap");

// props to gemini
map.addListener('gmp-click', async (event) => {
  const lat = event.latLng.lat();
  const lng = event.latLng.lng();

  // Optional: Ask the user for a label (cancel aborts creating the pin)
  const title = prompt('Enter a title for this marker:');
  if (!title) return;

  try {
    await addDoc(collection(db, 'locations'), {
      title,
      location: new GeoPoint(lat, lng),
      last_updated: new Date(),
      confirmed: false
    });
  } catch (err) {
    console.error('Error saving marker to Firestore:', err);
  }
});