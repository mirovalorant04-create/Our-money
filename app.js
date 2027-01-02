
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";

import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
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
  deleteDoc,
  getDocs,
  updateDoc
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";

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
    "auth/email-already-in-use": "This email is already registered. Please log in or reset your password.",
    "auth/weak-password": "Your password must be at least 6 characters.",
    "auth/invalid-credential": "Incorrect email or password. Try resetting your password.",
    "auth/user-not-found": "No account found with this email.",
    "auth/wrong-password": "Incorrect password. Please reset your password.",
    "auth/missing-password": "Please enter your password.",
    "auth/too-many-requests": "Too many attempts. Please try again later.",
    "auth/network-request-failed": "Network error. Please check your internet connection.",
    "auth/api-key-not-valid": "Firebase API key is invalid. Please check your Firebase configuration."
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

// FORGOT PASSWORD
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

// AUTHENTICATION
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
    show("walletSetup", true);
    msg("walletMessage", friendlyError(error));
  }
});

// CREATE ACCOUNT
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

// LOGIN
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

// LOGOUT
$("logoutBtn").onclick = async () => {
  try {
    cleanup();
    await signOut(auth);
  } catch (error) {
    alert(friendlyError(error));
  }
};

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

    alert("Your invite code is:\n\n" + code + "\n\nSend this privately to your partner.");

    startDashboard();
  } catch (error) {
    msg("walletMessage", friendlyError(error));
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
    msg("walletMessage", friendlyError(error));
  }
};

// CUTOFF ACTION BUTTONS
function setupPeriodButtons() {
  if ($("periodActions")) return;

  const actions = document.createElement("div");
  actions.id = "periodActions";
  actions.style.cssText = `
    display:flex;
    gap:10px;
    margin-top:12px;
  `;

  actions.innerHTML = `
    <button
      id="editPeriodBtn"
      type="button"
      style="
        flex:1;
        background:#fbe9ed;
        color:#c8758d;
      "
    >
      Edit Cutoff
    </button>

    <button
      id="deletePeriodBtn"
      type="button"
      style="
        flex:1;
        background:#f7eeee;
        color:#b65f6c;
      "
    >
      Delete Cutoff
    </button>
  `;

  $("newPeriodBtn").insertAdjacentElement("afterend", actions);

  $("editPeriodBtn").onclick = editPeriod;
  $("deletePeriodBtn").onclick = removePeriod;
}

// DASHBOARD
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
        expenses = {};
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

// CREATE CUTOFF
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

// EDIT CUTOFF
async function editPeriod() {
  const period = periods.find(p => p.id === selectedPeriod);

  if (!period) {
    alert("Please select a cutoff first.");
    return;
  }

  const newLabel = prompt(
    "Edit cutoff name:",
    period.label || ""
  );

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

// DELETE ALL DOCUMENTS IN BATCHES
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

// DELETE CUTOFF
async function removePeriod() {
  const period = periods.find(p => p.id === selectedPeriod);

  if (!period) {
    alert("Please select a cutoff first.");
    return;
  }

  const confirmed = confirm(
    `DELETE CUTOFF?\n\n` +
    `${period.label}\n\n` +
    `This will permanently delete:\n` +
    `• All salaries recorded in this cutoff\n` +
    `• All expenses recorded in this cutoff\n\n` +
    `Other cutoffs will NOT be affected.\n\n` +
    `Are you sure?`
  );

  if (!confirmed) return;

  const periodId = selectedPeriod;

  try {
    msg("salaryMessage", "Deleting cutoff and its records...");

    unsubSalaries?.();
    unsubExpenses?.();

    const periodRef = doc(
      db,
      "households",
      householdId,
      "periods",
      periodId
    );

    const salariesRef = collection(
      db,
      "households",
      householdId,
      "periods",
      periodId,
      "salaries"
    );

    const expensesRef = collection(
      db,
      "households",
      householdId,
      "periods",
      periodId,
      "expenses"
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

// SELECT CUTOFF
$("periodSelect").onchange = event => {
  selectedPeriod = event.target.value;
  watchSalaries();
  watchExpenses();
  render();
};

// WATCH SALARIES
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

// EDIT SALARY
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
        db,
        "households",
        householdId,
        "periods",
        selectedPeriod,
        "salaries",
        uid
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

// DELETE SALARY
async function removeSalary(uid) {
  if (!members[uid] || salaries[uid] === undefined) return;

  const memberName = members[uid].name || "Member";

  if (!confirm(`Are you sure you want to delete ${memberName}'s salary for this cutoff?`)) {
    return;
  }

  try {
    await deleteDoc(
      doc(
        db,
        "households",
        householdId,
        "periods",
        selectedPeriod,
        "salaries",
        uid
      )
    );

    msg("salaryMessage", `${memberName}'s salary has been deleted.`);
  } catch (error) {
    msg("salaryMessage", friendlyError(error));
  }
}

// SALARY BUTTON EVENTS
$("salaryManagementList").addEventListener("click", event => {
  const editButton = event.target.closest("[data-edit-salary]");
  const deleteButton = event.target.closest("[data-delete-salary]");

  if (editButton) {
    editSalary(editButton.dataset.editSalary);
  }

  if (deleteButton) {
    removeSalary(deleteButton.dataset.deleteSalary);
  }
});

// WATCH EXPENSES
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
    error => alert(friendlyError(error))
  );
}

// ADD EXPENSE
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
    msg("expenseMessage", friendlyError(error));
  }
};

// EMPTY CUTOFF DISPLAY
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

// DISPLAY TOTALS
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

  // SALARY MANAGEMENT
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

  // EXPENSE LIST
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
        alert(friendlyError(error));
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
