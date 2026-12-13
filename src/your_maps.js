import { documentId, onSnapshot, query, where, collection } from "firebase/firestore";
import { db, user_ref } from "./main";

const list = document.getElementById("mapList");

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
  const data = doc.data;

  const template = document.createElement("div");
  template.setAttribute("class", "mapItem")
  template.innerHTML = `<h2>${data.name} →</h2>`
  list.appendChild(template);
  template.onclick = () => {

  };
}