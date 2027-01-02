
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";

import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  addDoc,
  collection,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  runTransaction,
  deleteDoc,
  getDocs,
  updateDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAn_TZx7LhHGawQx5FhrkPFAjTnvjJzzvM",
  authDomain: "our-money-1bb17.firebaseapp.com",
  projectId: "our-money-1bb17",
  storageBucket: "our-money-1bb17.firebasestorage.app",
  messagingSenderId: "817596350439",
  appId: "1:817596350439:web:94fdba90d79775f46bc742"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = id => document.getElementById(id);

let currentUser = null;
let householdId = null;
let members = {};
let salaries = {};
let periods = [];
let expenses = [];
let selectedPeriod = "";

let unsubMembers;
let unsubPeriods;
let unsubSalaries;
let unsubExpenses;

let pinAttempts = 0;
let pinCooldownUntil = 0;
let pinChecking = false;

const money = n => new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP"
}).format(Number(n) || 0);

const show = (id, visible = true) => {
  const element = $(id);
  if (!element) return;
  element.hidden = !visible;
  element.classList.toggle("hidden", !visible);
};

const msg = (id, value) => {
  if ($(id)) $(id).textContent = value;
};

function friendlyError(error) {
  const errors = {
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/email-already-in-use": "This email is already registered.",
    "auth/weak-password": "Your password must be at least 6 characters.",
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/user-not-found": "No account found with this email.",
    "auth/wrong-password": "Incorrect password.",
    "auth/missing-password": "Please enter your password.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/network-request-failed": "Please check your internet connection.",
    "auth/requires-recent-login": "Please log in again before changing your password."
  };

  return errors[error.code] || error.message;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b =>
    b.toString(16).padStart(2, "0")
  ).join("").toUpperCase();
}

function cleanup() {
  unsubMembers?.();
  unsubPeriods?.();
  unsubSalaries?.();
  unsubExpenses?.();
}

// ======================================
// PIN SECURITY HELPERS
// ======================================

function pinStorageKey() {
  return currentUser ? `ourmoney_pin_${currentUser.uid}` : "";
}

function lockStorageKey() {
  return currentUser ? `ourmoney_lock_${currentUser.uid}` : "";
}

function getSavedPin() {
  if (!pinStorageKey()) return null;

  try {
    return JSON.parse(localStorage.getItem(pinStorageKey()));
  } catch {
    return null;
  }
}

function isAppLockEnabled() {
  if (!lockStorageKey()) return false;
  return localStorage.getItem(lockStorageKey()) !== "false";
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPin(pin, saltHex) {
  const encoder = new TextEncoder();

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const salt = new Uint8Array(
    saltHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16))
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 200000,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );

  return bytesToHex(new Uint8Array(bits));
}

async function savePin(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = bytesToHex(salt);
  const hash = await hashPin(pin, saltHex);

  localStorage.setItem(
    pinStorageKey(),
    JSON.stringify({
      salt: saltHex,
      hash,
      length: pin.length
    })
  );

  localStorage.setItem(lockStorageKey(), "true");
}

async function verifyPin(pin) {
  const saved = getSavedPin();

  if (!saved || pin.length !== saved.length) return false;

  const hash = await hashPin(pin, saved.salt);
  return hash === saved.hash;
}

// ======================================
// SECURITY UI AND LAYOUT
// ======================================

function setupSecurityUI() {
  if ($("ourMoneySecurityUI")) return;

  const style = document.createElement("style");

  style.textContent = `
    #ourMoneySecurityUI {
      font-family: inherit;
    }

    #ourMoneyMenuBtn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 46px;
      width: 46px;
      height: 46px;
      min-height: 46px;
      padding: 0;
      margin-left: 10px;
      border: 1px solid #f0dce1;
      border-radius: 15px;
      background: #fbe9ed;
      color: #bd7188;
      font-size: 23px;
      line-height: 1;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(190,113,136,.10);
      -webkit-tap-highlight-color: transparent;
    }

    #ourMoneyMenuBtn:active {
      transform: scale(.95);
    }

    #ourMoneyMenu {
      position: fixed;
      top: calc(env(safe-area-inset-top, 0px) + 76px);
      right: max(16px, env(safe-area-inset-right, 16px));
      z-index: 9998;
      width: min(310px, calc(100vw - 32px));
      padding: 20px;
      border-radius: 23px;
      background: #fffaf6;
      color: #493b3b;
      box-shadow: 0 12px 40px rgba(73,59,59,.16);
      border: 1px solid #f2e5e3;
      animation: omMenuAppear .18s ease-out;
    }

    @keyframes omMenuAppear {
      from {
        opacity: 0;
        transform: translateY(-7px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    #ourMoneyMenu button,
    #ourMoneySettings button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-height: 46px;
      border: none;
      border-radius: 13px;
      padding: 12px 15px;
      margin-top: 10px;
      background: #fbe9ed;
      color: #ad647c;
      font-family: inherit;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }

    #ourMoneyMenu button:active,
    #ourMoneySettings button:active {
      transform: scale(.98);
    }

    #ourMoneyMenu .logout-option {
      background: #f5eeee;
      color: #a65d65;
    }

    #ourMoneySettings,
    #ourMoneyPinLock {
      position: fixed;
      inset: 0;
      z-index: 10000;
      background: #fffaf6;
      color: #493b3b;
      overflow-y: auto;
      padding: max(24px, env(safe-area-inset-top, 24px)) 18px 35px;
      box-sizing: border-box;
      -webkit-overflow-scrolling: touch;
    }

    #ourMoneySettings {
      padding-left: max(18px, env(safe-area-inset-left, 18px));
      padding-right: max(18px, env(safe-area-inset-right, 18px));
    }

    #ourMoneySettings[hidden],
    #ourMoneyPinLock[hidden],
    #ourMoneyMenu[hidden] {
      display: none !important;
    }

    #ourMoneySettings > .om-title,
    #ourMoneySettings > .om-muted {
      max-width: 520px;
      margin-left: auto;
      margin-right: auto;
    }

    .om-card {
      width: 100%;
      max-width: 520px;
      box-sizing: border-box;
      background: white;
      border: 1px solid #f0e5e3;
      border-radius: 20px;
      padding: 19px;
      margin: 15px auto;
      box-shadow: 0 5px 20px rgba(112,76,81,.05);
    }

    .om-card h3 {
      margin: 0 0 13px;
      color: #493b3b;
      font-size: 16px;
      font-weight: 800;
    }

    .om-card label {
      display: block;
      font-size: 12px;
      font-weight: 700;
      margin: 13px 0 7px;
      color: #8c7474;
    }

    .om-card input,
    .om-card select,
    #omPinInput {
      display: block;
      box-sizing: border-box;
      width: 100%;
      height: 48px;
      min-height: 48px;
      border: 1px solid #eadcda;
      background: #fffaf8;
      padding: 12px 14px;
      border-radius: 13px;
      font-family: inherit;
      font-size: 14px;
      color: #493b3b;
      outline: none;
    }

    .om-card input:focus,
    .om-card select:focus {
      border-color: #e9a6b5;
      box-shadow: 0 0 0 3px rgba(233,166,181,.13);
    }

    .om-back {
      display: inline-flex !important;
      width: auto !important;
      min-height: 42px !important;
      padding: 10px 16px !important;
      margin: 0 0 20px !important;
    }

    .om-danger {
      background: #f6e8e8 !important;
      color: #a34f5d !important;
    }

    #ourMoneyPinLock {
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      text-align: center;
    }

    #ourMoneyPinLock .om-lock-inner {
      width: min(340px, 100%);
    }

    #omPinInput {
      text-align: center;
      letter-spacing: 12px;
      font-size: 26px;
      margin: 18px 0;
    }

    .om-muted {
      color: #927e7e;
      font-size: 13px;
      line-height: 1.5;
    }

    .om-title {
      color: #493b3b;
      font-size: 24px;
      font-weight: 800;
      margin-bottom: 6px;
    }

    #omProfileMessage,
    #omPasswordMessage,
    #omPinMessage {
      margin-top: 10px;
      line-height: 1.5;
    }

    #expenseDate {
      display: block !important;
      box-sizing: border-box !important;
      width: 100% !important;
      height: 48px !important;
      min-height: 48px !important;
      max-height: 48px !important;
      padding: 12px 14px !important;
      border: 1px solid #f1e7e4 !important;
      border-radius: 13px !important;
      background: #ffffff !important;
      color: #493b3d !important;
      font-family: 'DM Sans', sans-serif !important;
      font-size: 14px !important;
      line-height: normal !important;
      -webkit-appearance: none;
      appearance: none;
    }

    #expenseDate:focus {
      border-color: #e9a6b5 !important;
      box-shadow: 0 0 0 3px rgba(233,166,181,.15) !important;
      outline: none !important;
    }

    @media (max-width: 480px) {
      #ourMoneyMenu {
        right: 15px;
        width: min(310px, calc(100vw - 30px));
      }

      .om-card {
        padding: 17px;
      }
    }
  `;

  document.head.appendChild(style);

  const ui = document.createElement("div");
  ui.id = "ourMoneySecurityUI";

  ui.innerHTML = `
    <div id="ourMoneyMenu" hidden>
      <div style="font-size:11px;letter-spacing:1.2px;color:#987f7f;font-weight:700">
        SIGNED IN AS
      </div>

      <div id="omMenuName" style="font-weight:800;font-size:19px;margin:7px 0 3px"></div>
      <div id="omMenuEmail" class="om-muted"></div>

      <div style="height:1px;background:#f0e5e3;margin:17px 0 10px"></div>

      <button id="omOpenProfile">Profile Settings</button>
      <button id="omOpenAccount">Account Settings</button>
      <button id="omLockNow">Lock App Now</button>
      <button id="omLogout" class="logout-option">Log Out</button>
    </div>

    <div id="ourMoneySettings" hidden>
      <button class="om-back" id="omCloseSettings">← Back</button>

      <div class="om-title">Settings</div>
      <p class="om-muted">Manage your Our Money account.</p>

      <div class="om-card" id="omProfileCard">
        <h3>Profile Settings</h3>

        <label>Display Name</label>
        <input id="omNewName" type="text" placeholder="Your name">

        <button id="omSaveName">Save Name</button>
        <p id="omProfileMessage" class="om-muted"></p>
      </div>

      <div class="om-card" id="omAccountCard">
        <h3>Account Settings</h3>

        <label>Current Password</label>
        <input id="omCurrentPassword" type="password" autocomplete="current-password">

        <label>New Password</label>
        <input id="omNewPassword" type="password" autocomplete="new-password">

        <button id="omChangePassword">Change Password</button>
        <p id="omPasswordMessage" class="om-muted"></p>
      </div>

      <div class="om-card">
        <h3>App PIN</h3>
        <p class="om-muted">Choose a 4-digit or 6-digit PIN to unlock your app.</p>

        <label>PIN Length</label>
        <select id="omPinLength">
          <option value="4">4-digit PIN</option>
          <option value="6">6-digit PIN</option>
        </select>

        <button id="omSetPin">Set / Change PIN</button>

        <label>App Lock</label>
        <select id="omLockToggle">
          <option value="true">ON</option>
          <option value="false">OFF</option>
        </select>

        <p class="om-muted">
          When enabled, the app locks when you leave it or put it in the background.
        </p>

        <button id="omForgotPin" class="om-danger">Forgot PIN?</button>
        <p id="omPinMessage" class="om-muted"></p>
      </div>
    </div>

    <div id="ourMoneyPinLock" hidden>
      <div class="om-lock-inner">
        <div style="font-size:48px;margin-bottom:15px">♡</div>
        <div class="om-title">Our Money</div>
        <p class="om-muted">Enter your PIN to unlock your shared wallet.</p>

        <input
          id="omPinInput"
          type="password"
          inputmode="numeric"
          autocomplete="off"
          placeholder="••••"
        >

        <p id="omLockMessage" class="om-muted"></p>
        <button id="omForgotLock" class="om-danger">Forgot PIN?</button>
      </div>
    </div>
  `;

  document.body.appendChild(ui);

  const oldLogout = $("logoutBtn");

  if (oldLogout) {
    oldLogout.hidden = true;

    const menuButton = document.createElement("button");
    menuButton.id = "ourMoneyMenuBtn";
    menuButton.type = "button";
    menuButton.textContent = "☰";
    menuButton.title = "Open settings";
    menuButton.setAttribute("aria-label", "Open settings");

    oldLogout.insertAdjacentElement("afterend", menuButton);

    menuButton.onclick = () => {
      $("ourMoneyMenu").hidden = !$("ourMoneyMenu").hidden;
      updateMenuInfo();
    };
  }

  $("omCloseSettings").onclick = () => {
    $("ourMoneySettings").hidden = true;
    $("ourMoneyMenu").hidden = false;
  };

  $("omOpenProfile").onclick = () => {
    $("ourMoneyMenu").hidden = true;
    $("ourMoneySettings").hidden = false;
    $("omProfileCard").scrollIntoView({ behavior: "smooth" });
    loadProfileSettings();
  };

  $("omOpenAccount").onclick = () => {
    $("ourMoneyMenu").hidden = true;
    $("ourMoneySettings").hidden = false;
    $("omAccountCard").scrollIntoView({ behavior: "smooth" });
    loadProfileSettings();
  };

  $("omLogout").onclick = () => {
    $("ourMoneyMenu").hidden = true;
    $("logoutBtn").click();
  };

  $("omLockNow").onclick = () => {
    $("ourMoneyMenu").hidden = true;

    if (!getSavedPin()) {
      alert("Please set your PIN first in Account Settings.");
      return;
    }

    lockApp();
  };

  $("omSaveName").onclick = saveProfileName;
  $("omChangePassword").onclick = changeAccountPassword;
  $("omSetPin").onclick = setOrChangePin;
  $("omLockToggle").onchange = changeLockSetting;

  $("omForgotPin").onclick = recoverForgottenPin;
  $("omForgotLock").onclick = recoverForgottenPin;

  $("omPinInput").addEventListener("input", () => {
    const saved = getSavedPin();

    if (!saved || pinChecking) return;

    const input = $("omPinInput").value;

    if (input.length === saved.length) {
      unlockApp();
    }
  });

  $("omPinLength").onchange = () => {
    $("omPinInput").maxLength = Number($("omPinLength").value);
  };

  document.addEventListener("click", event => {
    const menu = $("ourMoneyMenu");
    const menuButton = $("ourMoneyMenuBtn");

    if (!menu || menu.hidden) return;

    if (
      !menu.contains(event.target) &&
      !menuButton?.contains(event.target)
    ) {
      menu.hidden = true;
    }
  });
}

