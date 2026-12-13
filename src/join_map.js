import { arrayUnion, doc, getDoc, updateDoc } from "firebase/firestore";
import { auth, db } from "./firebase.js";
import { friendlyInviteError, parseInviteInput, redeemInvite } from "./invites.js";
import { toast } from "./ui.js";

const form = document.getElementById("joinForm");
const joinMsg = document.getElementById("mapExistence");
const codeInput = document.getElementById("mapCodeInput");
const joinButton = document.getElementById("joinMapButton");

const inviteForm = document.getElementById("inviteForm");
const inviteInput = document.getElementById("inviteInput");
const inviteMapInput = document.getElementById("inviteMapInput");
const inviteMsg = document.getElementById("inviteMessage");
const inviteButton = document.getElementById("redeemInviteButton");

function show(el, msg, kind = "") {
  el.textContent = msg;
  el.className = "formMessage" + (kind ? ` ${kind}` : "");
}

const normalizeCode = (input) => () => {
  input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
};
codeInput.addEventListener("input", () => (normalizeCode(codeInput)(), show(joinMsg, "")));
inviteMapInput.addEventListener("input", () => (normalizeCode(inviteMapInput)(), show(inviteMsg, "")));

// An invite link pasted into the code box fills in the map code too.
inviteInput.addEventListener("input", () => {
  show(inviteMsg, "");
  const parsed = parseInviteInput(inviteInput.value);
  if (parsed && /invite=/.test(inviteInput.value) && parsed.mapId) {
    inviteMapInput.value = parsed.mapId;
    inviteInput.value = parsed.code;
  }
});

export function initJoinMap() {
  if (!inviteMapInput.value && codeInput.value.length === 8) inviteMapInput.value = codeInput.value;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  const code = codeInput.value.trim().toUpperCase();
  if (!user) return show(joinMsg, "Sign in first.", "error");
  if (code.length !== 8) return show(joinMsg, "Map codes are 8 characters long.", "error");

  joinButton.disabled = true;
  show(joinMsg, "Looking for that map…");
  try {
    const snap = await getDoc(doc(db, "maps", code));
    if (!snap.exists()) return show(joinMsg, "That map doesn't exist.", "error");
    if (!(snap.data().memberUids || []).includes(user.uid)) {
      await updateDoc(snap.ref, { memberUids: arrayUnion(user.uid) });
    }
    form.reset();
    show(joinMsg, "");
    window.location.hash = `#map/${code}`;
  } catch (err) {
    console.error(err);
    show(joinMsg, err?.code === "unavailable" ? "You're offline. Joining needs a connection." : "Something went wrong. Try again.", "error");
  } finally {
    joinButton.disabled = false;
  }
});

inviteForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const user = auth.currentUser;
  if (!user) return show(inviteMsg, "Sign in first.", "error");
  const parsed = parseInviteInput(inviteInput.value, inviteMapInput.value || codeInput.value);
  if (!parsed) return show(inviteMsg, "Paste an invite link or code.", "error");

  inviteButton.disabled = true;
  show(inviteMsg, "Checking invite…");
  try {
    const res = await redeemInvite(parsed.mapId, parsed.code, user.uid);
    inviteForm.reset();
    show(inviteMsg, "");
    toast(res.status === "already" ? "You're already a verifier on this map." : `You're now a verifier on “${res.title}”.`, {
      kind: "ok",
      title: "Verifier clearance",
    });
    window.location.hash = `#map/${parsed.mapId}`;
  } catch (err) {
    show(inviteMsg, friendlyInviteError(err), "error");
  } finally {
    inviteButton.disabled = false;
  }
});
