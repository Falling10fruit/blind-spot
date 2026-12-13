import { arrayUnion, doc, runTransaction, serverTimestamp, setDoc, updateDoc } from "firebase/firestore";
import { auth, db } from "./firebase.js";
import { randomToken } from "./ui.js";

// URL-safe, no look-alike characters (0/O, 1/l/I).
const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
const PENDING_KEY = "mapspot.pendingInvite";

export class InviteError extends Error {}

export function inviteLink(mapId, code) {
  const url = new URL("/", window.location.origin);
  url.searchParams.set("mapId", mapId);
  url.searchParams.set("invite", code);
  return url.toString();
}

export async function createInvite(mapId, uid, { label, maxUses }) {
  const code = randomToken(12, INVITE_ALPHABET);
  await setDoc(doc(db, "maps", mapId, "invites", code), {
    code,
    label,
    createdBy: uid,
    createdAt: serverTimestamp(),
    maxUses,
    usedCount: 0,
    revoked: false,
  });
  return code;
}

export function revokeInvite(mapId, code) {
  return updateDoc(doc(db, "maps", mapId, "invites", code), { revoked: true });
}

// Accepts a full invite link ("...?mapId=X&invite=Y") or a bare invite code.
export function parseInviteInput(raw, fallbackMapId = "") {
  const text = String(raw || "").trim();
  if (!text) return null;
  if (/invite=/.test(text)) {
    try {
      const url = new URL(text, window.location.origin);
      const code = url.searchParams.get("invite");
      const mapId = (url.searchParams.get("mapId") || fallbackMapId || "").toUpperCase();
      if (code) return { mapId, code: code.trim() };
    } catch { /* fall through to bare code */ }
  }
  return { mapId: String(fallbackMapId || "").toUpperCase(), code: text };
}

export function isValidInviteCode(code) {
  return /^[A-Za-z0-9]{10,12}$/.test(code || "");
}

/**
 * Validates and redeems an invite atomically:
 * revoked == false && usedCount < maxUses → usedCount + 1, redemption record, arrayUnion(uid) into verifierUids.
 * Resolves { status: 'redeemed' | 'already', title }.
 */
export async function redeemInvite(mapId, code, uid) {
  if (!/^[A-Z0-9]{8}$/.test(mapId || "")) throw new InviteError("Enter the 8-character map code that goes with this invite.");
  if (!isValidInviteCode(code)) throw new InviteError("That invite code doesn't look right (10–12 letters and numbers).");

  const mapRef = doc(db, "maps", mapId);
  const inviteRef = doc(db, "maps", mapId, "invites", code);
  const redemptionRef = doc(db, "maps", mapId, "redemptions", uid);

  return runTransaction(db, async (tx) => {
    const mapSnap = await tx.get(mapRef);
    if (!mapSnap.exists()) throw new InviteError("That map doesn't exist.");
    const map = mapSnap.data();
    if ((map.verifierUids || []).includes(uid)) return { status: "already", title: map.title };

    const inviteSnap = await tx.get(inviteRef);
    if (!inviteSnap.exists()) throw new InviteError("Invite code not found for this map.");
    const invite = inviteSnap.data();
    if (invite.revoked) throw new InviteError("This invite has been revoked.");
    if (invite.usedCount >= invite.maxUses) throw new InviteError("This invite has already been fully used.");

    const redemptionSnap = await tx.get(redemptionRef);
    if (redemptionSnap.exists()) throw new InviteError("You've already redeemed an invite for this map.");

    tx.update(inviteRef, { usedCount: invite.usedCount + 1 });
    const name = (auth.currentUser?.displayName || "").slice(0, 100);
    tx.set(redemptionRef, { inviteCode: code, redeemedAt: serverTimestamp(), ...(name ? { name } : {}) });
    tx.update(mapRef, { verifierUids: arrayUnion(uid), memberUids: arrayUnion(uid) });
    return { status: "redeemed", title: map.title };
  });
}

export function friendlyInviteError(err) {
  if (err instanceof InviteError) return err.message;
  if (err?.code === "permission-denied") return "This invite is no longer valid.";
  if (err?.code === "unavailable") return "You're offline. Redeeming an invite needs a connection.";
  console.error(err);
  return "Couldn't redeem the invite. Try again.";
}

// ---- ?mapId=…&invite=… deep links survive the sign-in redirect via sessionStorage ----
export function stashInviteFromUrl() {
  const url = new URL(window.location.href);
  const mapId = url.searchParams.get("mapId");
  const invite = url.searchParams.get("invite");
  if (!mapId) return;
  try {
    sessionStorage.setItem(PENDING_KEY, JSON.stringify({ mapId: mapId.toUpperCase(), code: invite || "" }));
  } catch { /* storage unavailable */ }
  url.searchParams.delete("mapId");
  url.searchParams.delete("invite");
  history.replaceState(null, "", url.pathname + url.search + url.hash);
}

export function takePendingInvite() {
  try {
    const raw = sessionStorage.getItem(PENDING_KEY);
    sessionStorage.removeItem(PENDING_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