function updateMenuInfo() {
  if (!currentUser) return;

  $("omMenuEmail").textContent = currentUser.email || "";

  const name = members[currentUser.uid]?.name || currentUser.email;
  $("omMenuName").textContent = name;
}

function loadProfileSettings() {
  if (!currentUser) return;

  $("omNewName").value =
    members[currentUser.uid]?.name || "";

  const saved = getSavedPin();

  $("omPinLength").value = saved?.length || "4";
  $("omLockToggle").value = String(isAppLockEnabled());
}

// ======================================
// PROFILE SETTINGS
// ======================================

async function saveProfileName() {
  const name = $("omNewName").value.trim();

  if (!name) {
    msg("omProfileMessage", "Please enter a display name.");
    return;
  }

  try {
    const batch = writeBatch(db);

    batch.set(
      doc(db, "profiles", currentUser.uid),
      { name },
      { merge: true }
    );

    batch.set(
      doc(db, "households", householdId, "members", currentUser.uid),
      { name },
      { merge: true }
    );

    await batch.commit();

    if (members[currentUser.uid]) {
      members[currentUser.uid].name = name;
    }

    updateMenuInfo();

    msg("omProfileMessage", "Your display name has been updated.");
    render();
  } catch (error) {
    msg("omProfileMessage", friendlyError(error));
  }
}

// ======================================
// CHANGE PASSWORD
// ======================================

async function changeAccountPassword() {
  const currentPassword = $("omCurrentPassword").value;
  const newPassword = $("omNewPassword").value;

  if (!currentPassword || !newPassword) {
    msg("omPasswordMessage", "Please complete both password fields.");
    return;
  }

  if (newPassword.length < 6) {
    msg("omPasswordMessage", "New password must be at least 6 characters.");
    return;
  }

  try {
    const credential = EmailAuthProvider.credential(
      currentUser.email,
      currentPassword
    );

    await reauthenticateWithCredential(currentUser, credential);
    await updatePassword(currentUser, newPassword);

    $("omCurrentPassword").value = "";
    $("omNewPassword").value = "";

    msg("omPasswordMessage", "Password changed successfully.");
  } catch (error) {
    msg("omPasswordMessage", friendlyError(error));
  }
}

// ======================================
// SET / CHANGE PIN
// ======================================

async function setOrChangePin() {
  const length = Number($("omPinLength").value);

  const firstPin = prompt(`Create your ${length}-digit PIN:`);

  if (firstPin === null) return;

  if (!new RegExp(`^\\d{${length}}$`).test(firstPin)) {
    msg("omPinMessage", `Your PIN must contain exactly ${length} digits.`);
    return;
  }

  const confirmPin = prompt("Confirm your PIN:");

  if (confirmPin === null) return;

  if (firstPin !== confirmPin) {
    msg("omPinMessage", "PINs do not match. Please try again.");
    return;
  }

  try {
    await savePin(firstPin);

    $("omLockToggle").value = "true";
    $("omPinMessage").textContent =
      `${length}-digit PIN saved successfully.`;

    alert("Your PIN has been saved!");
  } catch (error) {
    msg("omPinMessage", "Unable to save PIN: " + error.message);
  }
}

function changeLockSetting() {
  if (!currentUser) return;

  const enabled = $("omLockToggle").value === "true";

  if (enabled && !getSavedPin()) {
    $("omLockToggle").value = "false";
    alert("Please set a PIN first.");
    return;
  }

  localStorage.setItem(lockStorageKey(), String(enabled));

  if (!enabled) {
    $("omPinMessage").textContent = "App Lock is OFF.";
  } else {
    $("omPinMessage").textContent = "App Lock is ON.";
  }
}

// ======================================
// APP LOCK
// ======================================

function lockApp() {
  if (!currentUser || !getSavedPin() || !isAppLockEnabled()) return;

  $("ourMoneyPinLock").hidden = false;
  $("omPinInput").value = "";
  $("omPinInput").maxLength = getSavedPin().length;
  $("omLockMessage").textContent = "";

  pinChecking = false;

  setTimeout(() => {
    if (!$("ourMoneyPinLock").hidden) {
      $("omPinInput").focus();
    }
  }, 100);
}

async function unlockApp() {
  if (pinChecking) return;

  const input = $("omPinInput").value;
  const saved = getSavedPin();

  if (!saved) {
    $("ourMoneyPinLock").hidden = true;
    return;
  }

  if (Date.now() < pinCooldownUntil) {
    const seconds = Math.ceil(
      (pinCooldownUntil - Date.now()) / 1000
    );

    msg("omLockMessage", `Please wait ${seconds} seconds before trying again.`);
    return;
  }

  if (!new RegExp(`^\\d{${saved.length}}$`).test(input)) {
    return;
  }

  pinChecking = true;

  try {
    const valid = await verifyPin(input);

    if (!valid) {
      pinAttempts++;

      $("omPinInput").value = "";

      if (pinAttempts >= 5) {
        pinCooldownUntil = Date.now() + 30000;
        pinAttempts = 0;

        msg("omLockMessage", "Wrong PIN. Please wait 30 seconds.");
      } else {
        msg("omLockMessage", "Wrong PIN");
      }

      return;
    }

    pinAttempts = 0;

    $("ourMoneyPinLock").hidden = true;
    $("omPinInput").value = "";
    $("omLockMessage").textContent = "";

  } catch (error) {
    msg("omLockMessage", "Unable to verify PIN. Please try again.");

  } finally {
    pinChecking = false;
  }
}

async function recoverForgottenPin() {
  if (!currentUser?.email) return;

  const confirmed = confirm(
    "Forgot your PIN?\n\n" +
    "We will send a password reset email to your registered email address. " +
    "You will need to log in again."
  );

  if (!confirmed) return;

  try {
    await sendPasswordResetEmail(auth, currentUser.email);

    localStorage.removeItem(pinStorageKey());
    localStorage.removeItem(lockStorageKey());

    alert(
      "Password reset email sent!\n\n" +
      "Please check your inbox and spam folder. You will now be logged out."
    );

    await signOut(auth);
  } catch (error) {
    alert(friendlyError(error));
  }
}

