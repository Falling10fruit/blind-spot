import { initializeApp } from "firebase/app";
import { getAuth } from "firebase/auth";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";

// Firebase web config is public by design; access is enforced by firestore.rules.
// The Firebase project id is an infrastructure identifier and intentionally predates the MapSpot name.
const firebaseConfig = {
  apiKey: "AIzaSyBojd6jgCVy8WPvk0J67bWPiwFcGWSPNP4",
  authDomain: "blind-spot-33a21.firebaseapp.com",
  projectId: "blind-spot-33a21",
  storageBucket: "blind-spot-33a21.firebasestorage.app",
  messagingSenderId: "22209130170",
  appId: "1:22209130170:web:4ce6cc9fa5c95b00ee5c83",
};

export const AUTH_DOMAIN = firebaseConfig.authDomain;
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

// Persistent cache keeps hazard maps readable with patchy connectivity and queues reports offline.
// Falls back to memory automatically where IndexedDB is unavailable (e.g. some private modes).
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
