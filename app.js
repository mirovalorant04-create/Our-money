import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, addDoc,
  collection, query, orderBy, onSnapshot,
  serverTimestamp, writeBatch, deleteDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAjEp9evYUZ0DqzGYKK_2Ox_7xp6jLxtBE",
  authDomain: "our-money-1bb17.firebaseapp.com",
  projectId: "our-money-1bb17",
  storageBucket: "our-money-1bb17.firebasestorage.app",
  messagingSenderId: "817596350439",
  appId: "1:817596350439:web:94fdba90d79775f46bc742"
};

const $ = id => document.getElementById(id);

const money = n => new Intl.NumberFormat("en-PH", {
  style: "currency",
  currency: "PHP"
}).format(Number(n) || 0);

let auth, db, currentUser, householdId;
let memberMap = {}, periods = [], selectedPeriod = "", expenses = [];
let unsubPeriod, unsubExpenses, unsubMembers;

const show = (id, yes = true) =>
  $(id).classList.toggle("hidden", !yes);

const msg = (id, t) => $(id).textContent = t;

const randomCode = () =>
  crypto.randomUUID().replace(/-/g, "").slice(0, 24).toUpperCase();

function cleanup() {
  unsubPeriod?.();
  unsubExpenses?.();
  unsubMembers?.();
}

const app = initializeApp(firebaseConfig);
auth = getAuth(app);
db = getFirestore(app);

$("expenseDate").value = new Date().toISOString().slice(0, 10);

onAuthStateChanged(auth, async user => {
  currentUser = user;
  show("setupPanel", !user);
  show("logoutBtn", !!user);

  if (!user) {
    show("walletSetup", false);
    show("dashboard", false);
    cleanup();
    return;
  }

  try {
    const profile = await getDoc(doc(db, "profiles", user.uid));

    if (profile.exists() && profile.data().householdId) {
      householdId = profile.data().householdId;
      startDashboard();
    } else {
      show("walletSetup", true);
      show("dashboard", false);
    }
  } catch (e) {
    msg("walletMessage", e.message);
  }
});

$("signupBtn").onclick = async () => {
  try {
    await createUserWithEmailAndPassword(
      auth,
      $("email").value.trim(),
      $("password").value
    );
  } catch (e) {
    msg("authMessage", e.message);
  }
};

$("loginBtn").onclick = async () => {
  try {
    await signInWithEmailAndPassword(
      auth,
      $("email").value.trim(),
      $("password").value
    );
  } catch (e) {
    msg("authMessage", e.message);
  }
};

$("logoutBtn").onclick = () => signOut(auth);

$("createWalletBtn").onclick = async () => {
  const name = $("displayName").value.trim();

  if (!name) {
    msg("walletMessage", "Enter your name first.");
    return;
  }

  try {
    const code = randomCode();
    const hRef = doc(collection(db, "households"));
    const batch = writeBatch(db);

    batch.set(hRef, {
      ownerUid: currentUser.uid,
      inviteCode: code,
      createdAt: serverTimestamp()
    });

    batch.set(
      doc(db, "households", hRef.id, "members", currentUser.uid),
      {
        name,
        email: currentUser.email,
        joinedAt: serverTimestamp()
      }
    );

    batch.set(doc(db, "invites", code), {
      householdId: hRef.id,
      createdAt: serverTimestamp()
    });

    batch.set(doc(db, "profiles", currentUser.uid), {
      name,
      householdId: hRef.id
    });

    await batch.commit();

    alert("Your invite code is: " + code +
      "\nSend this code privately to your partner.");

    householdId = hRef.id;
    startDashboard();
  } catch (e) {
    msg("walletMessage", e.message);
  }
};

$("joinWalletBtn").onclick = async () => {
  const name = $("displayName").value.trim();
  const code = $("inviteCode").value.trim().toUpperCase();

  if (!name || !code) {
    msg("walletMessage", "Enter your name and invite code.");
    return;
  }

  try {
    const inv = await getDoc(doc(db, "invites", code));

    if (!inv.exists()) {
      throw new Error("Invite code not found.");
    }

    const hid = inv.data().householdId;
    const batch = writeBatch(db);

    batch.set(
      doc(db, "households", hid, "members", currentUser.uid),
      {
        name,
        email: currentUser.email,
        joinedAt: serverTimestamp()
      }
    );

    batch.set(doc(db, "profiles", currentUser.uid), {
      name,
      householdId: hid
    });

    await batch.commit();

    householdId = hid;
    startDashboard();
  } catch (e) {
    msg("walletMessage", e.message);
  }
};

