import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, signOut } from "firebase/auth";
import { getDoc, getFirestore, doc, setDoc } from "firebase/firestore";
import begin_listing from "./your_maps";

const firebaseConfig = {
  apiKey: "AIzaSyBojd6jgCVy8WPvk0J67bWPiwFcGWSPNP4",
  authDomain: "blind-spot-33a21.firebaseapp.com",
  projectId: "blind-spot-33a21",
  storageBucket: "blind-spot-33a21.firebasestorage.app",
  messagingSenderId: "22209130170",
  appId: "1:22209130170:web:4ce6cc9fa5c95b00ee5c83"
};

// Initialize Firebase
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app); let user_ref;
const provider = new GoogleAuthProvider();

onAuthStateChanged(auth, async (user) => {
  if (user) {
    document.documentElement.setAttribute('data-user', 'loggedin');
    if (window.location.hash != "yourMaps") window.location.hash = 'yourMaps';

    user_ref = doc(db, "users", user.uid);
    let user_snap = await getDoc(user_ref);
    if (!user_snap.exists()) {
      setDoc(user_ref, {
        name: user.displayName,
        saved_maps: []
      });
    }

    begin_listing();
  } else {
    document.documentElement.setAttribute('data-user', 'signedout');
    if (window.location.hash != "home") window.location.hash = 'home';
  }
});

// props to gemini
const isLocal = ["localhost", "127.0.0.1"].includes(window.location.hostname);
document.getElementById("loginButton").onclick = () => {
  if (isLocal) {
    signInWithPopup(auth, provider);
  } else {
    signInWithRedirect(auth, provider);
  }
}

document.getElementById("signoutButton").onclick = () => signOut(auth);

// props to gemini
function renderPage() {
  // Default to 'home' if there is no hash
  const pageId = window.location.hash.replace('#', '') || 'home';

  document.querySelectorAll('.mainStuff').forEach(p => p.classList.remove('active'));
  const target = document.getElementById(pageId);
  if (target) target.classList.add('active');
}

// Run when the URL hash changes (clicks or Back/Forward buttons)
window.addEventListener('hashchange', renderPage);
// Run on initial page load
window.addEventListener('DOMContentLoaded', renderPage);

export { auth, db, user_ref }
