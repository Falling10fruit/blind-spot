import { collection, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { db } from "./firebase.js";
import { esc, timeAgo } from "./ui.js";

const list = document.getElementById("mapList");
let unsub = null;

export function startYourMaps(user) {
  stopYourMaps();
  list.innerHTML = `<p class="emptyState">Loading your maps…</p>`;

  const base = collection(db, "maps");
  const mine = where("memberUids", "array-contains", user.uid);

  const subscribe = (q, allowFallback) =>
    onSnapshot(
      q,
      (snap) => render(snap.docs, user),
      (err) => {
        // Composite index not deployed yet → fall back to an unordered query (sorted client-side).
        if (allowFallback && err.code === "failed-precondition") {
          console.warn("maps(memberUids, createdAt) index missing; run `firebase deploy --only firestore:indexes`.");
          unsub = subscribe(query(base, mine), false);
          return;
        }
        console.error(err);
        list.innerHTML = `<p class="emptyState error">Couldn't load your maps. Check your connection.</p>`;
      }
    );

  unsub = subscribe(query(base, mine, orderBy("createdAt", "desc")), true);
}

export function stopYourMaps() {
  if (unsub) unsub();
  unsub = null;
}

function render(docs, user) {
  if (!docs.length) {
    list.innerHTML = `
      <div class="emptyState card">
        <h3>No maps yet</h3>
        <p>Create a map for your area, or join one with a code from its creator.</p>
        <div class="resultActions">
          <a class="primaryButton" href="#createMap">Create a map</a>
          <a class="secondaryButton" href="#joinMap">Join a map</a>
        </div>
      </div>`;
    return;
  }

  const sorted = [...docs].sort((a, b) => (b.data().createdAt?.toMillis?.() ?? Infinity) - (a.data().createdAt?.toMillis?.() ?? Infinity));
  list.replaceChildren(...sorted.map((d) => item(d, user)));
}

function item(snap, user) {
  const data = snap.data();
  const role =
    data.createdBy === user.uid ? "Creator" : (data.verifierUids || []).includes(user.uid) ? "Verifier" : "Member";
  const a = document.createElement("a");
  a.className = "mapItem";
  a.href = `#map/${snap.id}`;
  a.innerHTML = `
    <div class="mapItemMain">
      <h3>${esc(data.title || data.name || "Untitled map")}</h3>
      ${data.regionLabel ? `<p class="mapItemRegion">${esc(data.regionLabel)}</p>` : ""}
      ${data.description ? `<p class="mapItemDesc">${esc(data.description)}</p>` : ""}
    </div>
    <div class="mapItemMeta">
      <span class="badge ${role.toLowerCase()}">${role}</span>
      <span class="mapItemCode">${esc(snap.id)}</span>
      <span class="hint">${data.createdAt ? `Created ${esc(timeAgo(data.createdAt))}` : "Syncing…"}</span>
    </div>
    <span class="mapItemArrow" aria-hidden="true">→</span>`;
  return a;
}