// LOCK WHEN APP GOES TO BACKGROUND

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    lockApp();
  }
});

window.addEventListener("pagehide", () => {
  lockApp();
});

// ======================================
// FORGOT PASSWORD
// ======================================

$("forgotPasswordBtn").onclick = async () => {
  const email = $("email").value.trim();

  if (!email) {
    msg("authMessage", "Please enter your email first.");
    $("email").focus();
    return;
  }

  try {
    msg("authMessage", "Sending password reset email...");
    await sendPasswordResetEmail(auth, email);
    msg("authMessage", "Password reset email sent! Check your inbox and spam folder.");
  } catch (error) {
    msg("authMessage", friendlyError(error));
  }
};

$("expenseDate").value = new Date().toISOString().slice(0, 10);

// ======================================
// AUTHENTICATION
// ======================================

onAuthStateChanged(auth, async user => {
  cleanup();

  currentUser = user;
  householdId = null;
  members = {};
  salaries = {};
  periods = [];
  expenses = [];
  selectedPeriod = "";

  show("setupPanel", !user);
  show("logoutBtn", false);
  show("walletSetup", false);
  show("dashboard", false);

  $("ourMoneyPinLock").hidden = true;
  $("ourMoneyMenu").hidden = true;
  $("ourMoneySettings").hidden = true;

  if (!user) return;

  if (getSavedPin() && isAppLockEnabled()) {
    lockApp();
  }

  try {
    const profile = await getDoc(doc(db, "profiles", user.uid));

    if (profile.exists() && profile.data().householdId) {
      householdId = profile.data().householdId;
      startDashboard();
    } else {
      show("walletSetup", true);
    }

    updateMenuInfo();
  } catch (error) {
    show("walletSetup", true);
    msg("walletMessage", friendlyError(error));
  }
});

// ======================================
// CREATE ACCOUNT
// ======================================

$("signupBtn").onclick = async () => {
  const email = $("email").value.trim();
  const password = $("password").value;

  if (!email || !password) {
    msg("authMessage", "Please enter your email and password.");
    return;
  }

  if (password.length < 6) {
    msg("authMessage", "Your password must be at least 6 characters.");
    return;
  }

  try {
    msg("authMessage", "Creating your account...");
    await createUserWithEmailAndPassword(auth, email, password);
    msg("authMessage", "Account created successfully!");
  } catch (error) {
    msg("authMessage", friendlyError(error));
  }
};

// ======================================
// LOGIN
// ======================================

$("loginBtn").onclick = async () => {
  const email = $("email").value.trim();
  const password = $("password").value;

  if (!email || !password) {
    msg("authMessage", "Please enter your email and password.");
    return;
  }

  try {
    msg("authMessage", "Logging in...");
    await signInWithEmailAndPassword(auth, email, password);
    msg("authMessage", "");
  } catch (error) {
    msg("authMessage", friendlyError(error));
  }
};

// ======================================
// LOGOUT
// ======================================

$("logoutBtn").onclick = async () => {
  try {
    cleanup();
    await signOut(auth);
  } catch (error) {
    alert(friendlyError(error));
  }
};

// ======================================
// CREATE SHARED WALLET
// ======================================

$("createWalletBtn").onclick = async () => {
  const name = $("displayName").value.trim();

  if (!name) {
    msg("walletMessage", "Enter your name first.");
    return;
  }

  try {
    const code = randomCode();
    const householdRef = doc(collection(db, "households"));
    const batch = writeBatch(db);

    batch.set(householdRef, {
      ownerUid: currentUser.uid,
      partnerUid: null,
      inviteCode: code,
      createdAt: serverTimestamp()
    });

    batch.set(
      doc(db, "households", householdRef.id, "members", currentUser.uid),
      {
        name,
        email: currentUser.email,
        joinedAt: serverTimestamp()
      }
    );

    batch.set(doc(db, "invites", code), {
      householdId: householdRef.id,
      createdAt: serverTimestamp()
    });

    batch.set(doc(db, "profiles", currentUser.uid), {
      name,
      householdId: householdRef.id
    });

    await batch.commit();

    householdId = householdRef.id;

    alert("Your invite code is:\n\n" + code + "\n\nSend this privately to your partner.");

    startDashboard();
    updateMenuInfo();
  } catch (error) {
    msg("walletMessage", friendlyError(error));
  }
};

// ======================================
// JOIN WALLET
// ======================================

$("joinWalletBtn").onclick = async () => {
  const name = $("displayName").value.trim();
  const code = $("inviteCode").value.trim().toUpperCase();

  if (!name || !code) {
    msg("walletMessage", "Enter your name and invite code.");
    return;
  }

  try {
    const inviteRef = doc(db, "invites", code);
    const profileRef = doc(db, "profiles", currentUser.uid);

    await runTransaction(db, async transaction => {
      const inviteSnap = await transaction.get(inviteRef);

      if (!inviteSnap.exists()) {
        throw new Error("Invalid invite code.");
      }

      const hid = inviteSnap.data().householdId;
      const householdRef = doc(db, "households", hid);
      const householdSnap = await transaction.get(householdRef);

      if (!householdSnap.exists()) {
        throw new Error("Wallet not found.");
      }

      const household = householdSnap.data();

      if (household.ownerUid === currentUser.uid) {
        throw new Error("You already own this wallet.");
      }

      if (household.partnerUid) {
        throw new Error("This wallet already has two members.");
      }

      transaction.update(householdRef, {
        partnerUid: currentUser.uid
      });

      transaction.set(
        doc(db, "households", hid, "members", currentUser.uid),
        {
          name,
          email: currentUser.email,
          joinedAt: serverTimestamp()
        }
      );

      transaction.set(profileRef, {
        name,
        householdId: hid
      });
    });

    const profile = await getDoc(profileRef);
    householdId = profile.data().householdId;

    startDashboard();
    updateMenuInfo();
  } catch (error) {
    msg("walletMessage", friendlyError(error));
  }
};

// ======================================
// CUTOFF ACTION BUTTONS
// ======================================

function setupPeriodButtons() {
  const editButton = $("editPeriodBtn");
  const deleteButton = $("deletePeriodBtn");

  if (editButton) {
    editButton.onclick = editPeriod;
  }

  if (deleteButton) {
    deleteButton.onclick = removePeriod;
  }
}

// ======================================
// DASHBOARD
// ======================================

function startDashboard() {
  show("walletSetup", false);
  show("dashboard", true);

  setupPeriodButtons();

  unsubMembers?.();

  unsubMembers = onSnapshot(
    collection(db, "households", householdId, "members"),
    snapshot => {
      members = {};

      snapshot.forEach(item => {
        members[item.id] = item.data();
      });

      const list = Object.entries(members);

      $("personOneName").textContent = list[0]?.[1].name || "Person 1";
      $("personTwoName").textContent = list[1]?.[1].name || "Person 2";

      $("spenderSelect").innerHTML = list.map(([uid, member]) =>
        `<option value="${escapeHtml(uid)}">${escapeHtml(member.name)}</option>`
      ).join("");

      updateMenuInfo();
      render();
    },
    error => alert(friendlyError(error))
  );

  unsubPeriods?.();

  unsubPeriods = onSnapshot(
    query(
      collection(db, "households", householdId, "periods"),
      orderBy("createdAt", "desc")
    ),
    snapshot => {
      periods = snapshot.docs.map(item => ({
        id: item.id,
        ...item.data()
      }));

      $("periodSelect").innerHTML = periods.length
        ? periods.map(p =>
            `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`
          ).join("")
        : `<option value="">No cutoffs yet</option>`;

      if (!periods.length) {
        selectedPeriod = "";
        unsubSalaries?.();
        unsubExpenses?.();
        salaries = {};
        expenses = [];
        renderEmptyPeriod();
        return;
      }

      if (!periods.some(p => p.id === selectedPeriod)) {
        selectedPeriod = periods[0].id;
      }

      $("periodSelect").value = selectedPeriod;

      watchSalaries();
      watchExpenses();
      render();
    },
    error => alert(friendlyError(error))
  );
}

// ======================================
// CREATE CUTOFF
// ======================================

async function createPeriod() {
  const label = prompt("Cutoff label (example: January 1–15, 2027):");

  if (!label?.trim()) return;

  try {
    const ref = await addDoc(
      collection(db, "households", householdId, "periods"),
      {
        label: label.trim(),
        createdAt: serverTimestamp()
      }
    );

    selectedPeriod = ref.id;
  } catch (error) {
    msg("salaryMessage", friendlyError(error));
  }
}

$("newPeriodBtn").onclick = createPeriod;

// ======================================
// EDIT CUTOFF
// ======================================

async function editPeriod() {
  const period = periods.find(p => p.id === selectedPeriod);

  if (!period) {
    alert("Please select a cutoff first.");
    return;
  }

  const newLabel = prompt("Edit cutoff name:", period.label || "");

  if (newLabel === null) return;

  if (!newLabel.trim()) {
    alert("Cutoff name cannot be empty.");
    return;
  }

  try {
    await updateDoc(
      doc(db, "households", householdId, "periods", selectedPeriod),
      {
        label: newLabel.trim(),
        updatedAt: serverTimestamp()
      }
    );

    msg("salaryMessage", "Cutoff name updated successfully.");
  } catch (error) {
    alert("Unable to edit cutoff: " + friendlyError(error));
  }
}

// ======================================
// DELETE DOCUMENTS IN BATCHES
// ======================================

async function deleteDocumentsInBatches(snapshot) {
  const docs = snapshot.docs;

  for (let i = 0; i < docs.length; i += 450) {
    const batch = writeBatch(db);

    docs.slice(i, i + 450).forEach(item => {
      batch.delete(item.ref);
    });

    await batch.commit();
  }
}

// ======================================
// DELETE CUTOFF
// ======================================

