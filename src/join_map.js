import { arrayUnion, doc, getDoc, updateDoc } from "firebase/firestore";
import { db, user_ref } from "./main"

const form = document.getElementById("joinForm");
const err_msg = document.getElementById("mapExistence");
const code_input = document.getElementById("mapCodeInput");
const password_input = document.getElementById("passwordInput");
const join_button = document.getElementById("joinMapButton");

function show(msg, kind) {
  err_msg.textContent = msg;
  err_msg.className = "formMessage" + (kind ? " " + kind : "");
}

code_input.addEventListener("input", () => {
  code_input.value = code_input.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
  show("");
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const code = code_input.value.trim().toUpperCase();
  if (code.length !== 8) return show("Map codes are 8 characters long.", "error");

  join_button.disabled = true;
  show("Looking for that map…");
  try {
    const map_snap = await getDoc(doc(db, "maps", code));
    if (!map_snap.exists()) return show("That map doesn't exist!", "error");

    const data = map_snap.data();
    if (data.uses_password && data.password !== password_input.value) {
      return show("Password incorrect.", "error");
    }

    await updateDoc(user_ref, { saved_maps: arrayUnion(code) });
    show("You're in!", "ok");
    form.reset();
    show("");
    window.location.hash = "yourMaps";
  } catch (err) {
    console.error(err);
    show("Something went wrong. Try again.", "error");
  } finally {
    join_button.disabled = false;
  }
});
