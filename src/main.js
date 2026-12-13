import { onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut } from "firebase/auth";
import { doc, getDoc, setDoc, serverTimestamp } from "firebase/firestore";
import { auth, db } from "./firebase.js";
import { startYourMaps, stopYourMaps } from "./your_maps.js";
import { initCreateMap } from "./create_map.js";
import { initJoinMap } from "./join_map.js";
import { openMapView, closeMapView } from "./map.js";
import { stashInviteFromUrl, takePendingInvite, redeemInvite, friendlyInviteError } from "./invites.js";
import { toast } from "./ui.js";

// ---------- PWA ----------
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch((err) => console.warn("Service worker registration failed:", err));
  });
}

// Capture ?mapId=…&invite=… before anything rewrites the URL.
stashInviteFromUrl();

// ---------- Auth ----------
const provider = new GoogleAuthProvider();
let currentUser = null;
let authResolved = false;

const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
function login() {
  (isLocal ? signInWithPopup(auth, provider) : signInWithRedirect(auth, provider)).catch((err) => {
    if (err?.code !== "auth/popup-closed-by-user") toast("Sign-in failed. Try again.", { kind: "error" });
  });
}
document.querySelectorAll("[data-action='login']").forEach((el) => (el.onclick = login));
document.getElementById("signoutButton").onclick = () => signOut(auth);

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  authResolved = true;
  document.documentElement.setAttribute("data-user", user ? "loggedin" : "signedout");

  if (!user) {
    stopYourMaps();
    closeMapView();
    renderRoute();
    return;
  }

  ensureUserDoc(user);
  startYourMaps(user);

  const pending = takePendingInvite();
  if (pending?.mapId) {
    if (pending.code) {
      try {
        const res = await redeemInvite(pending.mapId, pending.code, user.uid);
        toast(res.status === "already" ? "You're already a verifier on this map." : `You're now a verifier on “${res.title}”.`, {
          kind: "ok",
          title: "Verifier invite",
        });
      } catch (err) {
        toast(friendlyInviteError(err), { kind: "error", title: "Verifier invite" });
      }
    }
    window.location.hash = `#map/${pending.mapId}`;
    renderRoute();
    return;
  }

  const { page } = parseRoute();
  if (page === "home") window.location.hash = "#yourMaps";
  else renderRoute();
});

async function ensureUserDoc(user) {
  try {
    const ref = doc(db, "users", user.uid);
    const snap = await getDoc(ref);
    if (!snap.exists()) await setDoc(ref, { name: user.displayName || null, updatedAt: serverTimestamp() });
  } catch (err) {
    console.warn("Couldn't create user profile:", err);
  }
}

// ---------- Routing (#home, #yourMaps, #joinMap, #createMap, #map/<id>) ----------
const PAGES = { home: "home", yourMaps: "yourMaps", joinMap: "joinMap", createMap: "createMap", map: "activeMap" };

function parseRoute() {
  const [page = "", id = ""] = window.location.hash.replace(/^#\/?/, "").split("/");
  return { page: PAGES[page] ? page : "home", id: decodeURIComponent(id).toUpperCase() };
}

function renderRoute() {
  if (!authResolved) return;
  let { page, id } = parseRoute();

  // Signed-out users always see the landing page, but the hash is kept so they land there after login.
  if (!currentUser) page = "home";
  else if (page === "home" || (page === "map" && !id)) page = "yourMaps";

  document.querySelectorAll(".mainStuff").forEach((s) => s.classList.toggle("active", s.id === PAGES[page]));
  document.querySelectorAll("#navbarBottom a").forEach((a) => {
    const current = a.getAttribute("href") === `#${page}`;
    a.classList.toggle("current", current);
    if (current) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  document.body.dataset.page = page;

  if (page === "map") openMapView(id, currentUser);
  else closeMapView();

  if (page === "createMap") initCreateMap();
  if (page === "joinMap") initJoinMap();
}

window.addEventListener("hashchange", renderRoute);