async function removePeriod() {
  const period = periods.find(p => p.id === selectedPeriod);

  if (!period) {
    alert("Please select a cutoff first.");
    return;
  }

  const confirmed = confirm(
    `DELETE CUTOFF?\n\n${period.label}\n\n` +
    `This will permanently delete:\n` +
    `• All salaries recorded in this cutoff\n` +
    `• All expenses recorded in this cutoff\n\n` +
    `Other cutoffs will NOT be affected.\n\nAre you sure?`
  );

  if (!confirmed) return;

  const periodId = selectedPeriod;

  try {
    msg("salaryMessage", "Deleting cutoff and its records...");

    unsubSalaries?.();
    unsubExpenses?.();

    const periodRef = doc(
      db, "households", householdId, "periods", periodId
    );

    const salariesRef = collection(
      db, "households", householdId, "periods", periodId, "salaries"
    );

    const expensesRef = collection(
      db, "households", householdId, "periods", periodId, "expenses"
    );

    const [salarySnapshot, expenseSnapshot] = await Promise.all([
      getDocs(salariesRef),
      getDocs(expensesRef)
    ]);

    await deleteDocumentsInBatches(salarySnapshot);
    await deleteDocumentsInBatches(expenseSnapshot);
    await deleteDoc(periodRef);

    salaries = {};
    expenses = [];
    selectedPeriod = "";

    msg("salaryMessage", "Cutoff and its records have been deleted.");
  } catch (error) {
    alert(
      "Unable to delete cutoff.\n\n" +
      friendlyError(error) +
      "\n\nPlease check your Firestore security rules."
    );

    watchSalaries();
    watchExpenses();
  }
}

// ======================================
// SELECT CUTOFF
// ======================================

$("periodSelect").onchange = event => {
  selectedPeriod = event.target.value;
  watchSalaries();
  watchExpenses();
  render();
};

// ======================================
// WATCH SALARIES
// ======================================

function watchSalaries() {
  unsubSalaries?.();
  salaries = {};

  if (!selectedPeriod) {
    renderEmptyPeriod();
    return;
  }

  unsubSalaries = onSnapshot(
    collection(
      db,
      "households",
      householdId,
      "periods",
      selectedPeriod,
      "salaries"
    ),
    snapshot => {
      salaries = {};

      snapshot.forEach(item => {
        salaries[item.id] = Number(item.data().amount) || 0;
      });

      render();
    },
    error => {
      msg("salaryMessage", friendlyError(error));
    }
  );
}

// ======================================
// EDIT SALARY
// ======================================

async function editSalary(uid) {
  if (!members[uid]) return;

  const memberName = members[uid].name || "Member";
  const currentAmount = salaries[uid] ?? "";

  const entered = prompt(
    `Enter ${memberName}'s salary for this cutoff:`,
    currentAmount
  );

  if (entered === null) return;

  const amount = Number(entered);

  if (!Number.isFinite(amount) || amount <= 0) {
    alert("Please enter a valid salary amount greater than zero.");
    return;
  }

  try {
    await setDoc(
      doc(
        db, "households", householdId, "periods",
        selectedPeriod, "salaries", uid
      ),
      {
        amount,
        updatedAt: serverTimestamp()
      }
    );

    msg("salaryMessage", `${memberName}'s salary has been updated.`);
  } catch (error) {
    msg("salaryMessage", friendlyError(error));
  }
}

// ======================================
// DELETE SALARY
// ======================================

async function removeSalary(uid) {
  if (!members[uid] || salaries[uid] === undefined) return;

  const memberName = members[uid].name || "Member";

  if (!confirm(`Are you sure you want to delete ${memberName}'s salary for this cutoff?`)) {
    return;
  }

  try {
    await deleteDoc(
      doc(
        db, "households", householdId, "periods",
        selectedPeriod, "salaries", uid
      )
    );

    msg("salaryMessage", `${memberName}'s salary has been deleted.`);
  } catch (error) {
    msg("salaryMessage", friendlyError(error));
  }
}

// ======================================
// SALARY BUTTON EVENTS
// ======================================

$("salaryManagementList").addEventListener("click", event => {
  const editButton = event.target.closest("[data-edit-salary]");
  const deleteButton = event.target.closest("[data-delete-salary]");

  if (editButton) editSalary(editButton.dataset.editSalary);
  if (deleteButton) removeSalary(deleteButton.dataset.deleteSalary);
});

// ======================================
// WATCH EXPENSES
// ======================================

function watchExpenses() {
  unsubExpenses?.();
  expenses = [];

  if (!selectedPeriod) {
    renderEmptyPeriod();
    return;
  }

  unsubExpenses = onSnapshot(
    query(
      collection(
        db, "households", householdId, "periods",
        selectedPeriod, "expenses"
      ),
      orderBy("date", "desc")
    ),
    snapshot => {
      expenses = snapshot.docs.map(item => ({
        id: item.id,
        ...item.data()
      }));

      render();
    },
    error => alert(friendlyError(error))
  );
}

// ======================================
// ADD EXPENSE
// ======================================

$("addExpenseBtn").onclick = async () => {
  const description = $("expenseDescription").value.trim();
  const amount = Number($("expenseAmount").value);
  const spenderUid = $("spenderSelect").value;
  const date = $("expenseDate").value;

  if (!selectedPeriod) {
    msg("expenseMessage", "Please create or select a cutoff first.");
    return;
  }

  if (!description || !date || !Number.isFinite(amount) || amount <= 0) {
    msg("expenseMessage", "Enter a description, amount, and date.");
    return;
  }

  if (!members[spenderUid]) {
    msg("expenseMessage", "Select a valid member.");
    return;
  }

  try {
    await addDoc(
      collection(
        db, "households", householdId, "periods",
        selectedPeriod, "expenses"
      ),
      {
        description,
        amount,
        spenderUid,
        spenderName: members[spenderUid].name,
        date,
        createdBy: currentUser.uid,
        createdAt: serverTimestamp()
      }
    );

    $("expenseDescription").value = "";
    $("expenseAmount").value = "";

    msg("expenseMessage", "Expense added and synced.");
  } catch (error) {
    msg("expenseMessage", friendlyError(error));
  }
};

// ======================================
// EMPTY CUTOFF DISPLAY
// ======================================

function renderEmptyPeriod() {
  $("combinedIncome").textContent = money(0);
  $("totalExpenses").textContent = money(0);
  $("combinedBalance").textContent = money(0);

  $("personOneIncome").textContent = money(0);
  $("personTwoIncome").textContent = money(0);
  $("personOneBalance").textContent = money(0);
  $("personTwoBalance").textContent = money(0);

  $("salaryManagementList").innerHTML =
    '<p>No cutoff selected. Create a new cutoff to start recording money.</p>';

  $("expenseCount").textContent = "No expenses yet.";
  $("expenseList").innerHTML = '<p>No expenses yet.</p>';

  msg("salaryMessage", "");
  msg("expenseMessage", "");
}

// ======================================
// DISPLAY TOTALS
// ======================================

function render() {
  if (!selectedPeriod) {
    renderEmptyPeriod();
    return;
  }

  const list = Object.entries(members);
  const spent = {};
  let totalExpenses = 0;

  expenses.forEach(expense => {
    const amount = Number(expense.amount) || 0;
    totalExpenses += amount;

    spent[expense.spenderUid] =
      (spent[expense.spenderUid] || 0) + amount;
  });

  const combinedIncome = list.reduce(
    (sum, [uid]) => sum + (salaries[uid] || 0),
    0
  );

  $("combinedIncome").textContent = money(combinedIncome);
  $("totalExpenses").textContent = money(totalExpenses);
  $("combinedBalance").textContent = money(combinedIncome - totalExpenses);

  list.slice(0, 2).forEach(([uid, member], index) => {
    const income = salaries[uid] || 0;
    const balance = income - (spent[uid] || 0);
    const person = index === 0 ? "One" : "Two";

    $(`person${person}Name`).textContent = member.name;
    $(`person${person}Income`).textContent = money(income);
    $(`person${person}Balance`).textContent = money(balance);
  });

  $("salaryManagementList").innerHTML = list.length
    ? list.map(([uid, member]) => {
        const hasSalary = salaries[uid] !== undefined;

        return `
          <div class="salary-management-card">
            <div class="salary-management-top">
              <div>
                <div class="salary-management-name">${escapeHtml(member.name)}</div>
                <div class="salary-management-amount">
                  ${hasSalary ? money(salaries[uid]) : "No salary recorded"}
                </div>
              </div>
            </div>

            <div class="salary-actions">
              <button
                type="button"
                class="salary-edit-btn"
                data-edit-salary="${escapeHtml(uid)}"
              >
                ${hasSalary ? "Edit Salary" : "Add Salary"}
              </button>

              ${hasSalary ? `
                <button
                  type="button"
                  class="salary-delete-btn"
                  data-delete-salary="${escapeHtml(uid)}"
                >
                  Delete
                </button>
              ` : ""}
            </div>
          </div>
        `;
      }).join("")
    : '<p>No members found.</p>';

  $("expenseCount").textContent = expenses.length + " item(s)";

  $("expenseList").innerHTML = expenses.length
    ? expenses.map(expense => `
      <div class="expense-row">
        <div>
          <div class="expense-title">${escapeHtml(expense.description)}</div>
          <div class="expense-meta">
            ${escapeHtml(expense.date)} · Paid by
            ${escapeHtml(expense.spenderName || "Member")}
          </div>
          <button class="delete-btn" data-delete="${escapeHtml(expense.id)}">
            Delete
          </button>
        </div>
        <div class="expense-amount">−${money(expense.amount)}</div>
      </div>
    `).join("")
    : '<p class="muted">No expenses yet.</p>';

  document.querySelectorAll("[data-delete]").forEach(button => {
    button.onclick = async () => {
      if (!confirm("Delete this expense?")) return;

      try {
        await deleteDoc(
          doc(
            db, "households", householdId, "periods",
            selectedPeriod, "expenses", button.dataset.delete
          )
        );
      } catch (error) {
        alert(friendlyError(error));
      }
    };
  });
}

// ======================================
// INITIALIZE SECURITY UI
// ======================================

setupSecurityUI();

// ======================================
// SERVICE WORKER
// ======================================

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";

import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  onAuthStateChanged,
  signOut,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

import {
  getFirestore,
  doc,
  getDoc,
  setDoc,
  addDoc,
  collection,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
  writeBatch,
  runTransaction,
  deleteDoc,
  getDocs,
  updateDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAn_TZx7LhHGawQx5FhrkPFAjTnvjJzzvM",
  authDomain: "our-money-1bb17.firebaseapp.com",
  projectId: "our-money-1bb17",
  storageBucket: "our-money-1bb17.firebasestorage.app",
  messagingSenderId: "817596350439",
  appId: "1:817596350439:web:94fdba90d79775f46bc742"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = id => document.getElementById(id);

let currentUser = null;
let householdId = null;
let members = {};
let salaries = {};
let periods = [];
let expenses = [];
let selectedPeriod = "";

let unsubMembers;
let unsubPeriods;
let unsubSalaries;
let unsubExpenses;

let pinAttempts = 0;
let pinCooldownUntil = 0;
let pinChecking = false;

const money = n => new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP"
}).format(Number(n) || 0);