function startDashboard() {
  show("walletSetup", false);
  show("dashboard", true);

  unsubMembers?.();

  unsubMembers = onSnapshot(
    collection(db, "households", householdId, "members"),
    snap => {
      memberMap = {};

      snap.forEach(d => {
        memberMap[d.id] = d.data();
      });

      const members = Object.entries(memberMap);

      $("personOneName").textContent =
        members[0]?.[1].name || "Person 1";

      $("personTwoName").textContent =
        members[1]?.[1].name || "Person 2";

      $("spenderSelect").innerHTML = members.map(([uid, m]) =>
        `<option value="${uid}">${escapeHtml(m.name)}</option>`
      ).join("");

      render();
    }
  );

  unsubPeriod?.();

  unsubPeriod = onSnapshot(
    query(
      collection(db, "households", householdId, "periods"),
      orderBy("createdAt", "desc")
    ),
    snap => {
      periods = snap.docs.map(d => ({
        id: d.id,
        ...d.data()
      }));

      if (!periods.length) {
        createPeriod(true);
        return;
      }

      if (!periods.some(p => p.id === selectedPeriod)) {
        selectedPeriod = periods[0].id;
      }

      $("periodSelect").innerHTML = periods.map(p =>
        `<option value="${p.id}">${escapeHtml(p.label)}</option>`
      ).join("");

      $("periodSelect").value = selectedPeriod;
      watchExpenses();
      render();
    }
  );
}

function watchExpenses() {
  unsubExpenses?.();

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
    snap => {
      expenses = snap.docs.map(d => ({
        id: d.id,
        ...d.data()
      }));

      render();
    }
  );
}

async function createPeriod(silent = false) {
  const label = prompt(
    "Cut-off label (example: January 1–15, 2027):"
  );

  if (!label) {
    if (!silent) msg("salaryMessage", "Cut-off not created.");
    return;
  }

  try {
    const ref = await addDoc(
      collection(db, "households", householdId, "periods"),
      {
        label,
        createdAt: serverTimestamp(),
        salaries: {}
      }
    );

    selectedPeriod = ref.id;
  } catch (e) {
    msg("salaryMessage", e.message);
  }
}

$("newPeriodBtn").onclick = () => createPeriod();

$("periodSelect").onchange = e => {
  selectedPeriod = e.target.value;
  watchExpenses();
  render();
};

$("saveSalaryBtn").onclick = async () => {
  const amount = Number($("salaryAmount").value);

  if (!Number.isFinite(amount) || amount < 0) {
    msg("salaryMessage", "Enter a valid salary amount.");
    return;
  }

  try {
    const p = periods.find(x => x.id === selectedPeriod);

    const salaries = {
      ...(p?.salaries || {}),
      [currentUser.uid]: amount
    };

    await setDoc(
      doc(db, "households", householdId, "periods", selectedPeriod),
      { salaries },
      { merge: true }
    );

    $("salaryAmount").value = "";
    msg("salaryMessage", "Salary saved and synced.");
  } catch (e) {
    msg("salaryMessage", e.message);
  }
};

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
    msg("expenseMessage",
      "Add a description, valid amount, and date.");
    return;
  }

  if (!memberMap[spenderUid]) {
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
        spenderName: memberMap[spenderUid].name,
        date,
        createdBy: currentUser.uid,
        createdAt: serverTimestamp()
      }
    );

    $("expenseDescription").value = "";
    $("expenseAmount").value = "";
    msg("expenseMessage", "Expense added and synced.");
  } catch (e) {
    msg("expenseMessage", e.message);
  }
};

function render() {
  if (!periods.length || !selectedPeriod) return;

  const p = periods.find(x => x.id === selectedPeriod);
  if (!p) return;

  const salaries = p.salaries || {};
  const spent = {};
  let total = 0;

  expenses.forEach(e => {
    const a = Number(e.amount) || 0;
    total += a;
    spent[e.spenderUid] = (spent[e.spenderUid] || 0) + a;
  });

  const members = Object.entries(memberMap);

  const incomes = members.map(([uid]) =>
    Number(salaries[uid]) || 0
  );

  const combinedIncome = incomes.reduce((a, b) => a + b, 0);
  const combinedBalance = combinedIncome - total;

  $("combinedIncome").textContent = money(combinedIncome);
  $("totalExpenses").textContent = money(total);
  $("combinedBalance").textContent = money(combinedBalance);

  members.slice(0, 2).forEach(([uid, m], i) => {
    const income = Number(salaries[uid]) || 0;
    const balance = income - (spent[uid] || 0);
    const person = i === 0 ? "One" : "Two";

    $(`person${person}Name`).textContent = m.name;
    $(`person${person}Income`).textContent =
      "Income: " + money(income);
    $(`person${person}Balance`).textContent = money(balance);
  });

  $("expenseCount").textContent = expenses.length + " item(s)";

  $("expenseList").innerHTML = expenses.length
    ? expenses.map(e => `
      <div class="expense-row">
        <div>
          <div class="expense-title">
            ${escapeHtml(e.description)}
          </div>
          <div class="expense-meta">
            ${escapeHtml(e.date)} · Paid by
            ${escapeHtml(e.spenderName || "Member")}
          </div>
          <button class="delete-btn" data-delete="${e.id}">
            Delete
          </button>
        </div>
        <div class="expense-amount">−${money(e.amount)}</div>
      </div>
    `).join("")
    : '<p class="muted">No expenses yet.</p>';

  document.querySelectorAll("[data-delete]").forEach(b => {
    b.onclick = async () => {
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
            b.dataset.delete
          )
        );
      } catch (e) {
        alert(e.message);
      }
    };
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
