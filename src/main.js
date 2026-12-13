// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithRedirect, getRedirectResult, signOut } from "firebase/auth";
// TODO: Add SDKs for Firebase products that you want to use
// https://firebase.google.com/docs/web/setup#available-libraries

// Your web app's Firebase configuration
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
const provider = new GoogleAuthProvider();

onAuthStateChanged(auth, (user) => {
  console.log(user);
  if (user) {
    const uid = user.uid;
    document.documentElement.setAttribute('data-user', 'loggedin');
    window.location.hash = 'dashboard';
  } else {
    document.documentElement.setAttribute('data-user', 'signedout');
    window.location.hash = 'home';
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

  document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
  const target = document.getElementById(pageId);
  if (target) target.classList.add('active');
}

// Run when the URL hash changes (clicks or Back/Forward buttons)
window.addEventListener('hashchange', renderPage);
// Run on initial page load
window.addEventListener('DOMContentLoaded', renderPage);
