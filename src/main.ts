// Import the functions you need from the SDKs you need
import { initializeApp } from "firebase/app";
import { getAuth, onAuthStateChanged } from "firebase/auth";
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
onAuthStateChanged(auth, (user) => {
  if (user) {
    const uid = user.uid;
    document.documentElement.setAttribute('data-user', 'loggedin');

  } else {
    document.documentElement.setAttribute('data-user', 'signedout');
  }
});