const show = (id, visible = true) => {
  const element = $(id);
  if (!element) return;
  element.hidden = !visible;
  element.classList.toggle("hidden", !visible);
};

const msg = (id, value) => {
  if ($(id)) $(id).textContent = value;
};

function friendlyError(error) {
  const errors = {
    "auth/invalid-email": "Please enter a valid email address.",
    "auth/email-already-in-use": "This email is already registered.",
    "auth/weak-password": "Your password must be at least 6 characters.",
    "auth/invalid-credential": "Incorrect email or password.",
    "auth/user-not-found": "No account found with this email.",
    "auth/wrong-password": "Incorrect password.",
    "auth/missing-password": "Please enter your password.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/network-request-failed": "Please check your internet connection.",
    "auth/requires-recent-login": "Please log in again before changing your password."
  };

  return errors[error.code] || error.message;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

function randomCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, b =>
    b.toString(16).padStart(2, "0")
  ).join("").toUpperCase();
}

function cleanup() {
  unsubMembers?.();
  unsubPeriods?.();
  unsubSalaries?.();
  unsubExpenses?.();
}

// ======================================
// PIN SECURITY HELPERS
// ======================================

function pinStorageKey() {
  return currentUser ? `ourmoney_pin_${currentUser.uid}` : "";
}

function lockStorageKey() {
  return currentUser ? `ourmoney_lock_${currentUser.uid}` : "";
}

function getSavedPin() {
  if (!pinStorageKey()) return null;

  try {
    return JSON.parse(localStorage.getItem(pinStorageKey()));
  } catch {
    return null;
  }
}

function isAppLockEnabled() {
  if (!lockStorageKey()) return false;
  return localStorage.getItem(lockStorageKey()) !== "false";
}

function bytesToHex(bytes) {
  return Array.from(bytes)
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPin(pin, saltHex) {
  const encoder = new TextEncoder();

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    encoder.encode(pin),
    "PBKDF2",
    false,
    ["deriveBits"]
  );

  const salt = new Uint8Array(
    saltHex.match(/.{1,2}/g).map(byte => parseInt(byte, 16))
  );

  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt,
      iterations: 200000,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );

  return bytesToHex(new Uint8Array(bits));
}

async function savePin(pin) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = bytesToHex(salt);
  const hash = await hashPin(pin, saltHex);

  localStorage.setItem(
    pinStorageKey(),
    JSON.stringify({
      salt: saltHex,
      hash,
      length: pin.length
    })
  );

  localStorage.setItem(lockStorageKey(), "true");
}

async function verifyPin(pin) {
  const saved = getSavedPin();

  if (!saved || pin.length !== saved.length) return false;

  const hash = await hashPin(pin, saved.salt);
  return hash === saved.hash;
}

// ======================================
// SECURITY UI AND LAYOUT
// ======================================

function setupSecurityUI() {
  if ($("ourMoneySecurityUI")) return;

  const style = document.createElement("style");

  style.textContent = `
    #ourMoneySecurityUI {
      font-family: inherit;
    }

    /* HAMBURGER BUTTON */
    #ourMoneyMenuBtn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex: 0 0 46px;
      width: 46px;
      height: 46px;
      min-height: 46px;
      padding: 0;
      margin-left: 10px;
      border: 1px solid #f0dce1;
      border-radius: 15px;
      background: #fbe9ed;
      color: #bd7188;
      font-size: 23px;
      line-height: 1;
      font-weight: 600;
      cursor: pointer;
      box-shadow: 0 4px 12px rgba(190,113,136,.10);
      -webkit-tap-highlight-color: transparent;
    }

    #ourMoneyMenuBtn:active {
      transform: scale(.95);
    }

    /* HAMBURGER MENU */
    #ourMoneyMenu {
      position: fixed;
      top: calc(env(safe-area-inset-top, 0px) + 76px);
      right: max(16px, env(safe-area-inset-right, 16px));
      z-index: 9998;
      width: min(310px, calc(100vw - 32px));
      padding: 20px;
      border-radius: 23px;
      background: #fffaf6;
      color: #493b3b;
      box-shadow: 0 12px 40px rgba(73,59,59,.16);
      border: 1px solid #f2e5e3;
      animation: omMenuAppear .18s ease-out;
    }

    @keyframes omMenuAppear {
      from {
        opacity: 0;
        transform: translateY(-7px);
      }
      to {
        opacity: 1;
        transform: translateY(0);
      }
    }

    #ourMoneyMenu button,
    #ourMoneySettings button {
      display: flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      min-height: 46px;
      border: none;
      border-radius: 13px;
      padding: 12px 15px;
      margin-top: 10px;
      background: #fbe9ed;
      color: #ad647c;
      font-family: inherit;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
    }

    #ourMoneyMenu button:active,
    #ourMoneySettings button:active {
      transform: scale(.98);
    }

    #ourMoneyMenu .logout-option {
      background: #f5eeee;
      color: #a65d65;
    }

    /* SETTINGS SCREEN */
    #ourMoneySettings,
    #ourMoneyPinLock {
      position: fixed;
      inset: 0;
      z-index: 10000;
      background: #fffaf6;
      color: #493b3b;
      overflow-y: auto;
      padding: max(24px, env(safe-area-inset-top, 24px)) 18px 35px;
      box-sizing: border-box;
      -webkit-overflow-scrolling: touch;
    }

    #ourMoneySettings {
      padding-left: max(18px, env(safe-area-inset-left, 18px));
      padding-right: max(18px, env(safe-area-inset-right, 18px));
    }

    #ourMoneySettings[hidden],
    #ourMoneyPinLock[hidden],
    #ourMoneyMenu[hidden] {
      display: none !important;
    }

    #ourMoneySettings > .om-title,
    #ourMoneySettings > .om-muted {
      max-width: 520px;
      margin-left: auto;
      margin-right: auto;
    }

    .om-card {
      width: 100%;
      max-width: 520px;
      box-sizing: border-box;
      background: white;
      border: 1px solid #f0e5e3;
      border-radius: 20px;
      padding: 19px;
      margin: 15px auto;
      box-shadow: 0 5px 20px rgba(112,76,81,.05);
    }

    .om-card h3 {
      margin: 0 0 13px;
      color: #493b3b;
      font-size: 16px;
      font-weight: 800;
    }

    .om-card label {
      display: block;
      font-size: 12px;
      font-weight: 700;
      margin: 13px 0 7px;
      color: #8c7474;
    }

    .om-card input,
    .om-card select,
    #omPinInput {
      display: block;
      box-sizing: border-box;
      width: 100%;
      height: 48px;
      min-height: 48px;
      border: 1px solid #eadcda;
      background: #fffaf8;
      padding: 12px 14px;
      border-radius: 13px;
      font-family: inherit;
      font-size: 14px;
      color: #493b3b;
      outline: none;
    }

    .om-card input:focus,
    .om-card select:focus {
      border-color: #e9a6b5;
      box-shadow: 0 0 0 3px rgba(233,166,181,.13);
    }

    .om-back {
      display: inline-flex !important;
      width: auto !important;
      min-height: 42px !important;
      padding: 10px 16px !important;
      margin: 0 0 20px !important;
    }

    .om-danger {
      background: #f6e8e8 !important;
      color: #a34f5d !important;
    }

    #ourMoneyPinLock {
      display: flex;
      flex-direction: column;
      justify-content: center;
      align-items: center;
      text-align: center;
    }

    #ourMoneyPinLock .om-lock-inner {
      width: min(340px, 100%);
    }

    #omPinInput {
      text-align: center;
      letter-spacing: 12px;
      font-size: 26px;
      margin: 18px 0;
    }

    .om-muted {
      color: #927e7e;
      font-size: 13px;
      line-height: 1.5;
    }

    .om-title {
      color: #493b3b;
      font-size: 24px;
      font-weight: 800;
      margin-bottom: 6px;
    }

    #omProfileMessage,
    #omPasswordMessage,
    #omPinMessage {
      margin-top: 10px;
      line-height: 1.5;
    }

    /* DATE FIELD: MATCH OTHER EXPENSE INPUTS */
    #expenseDate {
      display: block !important;
      box-sizing: border-box !important;
      width: 100% !important;
      height: 48px !important;
      min-height: 48px !important;
      max-height: 48px !important;
      padding: 12px 14px !important;
      border: 1px solid #f1e7e4 !important;
      border-radius: 13px !important;
      background: #ffffff !important;
      color: #493b3d !important;
      font-family: 'DM Sans', sans-serif !important;
      font-size: 14px !important;
      line-height: normal !important;
      -webkit-appearance: none;
      appearance: none;
    }

    #expenseDate:focus {
      border-color: #e9a6b5 !important;
      box-shadow: 0 0 0 3px rgba(233,166,181,.15) !important;
      outline: none !important;
    }

    @media (max-width: 480px) {
      #ourMoneyMenu {
        right: 15px;
        width: min(310px, calc(100vw - 30px));
      }

      .om-card {
        padding: 17px;
      }
    }
  `;

  document.head.appendChild(style);

  const ui = document.createElement("div");
  ui.id = "ourMoneySecurityUI";

  ui.innerHTML = `
    <div id="ourMoneyMenu" hidden>
      <div style="font-size:11px;letter-spacing:1.2px;color:#987f7f;font-weight:700">
        SIGNED IN AS
      </div>

      <div id="omMenuName" style="font-weight:800;font-size:19px;margin:7px 0 3px"></div>
      <div id="omMenuEmail" class="om-muted"></div>

      <div style="height:1px;background:#f0e5e3;margin:17px 0 10px"></div>

      <button id="omOpenProfile">Profile Settings</button>
      <button id="omOpenAccount">Account Settings</button>
      <button id="omLockNow">Lock App Now</button>
      <button id="omLogout" class="logout-option">Log Out</button>
    </div>

    <div id="ourMoneySettings" hidden>
      <button class="om-back" id="omCloseSettings">← Back</button>

      <div class="om-title">Settings</div>
      <p class="om-muted">Manage your Our Money account.</p>

      <div class="om-card" id="omProfileCard">
        <h3>Profile Settings</h3>

        <label>Display Name</label>
        <input id="omNewName" type="text" placeholder="Your name">

        <button id="omSaveName">Save Name</button>
        <p id="omProfileMessage" class="om-muted"></p>
      </div>

      <div class="om-card" id="omAccountCard">
        <h3>Account Settings</h3>

        <label>Current Password</label>
        <input id="omCurrentPassword" type="password" autocomplete="current-password">

        <label>New Password</label>
        <input id="omNewPassword" type="password" autocomplete="new-password">

        <button id="omChangePassword">Change Password</button>
        <p id="omPasswordMessage" class="om-muted"></p>
      </div>

      <div class="om-card">
        <h3>App PIN</h3>
        <p class="om-muted">Choose a 4-digit or 6-digit PIN to unlock your app.</p>

        <label>PIN Length</label>
        <select id="omPinLength">
          <option value="4">4-digit PIN</option>
          <option value="6">6-digit PIN</option>
        </select>

        <button id="omSetPin">Set / Change PIN</button>

        <label>App Lock</label>
        <select id="omLockToggle">
          <option value="true">ON</option>
          <option value="false">OFF</option>
        </select>

        <p class="om-muted">
          When enabled, the app locks when you leave it or put it in the background.
        </p>

        <button id="omForgotPin" class="om-danger">Forgot PIN?</button>
        <p id="omPinMessage" class="om-muted"></p>
      </div>
    </div>

    <div id="ourMoneyPinLock" hidden>
      <div class="om-lock-inner">
        <div style="font-size:48px;margin-bottom:15px">♡</div>
        <div class="om-title">Our Money</div>
        <p class="om-muted">Enter your PIN to unlock your shared wallet.</p>

        <input
          id="omPinInput"
          type="password"
          inputmode="numeric"
          autocomplete="off"
          placeholder="••••"
        >

        <p id="omLockMessage" class="om-muted"></p>
        <button id="omForgotLock" class="om-danger">Forgot PIN?</button>
      </div>
    </div>
  `;

  document.body.appendChild(ui);

  const oldLogout = $("logoutBtn");

  if (oldLogout) {
    oldLogout.hidden = true;

    const menuButton = document.createElement("button");
    menuButton.id = "ourMoneyMenuBtn";
    menuButton.type = "button";
    menuButton.textContent = "☰";
    menuButton.title = "Open settings";
    menuButton.setAttribute("aria-label", "Open settings");

    oldLogout.insertAdjacentElement("afterend", menuButton);

    menuButton.onclick = () => {
      $("ourMoneyMenu").hidden = !$("ourMoneyMenu").hidden;
      updateMenuInfo();
    };
  }

  $("omCloseSettings").onclick = () => {
    $("ourMoneySettings").hidden = true;
    $("ourMoneyMenu").hidden = false;
  };

  $("omOpenProfile").onclick = () => {
    $("ourMoneyMenu").hidden = true;
    $("ourMoneySettings").hidden = false;
    $("omProfileCard").scrollIntoView({ behavior: "smooth" });
    loadProfileSettings();
  };

  $("omOpenAccount").onclick = () => {
    $("ourMoneyMenu").hidden = true;
    $("ourMoneySettings").hidden = false;
    $("omAccountCard").scrollIntoView({ behavior: "smooth" });
    loadProfileSettings();
  };

  $("omLogout").onclick = () => {
    $("ourMoneyMenu").hidden = true;
    $("logoutBtn").click();
  };

  $("omLockNow").onclick = () => {
    $("ourMoneyMenu").hidden = true;

    if (!getSavedPin()) {
      alert("Please set your PIN first in Account Settings.");
      return;
    }

    lockApp();
  };

  $("omSaveName").onclick = saveProfileName;
  $("omChangePassword").onclick = changeAccountPassword;
  $("omSetPin").onclick = setOrChangePin;
  $("omLockToggle").onchange = changeLockSetting;

  $("omForgotPin").onclick = recoverForgottenPin;
  $("omForgotLock").onclick = recoverForgottenPin;

  $("omPinInput").addEventListener("input", () => {
    const saved = getSavedPin();

    if (!saved || pinChecking) return;

    const input = $("omPinInput").value;

    if (input.length === saved.length) {
      unlockApp();
    }
  });

  $("omPinLength").onchange = () => {
    $("omPinInput").maxLength = Number($("omPinLength").value);
  };

  // Close the menu when tapping outside it.
  document.addEventListener("click", event => {
    const menu = $("ourMoneyMenu");
    const menuButton = $("ourMoneyMenuBtn");

    if (!menu || menu.hidden) return;

    if (
      !menu.contains(event.target) &&
      !menuButton?.contains(event.target)
    ) {
      menu.hidden = true;
    }
  });
}

