import { arrayUnion, doc, getDoc, updateDoc } from "firebase/firestore";
import { db, user_ref } from "./main"

const err_msg = document.getElementById("mapExistence");
const code_input = document.getElementById("mapCodeInput");
const password_input = document.getElementById("passwordInput");
document.getElementById("joinMapButton").onclick = async () => {
  const code = code_input.value;
  const map_snap = await getDoc(doc(db, "maps", code));
  if (map_snap.exists()) {
    const data = map_snap.data();
    if (data.uses_password) {
      if (data.password == password_input) {
        success();
      } else {
        err_msg.innerText("Passwrd incorrect");
      }
    }
    success();
  } else {
    err_msg.innerText("That room doesn't exist!")
  }
};

function success() {
  updateDoc(user_ref, { saved_maps: arrayUnion(code) });
  window.location.hash = 'yourMaps';
}
