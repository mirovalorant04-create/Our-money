
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";

import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  onAuthStateChanged,
  signOut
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
  deleteDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

// YOUR FIREBASE PROJECT
const firebaseConfig = {
  apiKey: "AIzaSyAjEp9evYUZ0DqzGYKK_2Ox_7xp6jLxtBE",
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

const money = n => new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP"
}).format(Number(n) || 0);

const show = (id, visible = true) => {
  $(id).classList.toggle("hidden", !visible);
};

const msg = (id, value) => {
  $(id).textContent = value;
};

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

$("expenseDate").value = new Date().toISOString().slice(0, 10);

// AUTH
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
  show("logoutBtn", !!user);
  show("walletSetup", false);
  show("dashboard", false);

  if (!user) return;

  try {
    const profile = await getDoc(doc(db, "profiles", user.uid));

    if (profile.exists() && profile.data().householdId) {
      householdId = profile.data().householdId;
      startDashboard();
    } else {
      show("walletSetup", true);
    }
  } catch (error) {
    msg("walletMessage", error.message);
  }
});

$("signupBtn").onclick = async () => {
  try {
    await createUserWithEmailAndPassword(
      auth,
      $("email").value.trim(),
      $("password").value
    );
  } catch (error) {
    msg("authMessage", error.message);
  }
};

$("loginBtn").onclick = async () => {
  try {
    await signInWithEmailAndPassword(
      auth,
      $("email").value.trim(),
      $("password").value
    );
  } catch (error) {
    msg("authMessage", error.message);
  }
};

$("logoutBtn").onclick = () => signOut(auth);

// CREATE SHARED WALLET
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

    alert(
      "Your invite code is:\n\n" + code +
      "\n\nSend this privately to your partner."
    );

    startDashboard();

  } catch (error) {
    msg("walletMessage", error.message);
  }
};

// JOIN WALLET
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

  } catch (error) {
    msg("walletMessage", error.message);
  }
};

// DASHBOARD
function startDashboard() {
  show("walletSetup", false);
  show("dashboard", true);

  unsubMembers?.();

  unsubMembers = onSnapshot(
    collection(db, "households", householdId, "members"),
    snapshot => {
      members = {};

      snapshot.forEach(item => {
        members[item.id] = item.data();
      });

      const list = Object.entries(members);

      $("personOneName").textContent =
        list[0]?.[1].name || "Person 1";

      $("personTwoName").textContent =
        list[1]?.[1].name || "Person 2";

      $("spenderSelect").innerHTML = list.map(([uid, member]) =>
        `<option value="${uid}">${escapeHtml(member.name)}</option>`
      ).join("");

      render();
    },
    error => alert(error.message)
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

      if (!periods.length) {
        createPeriod();
        return;
      }

      if (!periods.some(p => p.id === selectedPeriod)) {
        selectedPeriod = periods[0].id;
      }

      $("periodSelect").innerHTML = periods.map(p =>
        `<option value="${p.id}">${escapeHtml(p.label)}</option>`
      ).join("");

      $("periodSelect").value = selectedPeriod;

      watchSalaries();
      watchExpenses();
      render();
    },
    error => alert(error.message)
  );
}

// CUT-OFF
async function createPeriod() {
  const label = prompt(
    "Cut-off label (example: January 1–15, 2027):"
  );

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
    msg("salaryMessage", error.message);
  }
}

$("newPeriodBtn").onclick = createPeriod;

$("periodSelect").onchange = event => {
  selectedPeriod = event.target.value;
  watchSalaries();
  watchExpenses();
  render();
};

// INDIVIDUAL SALARIES
function watchSalaries() {
  unsubSalaries?.();
  salaries = {};

  if (!selectedPeriod) return;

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
    error => alert(error.message)
  );
}

$("saveSalaryBtn").onclick = async () => {
  const amount = Number($("salaryAmount").value);

  if (!Number.isFinite(amount) || amount < 0) {
    msg("salaryMessage", "Enter a valid salary amount.");
    return;
  }

  try {
    await setDoc(
      doc(
        db,
        "households",
        householdId,
        "periods",
        selectedPeriod,
        "salaries",
        currentUser.uid
      ),
      {
        amount,
        updatedAt: serverTimestamp()
      }
    );

    $("salaryAmount").value = "";
    msg("salaryMessage", "Salary saved and synced.");

  } catch (error) {
    msg("salaryMessage", error.message);
  }
};

// EXPENSES
function watchExpenses() {
  unsubExpenses?.();
  expenses = [];

  if (!selectedPeriod) return;

  unsubExpenses = onSnapshot(
    query(
      collection(
        db,
        "households",
        householdId,
        "periods",
        selectedPeriod,
        "expenses"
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
    error => alert(error.message)
  );
}

$("addExpenseBtn").onclick = async () => {
  const description = $("expenseDescription").value.trim();
  const amount = Number($("expenseAmount").value);
  const spenderUid = $("spenderSelect").value;
  const date = $("expenseDate").value;

  if (
    !description ||
    !date ||
    !Number.isFinite(amount) ||
    amount <= 0
  ) {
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
        db,
        "households",
        householdId,
        "periods",
        selectedPeriod,
        "expenses"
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
    msg("expenseMessage", error.message);
  }
};

// DISPLAY TOTALS
function render() {
  if (!periods.length || !selectedPeriod) return;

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
  $("combinedBalance").textContent =
    money(combinedIncome - totalExpenses);

  list.slice(0, 2).forEach(([uid, member], index) => {
    const income = salaries[uid] || 0;
    const balance = income - (spent[uid] || 0);
    const person = index === 0 ? "One" : "Two";

    $(`person${person}Name`).textContent = member.name;
    $(`person${person}Income`).textContent =
      "Income: " + money(income);
    $(`person${person}Balance`).textContent = money(balance);
  });

  $("expenseCount").textContent =
    expenses.length + " item(s)";

  $("expenseList").innerHTML = expenses.length
    ? expenses.map(expense => `
      <div class="expense-row">
        <div>
          <div class="expense-title">
            ${escapeHtml(expense.description)}
          </div>
          <div class="expense-meta">
            ${escapeHtml(expense.date)} · Paid by
            ${escapeHtml(expense.spenderName || "Member")}
          </div>
          <button class="delete-btn" data-delete="${escapeHtml(expense.id)}">
            Delete
          </button>
        </div>
        <div class="expense-amount">
          −${money(expense.amount)}
        </div>
      </div>
    `).join("")
    : '<p class="muted">No expenses yet.</p>';

  document.querySelectorAll("[data-delete]").forEach(button => {
    button.onclick = async () => {
      if (!confirm("Delete this expense?")) return;

      try {
        await deleteDoc(
          doc(
            db,
            "households",
            householdId,
            "periods",
            selectedPeriod,
            "expenses",
            button.dataset.delete
          )
        );
      } catch (error) {
        alert(error.message);
      }
    };
  });
}

// SERVICE WORKER
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