function updateMenuInfo() {
  if (!currentUser) return;

  $("omMenuEmail").textContent = currentUser.email || "";

  const name = members[currentUser.uid]?.name || currentUser.email;
  $("omMenuName").textContent = name;
}

function loadProfileSettings() {
  if (!currentUser) return;

  $("omNewName").value =
    members[currentUser.uid]?.name || "";

  const saved = getSavedPin();

  $("omPinLength").value = saved?.length || "4";
  $("omLockToggle").value = String(isAppLockEnabled());
}

// ======================================
// PROFILE SETTINGS
// ======================================

async function saveProfileName() {
  const name = $("omNewName").value.trim();

  if (!name) {
    msg("omProfileMessage", "Please enter a display name.");
    return;
  }

  try {
    const batch = writeBatch(db);

    batch.set(
      doc(db, "profiles", currentUser.uid),
      { name },
      { merge: true }
    );

    batch.set(
      doc(db, "households", householdId, "members", currentUser.uid),
      { name },
      { merge: true }
    );

    await batch.commit();

    if (members[currentUser.uid]) {
      members[currentUser.uid].name = name;
    }

    updateMenuInfo();

    msg("omProfileMessage", "Your display name has been updated.");
    render();
  } catch (error) {
    msg("omProfileMessage", friendlyError(error));
  }
}

// ======================================
// CHANGE PASSWORD
// ======================================

async function changeAccountPassword() {
  const currentPassword = $("omCurrentPassword").value;
  const newPassword = $("omNewPassword").value;

  if (!currentPassword || !newPassword) {
    msg("omPasswordMessage", "Please complete both password fields.");
    return;
  }

  if (newPassword.length < 6) {
    msg("omPasswordMessage", "New password must be at least 6 characters.");
    return;
  }

  try {
    const credential = EmailAuthProvider.credential(
      currentUser.email,
      currentPassword
    );

    await reauthenticateWithCredential(currentUser, credential);
    await updatePassword(currentUser, newPassword);

    $("omCurrentPassword").value = "";
    $("omNewPassword").value = "";

    msg("omPasswordMessage", "Password changed successfully.");
  } catch (error) {
    msg("omPasswordMessage", friendlyError(error));
  }
}

// ======================================
// SET / CHANGE PIN
// ======================================

async function setOrChangePin() {
  const length = Number($("omPinLength").value);

  const firstPin = prompt(`Create your ${length}-digit PIN:`);

  if (firstPin === null) return;

  if (!new RegExp(`^\\d{${length}}$`).test(firstPin)) {
    msg("omPinMessage", `Your PIN must contain exactly ${length} digits.`);
    return;
  }

  const confirmPin = prompt("Confirm your PIN:");

  if (confirmPin === null) return;

  if (firstPin !== confirmPin) {
    msg("omPinMessage", "PINs do not match. Please try again.");
    return;
  }

  try {
    await savePin(firstPin);

    $("omLockToggle").value = "true";
    $("omPinMessage").textContent =
      `${length}-digit PIN saved successfully.`;

    alert("Your PIN has been saved!");
  } catch (error) {
    msg("omPinMessage", "Unable to save PIN: " + error.message);
  }
}

function changeLockSetting() {
  if (!currentUser) return;

  const enabled = $("omLockToggle").value === "true";

  if (enabled && !getSavedPin()) {
    $("omLockToggle").value = "false";
    alert("Please set a PIN first.");
    return;
  }

  localStorage.setItem(lockStorageKey(), String(enabled));

  if (!enabled) {
    $("omPinMessage").textContent = "App Lock is OFF.";
  } else {
    $("omPinMessage").textContent = "App Lock is ON.";
  }
}

// ======================================
// APP LOCK
// ======================================

function lockApp() {
  if (!currentUser || !getSavedPin() || !isAppLockEnabled()) return;

  $("ourMoneyPinLock").hidden = false;
  $("omPinInput").value = "";
  $("omPinInput").maxLength = getSavedPin().length;
  $("omLockMessage").textContent = "";

  pinChecking = false;

  setTimeout(() => {
    if (!$("ourMoneyPinLock").hidden) {
      $("omPinInput").focus();
    }
  }, 100);
}

async function unlockApp() {
  if (pinChecking) return;

  const input = $("omPinInput").value;
  const saved = getSavedPin();

  if (!saved) {
    $("ourMoneyPinLock").hidden = true;
    return;
  }

  if (Date.now() < pinCooldownUntil) {
    const seconds = Math.ceil(
      (pinCooldownUntil - Date.now()) / 1000
    );

    msg("omLockMessage", `Please wait ${seconds} seconds before trying again.`);
    return;
  }

  if (!new RegExp(`^\\d{${saved.length}}$`).test(input)) {
    return;
  }

  pinChecking = true;

  try {
    const valid = await verifyPin(input);

    if (!valid) {
      pinAttempts++;

      $("omPinInput").value = "";

      if (pinAttempts >= 5) {
        pinCooldownUntil = Date.now() + 30000;
        pinAttempts = 0;

        msg("omLockMessage", "Wrong PIN. Please wait 30 seconds.");
      } else {
        msg("omLockMessage", "Wrong PIN");
      }

      return;
    }

    pinAttempts = 0;

    $("ourMoneyPinLock").hidden = true;
    $("omPinInput").value = "";
    $("omLockMessage").textContent = "";

  } catch (error) {
    msg("omLockMessage", "Unable to verify PIN. Please try again.");

  } finally {
    pinChecking = false;
  }
}

async function recoverForgottenPin() {
  if (!currentUser?.email) return;

  const confirmed = confirm(
    "Forgot your PIN?\n\n" +
    "We will send a password reset email to your registered email address. " +
    "You will need to log in again."
  );

  if (!confirmed) return;

  try {
    await sendPasswordResetEmail(auth, currentUser.email);

    localStorage.removeItem(pinStorageKey());
    localStorage.removeItem(lockStorageKey());

    alert(
      "Password reset email sent!\n\n" +
      "Please check your inbox and spam folder. You will now be logged out."
    );

    await signOut(auth);
  } catch (error) {
    alert(friendlyError(error));
  }
}

// LOCK WHEN APP GOES TO BACKGROUND

document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    lockApp();
  }
});

window.addEventListener("pagehide", () => {
  lockApp();
});

// ======================================
// FORGOT PASSWORD
// ======================================

$("forgotPasswordBtn").onclick = async () => {
  const email = $("email").value.trim();

  if (!email) {
    msg("authMessage", "Please enter your email first.");
    $("email").focus();
    return;
  }

  try {
    msg("authMessage", "Sending password reset email...");
    await sendPasswordResetEmail(auth, email);
    msg("authMessage", "Password reset email sent! Check your inbox and spam folder.");
  } catch (error) {
    msg("authMessage", friendlyError(error));
  }
};

$("expenseDate").value = new Date().toISOString().slice(0, 10);

// ======================================
// AUTHENTICATION
// ======================================

onAuthStateChanged(auth, async user => {
  cleanup();

  currentUser = user;
  householdId = null;
  members = {};
  salaries = {};
  periods = [];
  expenses = [];
  selectedPeriod = "";

  show("setupPanel", !user);
  show("logoutBtn", false);
  show("walletSetup", false);
  show("dashboard", false);

  $("ourMoneyPinLock").hidden = true;
  $("ourMoneyMenu").hidden = true;
  $("ourMoneySettings").hidden = true;

  if (!user) return;

  if (getSavedPin() && isAppLockEnabled()) {
    lockApp();
  }

  try {
    const profile = await getDoc(doc(db, "profiles", user.uid));

    if (profile.exists() && profile.data().householdId) {
      householdId = profile.data().householdId;
      startDashboard();
    } else {
      show("walletSetup", true);
    }

    updateMenuInfo();
  } catch (error) {
    show("walletSetup", true);
    msg("walletMessage", friendlyError(error));
  }
});

// ======================================
// CREATE ACCOUNT
// ======================================

$("signupBtn").onclick = async () => {
  const email = $("email").value.trim();
  const password = $("password").value;

  if (!email || !password) {
    msg("authMessage", "Please enter your email and password.");
    return;
  }

  if (password.length < 6) {
    msg("authMessage", "Your password must be at least 6 characters.");
    return;
  }

  try {
    msg("authMessage", "Creating your account...");
    await createUserWithEmailAndPassword(auth, email, password);
    msg("authMessage", "Account created successfully!");
  } catch (error) {
    msg("authMessage", friendlyError(error));
  }
};

// ======================================
// LOGIN
// ======================================

$("loginBtn").onclick = async () => {
  const email = $("email").value.trim();
  const password = $("password").value;

  if (!email || !password) {
    msg("authMessage", "Please enter your email and password.");
    return;
  }

  try {
    msg("authMessage", "Logging in...");
    await signInWithEmailAndPassword(auth, email, password);
    msg("authMessage", "");
  } catch (error) {
    msg("authMessage", friendlyError(error));
  }
};

// ======================================
// LOGOUT
// ======================================

$("logoutBtn").onclick = async () => {
  try {
    cleanup();
    await signOut(auth);
  } catch (error) {
    alert(friendlyError(error));
  }
};

// ======================================
// CREATE SHARED WALLET
// ======================================

$("createWalletBtn").onclick = async () => {
  const name = $("displayName").value.trim();

  if (!name) {
    msg("walletMessage", "Enter your name first.");
    return;
  }

  try {
    const code = randomCode();
    const householdRef = doc(collection(db, "households"));
    const batch = writeBatch(db);

    batch.set(householdRef, {
      ownerUid: currentUser.uid,
      partnerUid: null,
      inviteCode: code,
      createdAt: serverTimestamp()
    });

    batch.set(
      doc(db, "households", householdRef.id, "members", currentUser.uid),
      {
        name,
        email: currentUser.email,
        joinedAt: serverTimestamp()
      }
    );

    batch.set(doc(db, "invites", code), {
      householdId: householdRef.id,
      createdAt: serverTimestamp()
    });

    batch.set(doc(db, "profiles", currentUser.uid), {
      name,
      householdId: householdRef.id
    });

    await batch.commit();

    householdId = householdRef.id;

    alert("Your invite code is:\n\n" + code + "\n\nSend this privately to your partner.");

    startDashboard();
    updateMenuInfo();
  } catch (error) {
    msg("walletMessage", friendlyError(error));
  }
};

// ======================================
// JOIN WALLET
// ======================================

$("joinWalletBtn").onclick = async () => {
  const name = $("displayName").value.trim();
  const code = $("inviteCode").value.trim().toUpperCase();

  if (!name || !code) {
    msg("walletMessage", "Enter your name and invite code.");
    return;
  }

  try {
    const inviteRef = doc(db, "invites", code);
    const profileRef = doc(db, "profiles", currentUser.uid);

    await runTransaction(db, async transaction => {
      const inviteSnap = await transaction.get(inviteRef);

      if (!inviteSnap.exists()) {
        throw new Error("Invalid invite code.");
      }

      const hid = inviteSnap.data().householdId;
      const householdRef = doc(db, "households", hid);
      const householdSnap = await transaction.get(householdRef);

      if (!householdSnap.exists()) {
        throw new Error("Wallet not found.");
      }

      const household = householdSnap.data();

      if (household.ownerUid === currentUser.uid) {
        throw new Error("You already own this wallet.");
      }

      if (household.partnerUid) {
        throw new Error("This wallet already has two members.");
      }

      transaction.update(householdRef, {
        partnerUid: currentUser.uid
      });

      transaction.set(
        doc(db, "households", hid, "members", currentUser.uid),
        {
          name,
          email: currentUser.email,
          joinedAt: serverTimestamp()
        }
      );

      transaction.set(profileRef, {
        name,
        householdId: hid
      });
    });

    const profile = await getDoc(profileRef);
    householdId = profile.data().householdId;

    startDashboard();
    updateMenuInfo();
  } catch (error) {
    msg("walletMessage", friendlyError(error));
  }
};

// ======================================
// CUTOFF ACTION BUTTONS
// ======================================

function setupPeriodButtons() {
  const oldActions = $("periodActions");

  if (oldActions) {
    oldActions.remove();
  }

  const editButton = $("editPeriodBtn");
  const deleteButton = $("deletePeriodBtn");

  if (editButton) {
    editButton.onclick = editPeriod;
  }

  if (deleteButton) {
    deleteButton.onclick = removePeriod;
  }
}

// ======================================
// DASHBOARD
// ======================================

function startDashboard() {
  show("walletSetup", false);
  show("dashboard", true);

  setupPeriodButtons();

  unsubMembers?.();

  unsubMembers = onSnapshot(
    collection(db, "households", householdId, "members"),
    snapshot => {
      members = {};

      snapshot.forEach(item => {
        members[item.id] = item.data();
      });

      const list = Object.entries(members);

      $("personOneName").textContent = list[0]?.[1].name || "Person 1";
      $("personTwoName").textContent = list[1]?.[1].name || "Person 2";

      $("spenderSelect").innerHTML = list.map(([uid, member]) =>
        `<option value="${escapeHtml(uid)}">${escapeHtml(member.name)}</option>`
      ).join("");

      updateMenuInfo();
      render();
    },
    error => alert(friendlyError(error))
  );

  unsubPeriods?.();

  unsubPeriods = onSnapshot(
    query(
      collection(db, "households", householdId, "periods"),
      orderBy("createdAt", "desc")
    ),
    snapshot => {
      periods = snapshot.docs.map(item => ({
        id: item.id,
        ...item.data()
      }));

      $("periodSelect").innerHTML = periods.length
        ? periods.map(p =>
            `<option value="${escapeHtml(p.id)}">${escapeHtml(p.label)}</option>`
          ).join("")
        : `<option value="">No cutoffs yet</option>`;

      if (!periods.length) {
        selectedPeriod = "";
        unsubSalaries?.();
        unsubExpenses?.();
        salaries = {};
        expenses = [];
        renderEmptyPeriod();
        return;
      }

      if (!periods.some(p => p.id === selectedPeriod)) {
        selectedPeriod = periods[0].id;
      }

      $("periodSelect").value = selectedPeriod;

      watchSalaries();
      watchExpenses();
      render();
    },
    error => alert(friendlyError(error))
  );
}

// ======================================
// CREATE CUTOFF
// ======================================

async function createPeriod() {
  const label = prompt("Cutoff label (example: January 1–15, 2027):");

  if (!label?.trim()) return;

  try {
    const ref = await addDoc(
      collection(db, "households", householdId, "periods"),
      {
        label: label.trim(),
        createdAt: serverTimestamp()
      }
    );

    selectedPeriod = ref.id;
  } catch (error) {
    msg("salaryMessage", friendlyError(error));
  }
}

$("newPeriodBtn").onclick = createPeriod;

// ======================================
// EDIT CUTOFF
// ======================================

async function editPeriod() {
  const period = periods.find(p => p.id === selectedPeriod);

  if (!period) {
    alert("Please select a cutoff first.");
    return;
  }

  const newLabel = prompt("Edit cutoff name:", period.label || "");

  if (newLabel === null) return;

  if (!newLabel.trim()) {
    alert("Cutoff name cannot be empty.");
    return;
  }

  try {
    await updateDoc(
      doc(db, "households", householdId, "periods", selectedPeriod),
      {
        label: newLabel.trim(),
        updatedAt: serverTimestamp()
      }
    );

    msg("salaryMessage", "Cutoff name updated successfully.");
  } catch (error) {
    alert("Unable to edit cutoff: " + friendlyError(error));
  }
}

// ======================================
// DELETE DOCUMENTS IN BATCHES
// ======================================

async function deleteDocumentsInBatches(snapshot) {
  const docs = snapshot.docs;

  for (let i = 0; i < docs.length; i += 450) {
    const batch = writeBatch(db);

    docs.slice(i, i + 450).forEach(item => {
      batch.delete(item.ref);
    });

    await batch.commit();
  }
}

// ======================================
// DELETE CUTOFF
// ======================================

async function removePeriod() {
  const period = periods.find(p => p.id === selectedPeriod);

  if (!period) {
    alert("Please select a cutoff first.");
    return;
  }

  const confirmed = confirm(
    `DELETE CUTOFF?\n\n${period.label}\n\n` +
    `This will permanently delete:\n` +
    `• All salaries recorded in this cutoff\n` +
    `• All expenses recorded in this cutoff\n\n` +
    `Other cutoffs will NOT be affected.\n\nAre you sure?`
  );

  if (!confirmed) return;

  const periodId = selectedPeriod;

  try {
    msg("salaryMessage", "Deleting cutoff and its records...");

    unsubSalaries?.();
    unsubExpenses?.();

    const periodRef = doc(
      db, "households", householdId, "periods", periodId
    );

    const salariesRef = collection(
      db, "households", householdId, "periods", periodId, "salaries"
    );

    const expensesRef = collection(
      db, "households", householdId, "periods", periodId, "expenses"
    );

    const [salarySnapshot, expenseSnapshot] = await Promise.all([
      getDocs(salariesRef),
      getDocs(expensesRef)
    ]);

    await deleteDocumentsInBatches(salarySnapshot);
    await deleteDocumentsInBatches(expenseSnapshot);
    await deleteDoc(periodRef);

    salaries = {};
    expenses = [];
    selectedPeriod = "";

    msg("salaryMessage", "Cutoff and its records have been deleted.");
  } catch (error) {
    alert(
      "Unable to delete cutoff.\n\n" +
      friendlyError(error) +
      "\n\nPlease check your Firestore security rules."
    );

    watchSalaries();
    watchExpenses();
  }
}

// ======================================
// SELECT CUTOFF
// ======================================

$("periodSelect").onchange = event => {
  selectedPeriod = event.target.value;
  watchSalaries();
  watchExpenses();
  render();
};

// ======================================
// WATCH SALARIES
// ======================================

function watchSalaries() {
  unsubSalaries?.();
  salaries = {};

  if (!selectedPeriod) {
    renderEmptyPeriod();
    return;
  }

  unsubSalaries = onSnapshot(
    collection(
      db,
      "households",
      householdId,
      "periods",
      selectedPeriod,
      "salaries"
    ),
    snapshot => {
      salaries = {};

      snapshot.forEach(item => {
        salaries[item.id] = Number(item.data().amount) || 0;
      });

      render();
    },
    error => {
      msg("salaryMessage", friendlyError(error));
    }
  );
}

// ======================================
// EDIT SALARY
// ======================================

async function editSalary(uid) {
  if (!members[uid]) return;

  const memberName = members[uid].name || "Member";
  const currentAmount = salaries[uid] ?? "";

  const entered = prompt(
    `Enter ${memberName}'s salary for this cutoff:`,
    currentAmount
  );

  if (entered === null) return;

  const amount = Number(entered);

  if (!Number.isFinite(amount) || amount <= 0) {
    alert("Please enter a valid salary amount greater than zero.");
    return;
  }

  try {
    await setDoc(
      doc(
        db, "households", householdId, "periods",
        selectedPeriod, "salaries", uid
      ),
      {
        amount,
        updatedAt: serverTimestamp()
      }
    );

    msg("salaryMessage", `${memberName}'s salary has been updated.`);
  } catch (error) {
    msg("salaryMessage", friendlyError(error));
  }
}

// ======================================
// DELETE SALARY
// ======================================

async function removeSalary(uid) {
  if (!members[uid] || salaries[uid] === undefined) return;

  const memberName = members[uid].name || "Member";

  if (!confirm(`Are you sure you want to delete ${memberName}'s salary for this cutoff?`)) {
    return;
  }

  try {
    await deleteDoc(
      doc(
        db, "households", householdId, "periods",
        selectedPeriod, "salaries", uid
      )
    );

    msg("salaryMessage", `${memberName}'s salary has been deleted.`);
  } catch (error) {
    msg("salaryMessage", friendlyError(error));
  }
}

// ======================================
// SALARY BUTTON EVENTS
// ======================================

$("salaryManagementList").addEventListener("click", event => {
  const editButton = event.target.closest("[data-edit-salary]");
  const deleteButton = event.target.closest("[data-delete-salary]");

  if (editButton) editSalary(editButton.dataset.editSalary);
  if (deleteButton) removeSalary(deleteButton.dataset.deleteSalary);
});

// ======================================
// WATCH EXPENSES
// ======================================

function watchExpenses() {
  unsubExpenses?.();
  expenses = [];

  if (!selectedPeriod) {
    renderEmptyPeriod();
    return;
  }

  unsubExpenses = onSnapshot(
    query(
      collection(
        db, "households", householdId, "periods",
        selectedPeriod, "expenses"
      ),
      orderBy("date", "desc")
    ),
    snapshot => {
      expenses = snapshot.docs.map(item => ({
        id: item.id,
        ...item.data()
      }));

      render();
    },
    error => alert(friendlyError(error))
  );
}

// ======================================
// ADD EXPENSE
// ======================================

$("addExpenseBtn").onclick = async () => {
  const description = $("expenseDescription").value.trim();
  const amount = Number($("expenseAmount").value);
  const spenderUid = $("spenderSelect").value;
  const date = $("expenseDate").value;

  if (!selectedPeriod) {
    msg("expenseMessage", "Please create or select a cutoff first.");
    return;
  }

  if (!description || !date || !Number.isFinite(amount) || amount <= 0) {
    msg("expenseMessage", "Enter a description, amount, and date.");
    return;
  }

  if (!members[spenderUid]) {
    msg("expenseMessage", "Select a valid member.");
    return;
  }

  try {
    await addDoc(
      collection(
        db, "households", householdId, "periods",
        selectedPeriod, "expenses"
      ),
      {
        description,
        amount,
        spenderUid,
        spenderName: members[spenderUid].name,
        date,
        createdBy: currentUser.uid,
        createdAt: serverTimestamp()
      }
    );

    $("expenseDescription").value = "";
    $("expenseAmount").value = "";

    msg("expenseMessage", "Expense added and synced.");
  } catch (error) {
    msg("expenseMessage", friendlyError(error));
  }
};

// ======================================
// EMPTY CUTOFF DISPLAY
// ======================================

function renderEmptyPeriod() {
  $("combinedIncome").textContent = money(0);
  $("totalExpenses").textContent = money(0);
  $("combinedBalance").textContent = money(0);

  $("personOneIncome").textContent = money(0);
  $("personTwoIncome").textContent = money(0);
  $("personOneBalance").textContent = money(0);
  $("personTwoBalance").textContent = money(0);

  $("salaryManagementList").innerHTML =
    '<p>No cutoff selected. Create a new cutoff to start recording money.</p>';

  $("expenseCount").textContent = "No expenses yet.";
  $("expenseList").innerHTML = '<p>No expenses yet.</p>';

  msg("salaryMessage", "");
  msg("expenseMessage", "");
}

// ======================================
// DISPLAY TOTALS
// ======================================

function render() {
  if (!selectedPeriod) {
    renderEmptyPeriod();
    return;
  }

  const list = Object.entries(members);
  const spent = {};
  let totalExpenses = 0;

  expenses.forEach(expense => {
    const amount = Number(expense.amount) || 0;
    totalExpenses += amount;

    spent[expense.spenderUid] =
      (spent[expense.spenderUid] || 0) + amount;
  });

  const combinedIncome = list.reduce(
    (sum, [uid]) => sum + (salaries[uid] || 0),
    0
  );

  $("combinedIncome").textContent = money(combinedIncome);
  $("totalExpenses").textContent = money(totalExpenses);
  $("combinedBalance").textContent = money(combinedIncome - totalExpenses);

  list.slice(0, 2).forEach(([uid, member], index) => {
    const income = salaries[uid] || 0;
    const balance = income - (spent[uid] || 0);
    const person = index === 0 ? "One" : "Two";

    $(`person${person}Name`).textContent = member.name;
    $(`person${person}Income`).textContent = money(income);
    $(`person${person}Balance`).textContent = money(balance);
  });

  $("salaryManagementList").innerHTML = list.length
    ? list.map(([uid, member]) => {
        const hasSalary = salaries[uid] !== undefined;

        return `
          <div class="salary-management-card">
            <div class="salary-management-top">
              <div>
                <div class="salary-management-name">${escapeHtml(member.name)}</div>
                <div class="salary-management-amount">
                  ${hasSalary ? money(salaries[uid]) : "No salary recorded"}
                </div>
              </div>
            </div>

            <div class="salary-actions">
              <button
                type="button"
                class="salary-edit-btn"
                data-edit-salary="${escapeHtml(uid)}"
              >
                ${hasSalary ? "Edit Salary" : "Add Salary"}
              </button>

              ${hasSalary ? `
                <button
                  type="button"
                  class="salary-delete-btn"
                  data-delete-salary="${escapeHtml(uid)}"
                >
                  Delete
                </button>
              ` : ""}
            </div>
          </div>
        `;
      }).join("")
    : '<p>No members found.</p>';

  $("expenseCount").textContent = expenses.length + " item(s)";

  $("expenseList").innerHTML = expenses.length
    ? expenses.map(expense => `
      <div class="expense-row">
        <div>
          <div class="expense-title">${escapeHtml(expense.description)}</div>
          <div class="expense-meta">
            ${escapeHtml(expense.date)} · Paid by
            ${escapeHtml(expense.spenderName || "Member")}
          </div>
          <button class="delete-btn" data-delete="${escapeHtml(expense.id)}">
            Delete
          </button>
        </div>
        <div class="expense-amount">−${money(expense.amount)}</div>
      </div>
    `).join("")
    : '<p class="muted">No expenses yet.</p>';

  document.querySelectorAll("[data-delete]").forEach(button => {
    button.onclick = async () => {
      if (!confirm("Delete this expense?")) return;

      try {
        await deleteDoc(
          doc(
            db, "households", householdId, "periods",
            selectedPeriod, "expenses", button.dataset.delete
          )
        );
      } catch (error) {
        alert(friendlyError(error));
      }
    };
  });
}

// ======================================
// INITIALIZE SECURITY UI
// ======================================

setupSecurityUI();

// ======================================
// SERVICE WORKER
// ======================================

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
