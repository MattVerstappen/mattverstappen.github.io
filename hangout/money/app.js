import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
    getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence,
    browserLocalPersistence, updatePassword,
    reauthenticateWithCredential, EmailAuthProvider
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
    getFirestore, collection, doc, addDoc, setDoc, updateDoc, deleteDoc, onSnapshot, serverTimestamp, writeBatch, Timestamp
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import { initializeAppCheck, ReCaptchaEnterpriseProvider, ReCaptchaV3Provider } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app-check.js";
import { firebaseConfig, LOGIN_DOMAIN, PEOPLE, PAGE_URL } from "./firebase-config.js?v=20261218c";
import * as CFG from "./firebase-config.js?v=20261218c"; // optional settings (AI_MODEL, APP_CHECK_SITE_KEY) may not exist in older configs
import { scanDocument } from "./scan.js?v=20261218c";
import { startTour, isTourOpen } from "./tour.js?v=20261218c";
import {
    CATEGORIES, catLabel, FREQUENCIES, iso, parse, round2, sum, money, mondayOf, addDays, addMonths,
    withTax, monthSummary, monthlyEquivalent, weeklyIncomeStats, missingIncomeWeeks, inMonth,
    googleCalendarLink, buildIcs, bankBalance, projectedMonthEnd,
    PAYPAL_FEES, paypalFee, transferSplit, transferIncome, feesBorneBy
} from "./calc.js?v=20261218c";

const $ = sel => document.querySelector(sel);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const MONTHS = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const fmtDate = d => (typeof d === "string" ? parse(d) : d).toLocaleDateString("en-US", { month: "short", day: "numeric" });

const now = new Date();
const S = {
    me: null, tab: "overview", y: now.getFullYear(), m: now.getMonth(),
    bills: [], payments: [], income: [], profiles: {}, loaded: {}, unsub: [], edit: {}
};

// ---------- Boot ----------
const configured = !String(firebaseConfig.apiKey).startsWith("PASTE");
if (!configured) {
    $("#setup-view").hidden = false;
} else {
    const app = initializeApp(firebaseConfig);
    S.app = app;
    // App Check proves requests come from this page, so nobody else can use the AI scanning allowance.
    const siteKey = CFG.APP_CHECK_SITE_KEY;
    if (siteKey && !String(siteKey).startsWith("PASTE")) {
        if (["localhost", "127.0.0.1"].includes(location.hostname)) self.FIREBASE_APPCHECK_DEBUG_TOKEN = true; // prints a token to register for local testing
        // Fraud Defense (reCAPTCHA Enterprise) by default; set APP_CHECK_PROVIDER = "v3" in firebase-config.js for a classic v3 key.
        const provider = CFG.APP_CHECK_PROVIDER === "v3" ? new ReCaptchaV3Provider(siteKey) : new ReCaptchaEnterpriseProvider(siteKey);
        try { initializeAppCheck(app, { provider, isTokenAutoRefreshEnabled: true }); }
        catch (ex) { console.warn("App Check not started", ex); }
    }
    const auth = getAuth(app);
    const db = getFirestore(app);
    window.__fin = { auth, db };

    onAuthStateChanged(auth, user => {
        S.unsub.forEach(u => u()); S.unsub = [];
        S.bills = []; S.payments = []; S.income = []; S.profiles = {}; S.loaded = {}; S.edit = {}; S.tourStarted = false;
        const email = user && user.email ? user.email.toLowerCase() : "";
        const key = email.endsWith("@" + LOGIN_DOMAIN) ? email.split("@")[0] : null;
        if (!user || !PEOPLE[key]) {
            if (user) {
                signOut(auth);
                $("#login-error").textContent = `Signed in as ${email}, but that is not one of the finance accounts. ` +
                    `In Firebase the users must be ${Object.keys(PEOPLE).map(k => k + "@" + LOGIN_DOMAIN).join(" and ")}.`;
            }
            S.me = null;
            $("#app-view").hidden = true;
            $("#login-view").hidden = false;
            return;
        }
        S.me = key;
        $("#login-view").hidden = true;
        $("#app-view").hidden = false;
        $("#who-name").textContent = PEOPLE[key].name;
        $("#who-state").textContent = PEOPLE[key].state;
        const pn = PEOPLE[partnerOf(key)].name;
        document.querySelectorAll('[data-tab="send"]').forEach(b => { b.textContent = `Send to ${pn}`; });
        document.querySelectorAll('[data-tab="partner"]').forEach(b => { b.textContent = `${pn}'s month`; });
        listen(db);
        render();
    });

    $("#login-form").addEventListener("submit", async e => {
        e.preventDefault();
        const err = $("#login-error"); err.textContent = "";
        const typed = $("#login-user").value.trim().toLowerCase();
        // Accept either the short username (matthew) or the full login email.
        const email = typed.includes("@") ? typed : `${typed}@${LOGIN_DOMAIN}`;
        const pass = $("#login-pass").value.trim(); // ignore accidental spaces at either end
        try {
            await setPersistence(auth, browserLocalPersistence);
            await signInWithEmailAndPassword(auth, email, pass);
            $("#login-pass").value = "";
        } catch (ex) {
            const code = (ex && ex.code) || "unknown";
            const messages = {
                "auth/invalid-credential": `Wrong username or password (tried ${email}).`,
                "auth/invalid-login-credentials": `Wrong username or password (tried ${email}).`,
                "auth/wrong-password": "Wrong password.",
                "auth/user-not-found": `No account called ${email} exists in Firebase.`,
                "auth/invalid-email": `"${email}" is not a valid login. Type just your username, e.g. matthew.`,
                "auth/too-many-requests": "Too many attempts. Wait a few minutes and try again.",
                "auth/operation-not-allowed": "Email/Password sign-in is not turned on in Firebase (Authentication > Sign-in method).",
                "auth/user-disabled": "This account is disabled in Firebase.",
                "auth/network-request-failed": "Could not reach Firebase. Check your connection or any ad blocker.",
                "auth/unauthorized-domain": `This address (${location.hostname}) is not in Firebase Authentication > Settings > Authorized domains.`,
                "auth/api-key-not-valid.-please-pass-a-valid-api-key.": "The API key in firebase-config.js is wrong or restricted."
            };
            err.textContent = messages[code] || `Sign-in failed: ${code}`;
            console.error("Sign-in failed", ex);
        }
    });

    $("#logout").addEventListener("click", () => { if (confirm("Sign out on this device? You'll need your password to get back in.")) signOut(auth); });

    S.fb = {
        add: (col, data) => addDoc(collection(db, col), { ...data, owner: S.me, createdAt: serverTimestamp() }),
        update: (col, id, data) => updateDoc(doc(db, col, id), { ...data, owner: S.me }),
        remove: (col, id) => deleteDoc(doc(db, col, id)),
        setProfile: data => setDoc(doc(db, "profiles", S.me), { ...data, owner: S.me }, { merge: true }),
        setBalance: (amount, date) => setDoc(doc(db, "profiles", S.me),
            { startBalance: round2(amount), balanceDate: date, balanceSetAt: serverTimestamp(), owner: S.me }, { merge: true }),
        // Everything this person owns: their bills, income, money out (incl. transfers they sent) and profile.
        mine: () => ({
            profile: S.profiles[S.me] || null,
            bills: S.bills.filter(r => r.owner === S.me),
            payments: S.payments.filter(r => r.owner === S.me),
            income: S.income.filter(r => r.owner === S.me)
        }),
        resetMine: async () => {
            const m = S.fb.mine();
            const refs = [...["bills", "payments", "income"].flatMap(c => m[c].map(r => doc(db, c, r.id))), doc(db, "profiles", S.me)];
            for (let i = 0; i < refs.length; i += 400) {
                const b = writeBatch(db);
                refs.slice(i, i + 400).forEach(r => b.delete(r));
                await b.commit();
            }
            return refs.length - 1;
        },
        restoreMine: async (backup) => {
            const revive = v => (v && typeof v === "object" && "__ts" in v) ? Timestamp.fromMillis(v.__ts)
                : (v && typeof v === "object" && !Array.isArray(v)) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)])) : v;
            await S.fb.resetMine();
            const writes = [];
            ["bills", "payments", "income"].forEach(c => (backup[c] || []).forEach(r => {
                const { id, ...rest } = r;
                writes.push([doc(db, c, id), { ...revive(rest), owner: S.me }]);
            }));
            if (backup.profile) { const { id, ...rest } = backup.profile; writes.push([doc(db, "profiles", S.me), { ...revive(rest), owner: S.me }]); }
            for (let i = 0; i < writes.length; i += 400) {
                const b = writeBatch(db);
                writes.slice(i, i + 400).forEach(([ref, d]) => b.set(ref, d));
                await b.commit();
            }
            return writes.length;
        },
        changePassword: async (current, next) => {
            const user = auth.currentUser;
            await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, current));
            await updatePassword(user, next);
        }
    };
}

function listen(db) {
    const sub = (name, setter) => S.unsub.push(onSnapshot(collection(db, name),
        snap => { setter(snap.docs.map(d => ({ id: d.id, ...d.data() }))); render(true); },
        err => toast("Could not load " + name + ": " + err.code)));
    sub("bills", v => S.bills = v);
    sub("payments", v => S.payments = v);
    sub("income", v => S.income = v);
    sub("profiles", v => { S.profiles = Object.fromEntries(v.map(p => [p.id, p])); S.loaded.profiles = true; });
}

// ---------- Shared UI ----------
const rate = owner => {
    const p = S.profiles[owner];
    return p && typeof p.taxRate === "number" ? p.taxRate : PEOPLE[owner].defaultTaxRate;
};
const NAMES = Object.fromEntries(Object.entries(PEOPLE).map(([k, p]) => [k, p.name]));
const partnerOf = key => Object.keys(PEOPLE).find(k => k !== key);
// Money sent between the two of you is stored once (by the sender) and shows up as income for the receiver.
const data = () => ({ bills: S.bills, payments: S.payments, income: [...S.income, ...transferIncome(S.payments, NAMES)] });
const summaryFor = (owner, y = S.y, m = S.m) => monthSummary(data(), owner, y, m, rate(owner), new Date());
const hasBalance = owner => { const p = S.profiles[owner]; return !!(p && typeof p.startBalance === "number"); };
// Balance today plus where it should be at the end of this calendar month.
function balanceFor(owner) {
    const b = bankBalance(data(), owner, S.profiles[owner], new Date());
    if (!b) return null;
    const t = new Date();
    return { ...b, ...projectedMonthEnd(b.now, monthSummary(data(), owner, t.getFullYear(), t.getMonth(), rate(owner), t)) };
}

function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove("show"), 3200);
}

function scanBar(kind, label) {
    const sc = S.edit.scan && S.edit.scan.kind === kind ? S.edit.scan : null;
    const msg = sc ? sc.msg : "Take a photo, or pick a screenshot or PDF. The form fills itself in for you to check.";
    return `<div class="scan-bar wide">
        <input type="file" accept="image/*,application/pdf" data-scan="${kind}" hidden>
        <button type="button" class="btn scan-btn" data-act="scan" data-kind="${kind}" ${sc && sc.busy ? "disabled" : ""}>${sc && sc.busy ? "Reading..." : label}</button>
        <span class="scan-status ${sc && sc.error ? "error" : sc && sc.values ? "good" : "muted"} small" role="status">${esc(msg)}</span>
    </div>`;
}

const catOptions = sel => CATEGORIES.filter(c => !c.auto || c.id === sel).map(c => `<option value="${c.id}" ${c.id === sel ? "selected" : ""}>${esc(c.label)}</option>`).join("");
const freqOptions = sel => Object.entries(FREQUENCIES).map(([k, f]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${f.label}</option>`).join("");
// Card fee for PayPal: the person's own numbers from Settings, else the default.
const cardFee = owner => { const p = S.profiles[owner] || {};
    return { pct: typeof p.cardPct === "number" ? p.cardPct : PAYPAL_FEES.card.pct, fixed: typeof p.cardFixed === "number" ? p.cardFixed : PAYPAL_FEES.card.fixed }; };
const feeLabel = (k, f, owner) => k === "card" ? `Card (${cardFee(owner).pct}% + $${cardFee(owner).fixed.toFixed(2)})` : f.label;
const amt = v => (v === undefined || v === null || v === "" ? "" : Number(v).toFixed(2));
const signClass = n => (n < 0 ? "neg" : "pos");

// Highlights the current tab. On phones the less-used tabs live in the More menu.
function markTab(tab) {
    document.querySelectorAll("[data-tab]").forEach(x => {
        x.classList.toggle("active", x.dataset.tab === tab);
        x.dataset.tab === tab ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current");
    });
    $("#more-btn").classList.toggle("active", !!$(`#more-menu [data-tab="${tab}"]`));
    document.body.dataset.view = tab;
}
function goTab(tab) {
    S.tab = tab; S.edit = {}; S.formOpen = false;
    markTab(tab);
    render();
    if (!isTourOpen()) window.scrollTo(0, 0);
}
document.querySelectorAll("[data-tab]").forEach(b => b.addEventListener("click", () => { $("#more-menu").close(); goTab(b.dataset.tab); }));
$("#more-btn").addEventListener("click", () => $("#more-menu").showModal());
$("#more-menu").addEventListener("click", e => { if (["more-menu", "more-close"].includes(e.target.id) || e.target.closest("[data-more]")) $("#more-menu").close(); });
document.querySelectorAll("[data-more]").forEach(b => b.addEventListener("click", () => $(b.dataset.more).click()));

function runTour() {
    if (!S.me || isTourOpen()) return;
    const partner = partnerOf(S.me);
    startTour({
        me: S.me, partner, meInfo: PEOPLE[S.me], partnerInfo: PEOPLE[partner], taxRate: rate(S.me), goTab,
        onFinish: () => { if (!(S.profiles[S.me] || {}).tourDone) S.fb.setProfile({ tourDone: true }).catch(() => {}); }
    });
}
$("#tour-btn").addEventListener("click", runTour);
$("#month-prev").addEventListener("click", () => { [S.y, S.m] = addMonths(S.y, S.m, -1); render(); });
$("#month-next").addEventListener("click", () => { [S.y, S.m] = addMonths(S.y, S.m, 1); render(); });
$("#month-today").addEventListener("click", () => { const d = new Date(); S.y = d.getFullYear(); S.m = d.getMonth(); render(); });

// fromData = true when triggered by live database updates; skip then if someone is typing in a form.
function render(fromData = false) {
    if (!S.me) return;
    $("#month-label").innerHTML = `${MONTHS[S.m].slice(0, 3)}<span class="wide-only">${MONTHS[S.m].slice(3)}</span> ${S.y}`;
    const t0 = new Date();
    document.body.classList.toggle("other-month", S.y !== t0.getFullYear() || S.m !== t0.getMonth());
    const a = document.activeElement;
    if (fromData && a && a.closest && a.closest("#main form")) return;
    const firstRun = S.loaded.profiles && !hasBalance(S.me);
    document.querySelector(".tabs").hidden = firstRun;
    document.body.classList.toggle("first-run", !!firstRun);
    document.querySelector(".month-nav").style.display = firstRun ? "none" : "";
    $("#tour-btn").hidden = firstRun;
    const fn = firstRun ? welcome : ({ overview, bills, income: incomeView, spending, send: sendView, partner: partnerView, joint, settings }[S.tab] || overview);
    const typed = fromData ? keepTyped() : null;
    $("#main").innerHTML = S.loaded.profiles ? fn() : `<p class="muted">Loading...</p>`;
    if (typed) typed();
    wire();
    // First time in (right after the bank balance question): show the guided tour once.
    const prof = S.profiles[S.me];
    if (!firstRun && S.loaded.profiles && prof && !prof.tourDone && !S.tourStarted) {
        S.tourStarted = true;
        setTimeout(runTour, 400);
    }
}

// A live update redraws the page. Hold on to anything typed in a form so it isn't lost.
function keepTyped() {
    const vals = [...document.querySelectorAll("#main form[id]")].flatMap(f => [...f.elements].filter(e => e.name)
        .filter(e => e.type === "checkbox" ? e.checked !== e.defaultChecked : e.tagName === "SELECT"
            ? [...e.options].some(o => o.selected !== o.defaultSelected) && e.value !== e.options[0].value : e.value !== e.defaultValue)
        .map(e => [f.id, e.name, e.type === "checkbox" ? e.checked : e.value]));
    return () => vals.forEach(([id, name, v]) => {
        const e = document.getElementById(id)?.elements[name]; if (!e) return;
        if (e.type === "checkbox") e.checked = v; else e.value = v;
    });
}

// Phones: the add forms start folded behind a button so your list comes first.
// On bigger screens the stylesheet shows the form as normal.
const FOLDS = { "bill-form": ["Add a bill", "Scan a bill"], "income-form": ["Add earnings", "Scan pay stub"],
    "payment-form": ["Log money out", "Scan receipt"], "send-form": ["Record a transfer", "Scan receipt"] };
function foldForms() {
    for (const [id, [add, scan]] of Object.entries(FOLDS)) {
        const f = document.getElementById(id); if (!f) continue;
        const open = S.formOpen || isTourOpen() || Object.keys(S.edit).length > 0;
        const bar = document.createElement("div");
        bar.className = "fold-bar";
        bar.innerHTML = open ? (Object.keys(S.edit).length ? "" : `<button type="button" class="btn ghost small" data-fold="close">Close</button>`)
            : `<button type="button" class="btn primary" data-fold="open">${add}</button><button type="button" class="btn" data-fold="scan">${scan}</button>`;
        const card = f.closest(".card");
        card.classList.toggle("folded", !open);
        card.prepend(bar);
        bar.addEventListener("click", e => {
            const b = e.target.closest("[data-fold]"); if (!b) return;
            if (b.dataset.fold === "scan") return f.querySelector('[data-act="scan"]').click();
            S.formOpen = b.dataset.fold === "open"; render();
        });
    }
}

// Phones: one button shows or hides the small print under the totals.
function explainButton() {
    const grids = [...document.querySelectorAll("#main .grid.cards")].filter(g => g.querySelector(".sub:not(.keep)"));
    if (!grids.length) return;
    const b = document.createElement("button");
    const label = () => { b.textContent = document.body.classList.contains("explain") ? "Hide the details" : "How are these worked out?"; };
    b.type = "button"; b.className = "explain-btn"; label();
    b.addEventListener("click", () => { document.body.classList.toggle("explain"); label(); });
    grids[grids.length - 1].after(b);
}

// ---------- Views ----------
function welcome() {
    const me = PEOPLE[S.me];
    return `
    <section class="card welcome">
        <h1>Welcome, ${esc(me.name)}</h1>
        <p>One quick thing before you start: how much money is in your bank account right now?</p>
        <p class="muted small">This is your starting point. From here, everything you enter as earned adds to it and everything you log as money out (including bills you mark paid) comes off it, so the tracker always knows roughly what you have. Use your checking account balance, or add up all your accounts if you prefer. You can correct it any time in Settings.</p>
        <form id="balance-form" class="form-grid">
            <label>Current balance ($)<input name="amount" type="number" step="0.01" inputmode="decimal" required placeholder="e.g. 1250.00" autofocus></label>
            <label>As of<input name="date" type="date" required value="${iso(new Date())}" max="${iso(new Date())}"></label>
            <div class="actions wide"><button class="btn primary" type="submit">Save and continue</button></div>
        </form>
    </section>`;
}

function balanceCard(owner) {
    const b = balanceFor(owner);
    if (!b) return "";
    return `
        <div class="card stat balance">
            <span class="k">Bank balance now (estimate)</span>
            <span class="v ${signClass(b.now)}">${money(b.now)}</span>
            <span class="sub">Started at ${money(b.start)} on ${fmtDate(b.since)}, + ${money(b.incomeSince)} earned - ${money(b.outSince)} spent since</span>
        </div>
        <div class="card stat balance">
            <span class="k">Balance at end of ${MONTHS[new Date().getMonth()]}</span>
            <span class="v ${signClass(b.end)}">${money(b.end)}</span>
            <span class="sub">+ ${money(b.moreIncome)} still to earn - ${money(b.billsLeft)} unpaid bills - ${money(b.moreSpending)} usual spending</span>
        </div>`;
}

function statCards(s) {
    const label = { past: "Final", current: "Estimate", future: "Estimate" }[s.status];
    return `
    <div class="grid cards" data-tour="stats">
        <div class="card stat">
            <span class="k">Needed at start of month</span>
            <span class="v">${money(s.startNeeded)}</span>
            <span class="sub">Bills ${money(s.billsTotal)} (1st-15th ${money(s.firstHalf)}, 16th-end ${money(s.secondHalf)}) + usual spending ${money(s.categoryAverages.avgNonBill)}</span>
        </div>
        <div class="card stat">
            <span class="k">End of month (${label})</span>
            <span class="v ${signClass(s.endEstimate)}">${money(s.endEstimate)}</span>
            <span class="sub">Income ${money(s.incomeEstimate)} - bills ${money(s.billsTotal)} - other spending ${money(s.variableEstimate)}</span>
        </div>
        <div class="card stat">
            <span class="k">Money in this month</span>
            <span class="v">${money(s.incomeActual)}</span>
            <span class="sub">Avg ${money(s.avgWeekly)}/week (${s.weeksWithEntries} of last 8 weeks entered) = ~${money(s.estMonthlyIncome)}/month${s.transfersIn ? `. Includes ${money(s.transfersIn)} from ${esc(NAMES[partnerOf(s.owner)])}` : ""}</span>
        </div>
        <div class="card stat">
            <span class="k">Money out this month</span>
            <span class="v">${money(s.outActual)}</span>
            <span class="sub">Unpaid bills left: ${money(s.billsUnpaid)}${s.transfersOut ? `. Includes ${money(s.transfersOut)} sent to ${esc(NAMES[partnerOf(s.owner)])} (${money(s.transferFees)} in fees)` : ""}</span>
        </div>
    </div>`;
}

function remindersBlock(owner) {
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const soon = [];
    for (let k = 0; k < 2; k++) {
        const [yy, mm] = addMonths(today.getFullYear(), today.getMonth(), k);
        monthSummary(data(), owner, yy, mm, rate(owner), new Date()).due
            .filter(x => !x.paid && x.date <= addDays(today, 7))
            .forEach(x => soon.push(x));
    }
    const missing = missingIncomeWeeks(S.income, owner, new Date(), 4);
    const mine = owner === S.me, nm = esc(NAMES[owner]);
    if (!soon.length && !missing.length) return `<div class="card ok" data-tour="reminders">${mine ? "All caught up" : `${nm} is all caught up`}: no bills due in the next 7 days and earnings are entered for the last 4 weeks.</div>`;
    return `<div class="card reminders" data-tour="reminders"><h3>${mine ? "Reminders" : `${nm}'s reminders`}</h3><ul>
        ${soon.map(x => `<li class="${x.date < today ? "late" : ""}"><strong>${esc(x.bill.name)}</strong> ${money(x.total)} ${x.date < today ? "was due" : "due"} ${fmtDate(x.date)}</li>`).join("")}
        ${missing.map(w => `<li>${mine ? "Enter your earnings" : "No earnings entered yet"} for the week of ${fmtDate(w)} - ${fmtDate(addDays(w, 6))}</li>`).join("")}
    </ul></div>`;
}

function dueTable(s, canEdit) {
    if (!s.due.length) return `<p class="muted">No bills due this month. Add them on the Bills tab.</p>`;
    return `<table class="tbl t-row t-due"><thead><tr><th>Due</th><th>Bill</th><th>Category</th><th class="r">Amount</th><th>Status</th>${canEdit ? "<th></th>" : ""}</tr></thead><tbody>
    ${s.due.map(x => `<tr class="${x.paid ? "paid" : ""}">
        <td>${fmtDate(x.date)}</td><td>${esc(x.bill.name)}${x.bill.taxable ? ' <span class="tag">+tax</span>' : ""}</td>
        <td>${esc(catLabel(x.bill.category))}</td><td class="r">${money(x.total)}</td>
        <td>${x.paid ? '<span class="tag ok">Paid</span>' : '<span class="tag warn">Unpaid</span>'}</td>
        ${canEdit ? `<td>${x.paid ? "" : `<button class="btn small" data-act="markpaid" data-id="${x.bill.id}" data-date="${iso(x.date)}">Mark paid</button>`}</td>` : ""}
    </tr>`).join("")}
    </tbody><tfoot><tr><td colspan="3">Total</td><td class="r">${money(s.billsTotal)}</td><td colspan="${canEdit ? 2 : 1}"></td></tr></tfoot></table>`;
}

function categoryTable(owner, s) {
    const budget = {};
    S.bills.filter(b => b.owner === owner && b.active !== false)
        .forEach(b => { budget[b.category] = round2((budget[b.category] || 0) + monthlyEquivalent(b, rate(owner))); });
    const thisMonth = {};
    s.payments.forEach(p => { thisMonth[p.category] = round2((thisMonth[p.category] || 0) + Number(p.total)); });
    const avg = s.categoryAverages.byCat;
    const cats = CATEGORIES.filter(c => budget[c.id] || avg[c.id] || thisMonth[c.id]);
    if (!cats.length) return `<p class="muted">Nothing yet. Add bills and log money out to see averages.</p>`;
    return `<table class="tbl t-keep"><thead><tr><th>Category</th><th class="r">Bills (monthly)</th><th class="r">3-month average</th><th class="r">This month</th></tr></thead><tbody>
        ${cats.map(c => `<tr><td>${esc(c.label)}</td><td class="r">${money(budget[c.id] || 0)}</td><td class="r">${money(avg[c.id] || 0)}</td><td class="r">${money(thisMonth[c.id] || 0)}</td></tr>`).join("")}
    </tbody><tfoot><tr><td>Total</td><td class="r">${money(sum(Object.values(budget)))}</td><td class="r">${money(sum(Object.values(avg)))}</td><td class="r">${money(sum(Object.values(thisMonth)))}</td></tr></tfoot></table>`;
}

function overview() {
    const s = summaryFor(S.me);
    return `
    ${remindersBlock(S.me)}
    <div class="grid cards" data-tour="balance">${balanceCard(S.me)}</div>
    ${statCards(s)}
    <section class="card" data-tour="due"><h2>Bills due in ${MONTHS[S.m]}</h2>${dueTable(s, true)}</section>
    <section class="card"><h2>Spending by category</h2>${categoryTable(S.me, s)}</section>`;
}

function bills() {
    const editing = S.edit.bill ? S.bills.find(b => b.id === S.edit.bill) : null;
    const e = editing || (S.edit.scan && S.edit.scan.kind === "bill" ? S.edit.scan.values : null);
    const mine = S.bills.filter(b => b.owner === S.me).sort((a, b) => a.name.localeCompare(b.name));
    const r = rate(S.me);
    const monthlyTotal = sum(mine.filter(b => b.active !== false).map(b => monthlyEquivalent(b, r)));
    return `
    <section class="card">
        <h2>${editing ? "Edit bill" : "Add a bill"}</h2>
        <form id="bill-form" class="form-grid">
            ${editing ? "" : scanBar("bill", "Scan bill or invoice")}
            <label>Name<input name="name" required maxlength="60" value="${esc(e?.name)}" placeholder="e.g. Rent, Electric, Progressive"></label>
            <label>Category<select name="category" data-taxdefault>${catOptions(e?.category || "rent")}</select></label>
            <label>Amount (before tax)<input name="amount" type="number" step="0.01" min="0" required value="${amt(e?.amount)}"></label>
            <label>How often<select name="frequency">${freqOptions(e?.frequency || "monthly")}</select></label>
            <label>Next due date<input name="anchorDate" type="date" required value="${esc(e?.anchorDate || iso(new Date()))}"></label>
            <label class="check"><input name="taxable" type="checkbox" ${e?.taxable ? "checked" : ""}> Add ${PEOPLE[S.me].stateCode} sales tax (${r}%)</label>
            <label class="wide">Notes<input name="notes" maxlength="200" value="${esc(e?.notes)}" placeholder="Account number hint, autopay, etc. (optional)"></label>
            <div class="actions wide">
                <button class="btn primary" type="submit">${editing ? "Save changes" : "Add bill"}</button>
                ${e ? `<button class="btn ghost" type="button" data-act="cancel">${editing ? "Cancel" : "Clear"}</button>` : ""}
            </div>
        </form>
    </section>
    <section class="card">
        <h2>My bills <span class="muted small">~${money(monthlyTotal)} per month</span></h2>
        ${mine.length ? `<table class="tbl tbl-wide t-row t-bills"><thead><tr><th>Bill</th><th>Category</th><th>Repeats</th><th class="r">Amount</th><th class="r">Per month</th><th>Reminder</th><th></th></tr></thead><tbody>
        ${mine.map(b => `<tr class="${b.active === false ? "off" : ""}">
            <td>${esc(b.name)}${b.taxable ? ' <span class="tag">+tax</span>' : ""}${b.notes ? `<div class="muted small">${esc(b.notes)}</div>` : ""}</td>
            <td>${esc(catLabel(b.category))}</td>
            <td>${FREQUENCIES[b.frequency]?.label || ""}<div class="muted small">next ${fmtDate(b.anchorDate)}</div></td>
            <td class="r">${money(withTax(b.amount, b.taxable, r))}</td>
            <td class="r ${b.frequency === "monthly" ? "" : "differs"}">${money(monthlyEquivalent(b, r))}</td>
            <td><a class="btn small ghost" target="_blank" rel="noopener" href="${esc(billCalLink(b))}"><span>Add to <span class="wide-only">Google </span>Calendar</span></a></td>
            <td><div class="row-actions">
                <button class="btn small" data-act="edit-bill" data-id="${b.id}">Edit</button>
                <button class="btn small ghost" data-act="toggle-bill" data-id="${b.id}">${b.active === false ? "Resume" : "Pause"}</button>
                <button class="btn small danger" data-act="del" data-col="bills" data-id="${b.id}">Delete</button>
            </div></td></tr>`).join("")}
        </tbody></table>` : `<p class="muted">No bills yet. Start with rent, utilities, car and renters insurance, phone and internet.</p>`}
    </section>`;
}

function incomeView() {
    const editing = S.edit.income ? S.income.find(i => i.id === S.edit.income) : null;
    const e = editing || (S.edit.scan && S.edit.scan.kind === "paystub" ? S.edit.scan.values : null);
    const stats = weeklyIncomeStats(S.income, S.me, new Date());
    const missing = missingIncomeWeeks(S.income, S.me, new Date(), 8);
    const rows = data().income.filter(i => i.owner === S.me && inMonth(i.date, S.y, S.m)).sort((a, b) => b.date.localeCompare(a.date));
    return `
    <div class="grid cards">
        <div class="card stat"><span class="k">Average per week</span><span class="v">${money(stats.avgWeekly)}</span><span class="sub">Based on ${stats.weeksWithEntries} of the last 8 weeks</span></div>
        <div class="card stat"><span class="k">Estimated per month</span><span class="v">${money(stats.estMonthly)}</span><span class="sub">Average week x 52 / 12</span></div>
        <div class="card stat"><span class="k">Entered in ${MONTHS[S.m]}</span><span class="v">${money(sum(rows.map(r => r.amount)))}</span><span class="sub">${rows.length} entr${rows.length === 1 ? "y" : "ies"}</span></div>
    </div>
    ${missing.length ? `<div class="card reminders"><h3>Weeks with no earnings entered</h3><p>${missing.map(w => `<button class="btn small ghost" data-act="fill-week" data-date="${iso(addDays(w, 4))}">Week of ${fmtDate(w)}</button>`).join(" ")}</p><p class="muted small">If you had no income that week, enter 0 so it stops showing here.</p></div>` : ""}
    <section class="card">
        <h2>${editing ? "Edit earnings" : "Enter this week's earnings"}</h2>
        <form id="income-form" class="form-grid">
            ${editing ? "" : scanBar("paystub", "Scan pay stub")}
            <label>Pay date<input name="date" type="date" required value="${esc(e?.date || S.edit.prefillDate || iso(new Date()))}"></label>
            <label>Amount received (take-home)<input name="amount" type="number" step="0.01" min="0" required value="${amt(e?.amount)}"></label>
            <label>Source<input name="source" maxlength="60" value="${esc(e?.source)}" placeholder="Job, side work, etc."></label>
            <label>Note<input name="note" maxlength="200" value="${esc(e?.note)}"></label>
            <div class="actions wide">
                <button class="btn primary" type="submit">${editing ? "Save changes" : "Add earnings"}</button>
                ${e ? `<button class="btn ghost" type="button" data-act="cancel">${editing ? "Cancel" : "Clear"}</button>` : ""}
            </div>
        </form>
    </section>
    <section class="card"><h2>Earnings in ${MONTHS[S.m]} ${S.y}</h2>
        ${rows.length ? `<table class="tbl t-row t-income"><thead><tr><th>Date</th><th>Week of</th><th>Source</th><th class="r">Amount</th><th></th></tr></thead><tbody>
        ${rows.map(i => `<tr><td>${fmtDate(i.date)}</td><td>${fmtDate(mondayOf(parse(i.date)))}</td><td>${esc(i.source) || '<span class="phone-only">Earnings</span>'}${i.note ? `<div class="muted small">${esc(i.note)}</div>` : ""}</td><td class="r">${money(i.amount)}</td>
            <td>${i.transfer ? `<span class="tag">from ${esc(NAMES[i.fromOwner])}</span>` : `<div class="row-actions"><button class="btn small" data-act="edit-income" data-id="${i.id}">Edit</button><button class="btn small danger" data-act="del" data-col="income" data-id="${i.id}">Delete</button></div>`}</td></tr>`).join("")}
        </tbody></table>` : `<p class="muted">No earnings entered for this month yet.</p>`}
    </section>`;
}

function spending() {
    const editing = S.edit.payment ? S.payments.find(p => p.id === S.edit.payment) : null;
    const e = editing || (S.edit.scan && S.edit.scan.kind === "receipt" ? S.edit.scan.values : null);
    const r = rate(S.me);
    const rows = S.payments.filter(p => p.owner === S.me && inMonth(p.date, S.y, S.m)).sort((a, b) => b.date.localeCompare(a.date));
    const cat = e?.category || "groceries";
    return `
    <section class="card">
        <h2>${editing ? "Edit entry" : "Log money out"}</h2>
        <form id="payment-form" class="form-grid">
            ${editing ? "" : scanBar("receipt", "Scan receipt")}
            <label>Date<input name="date" type="date" required value="${esc(e?.date || iso(new Date()))}"></label>
            <label>What<input name="name" required maxlength="60" value="${esc(e?.name)}" placeholder="e.g. HEB groceries, Shell fuel"></label>
            <label>Category<select name="category" data-taxdefault>${catOptions(cat)}</select></label>
            <label>Amount (before tax)<input name="amount" type="number" step="0.01" min="0" required value="${amt(e?.amount)}"></label>
            <label class="check"><input name="taxable" type="checkbox" ${(e ? e.taxable : false) ? "checked" : ""}> Add ${PEOPLE[S.me].stateCode} sales tax (${r}%)</label>
            <label>Note<input name="note" maxlength="200" value="${esc(e?.note)}"></label>
            <p class="muted small wide">Groceries are tax-free in both Texas and Pennsylvania, and fuel prices already include tax. Tick the tax box only when the amount you typed is before tax.</p>
            <div class="actions wide">
                <button class="btn primary" type="submit">${editing ? "Save changes" : "Add"}</button>
                ${e ? `<button class="btn ghost" type="button" data-act="cancel">${editing ? "Cancel" : "Clear"}</button>` : ""}
            </div>
        </form>
    </section>
    <section class="card"><h2>Money out in ${MONTHS[S.m]} ${S.y} <span class="muted small">${money(sum(rows.map(p => p.total)))}</span></h2>
        ${rows.length ? `<table class="tbl t-row t-out"><thead><tr><th>Date</th><th>What</th><th>Category</th><th class="r">Before tax</th><th class="r">Total</th><th></th></tr></thead><tbody>
        ${rows.map(p => `<tr><td>${fmtDate(p.date)}</td><td>${esc(p.name)}${p.billId ? ' <span class="tag">bill</span>' : ""}${p.toOwner && p.fee ? ` <span class="tag warn">${money(p.fee)} fee</span>` : ""}${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ""}</td><td>${esc(catLabel(p.category))}</td>
            <td class="r ${p.taxable ? "taxed" : ""}">${money(p.amount)}</td><td class="r">${money(p.total)}</td>
            <td><div class="row-actions">${p.toOwner ? "" : `<button class="btn small" data-act="edit-payment" data-id="${p.id}">Edit</button>`}<button class="btn small danger" data-act="del" data-col="payments" data-id="${p.id}">Delete</button></div></td></tr>`).join("")}
        </tbody></table>` : `<p class="muted">Nothing logged for this month yet.</p>`}
    </section>`;
}

function joint() {
    const owners = Object.keys(PEOPLE);
    const sums = Object.fromEntries(owners.map(o => [o, summaryFor(o)]));
    const add = k => round2(owners.reduce((a, o) => a + sums[o][k], 0)
        - (["incomeActual", "incomeEstimate", "outActual"].includes(k) ? internal : 0));
    // Money one of you sent the other is not new income or spending for the two of you together; only the fee is lost.
    const internal = round2(owners.reduce((a, o) => a + sums[o].transfersIn, 0));
    const rowsDef = [
        ["Needed at start of month", "startNeeded"], ["Bills this month", "billsTotal"], ["Bills still unpaid", "billsUnpaid"],
        ["Money in (entered)", "incomeActual"], ["Income estimate", "incomeEstimate"], ["Money out (logged)", "outActual"],
        ["End of month estimate", "endEstimate"]
    ];
    const perCat = {};
    owners.forEach(o => sums[o].payments.forEach(p => {
        perCat[p.category] = perCat[p.category] || {}; perCat[p.category][o] = round2((perCat[p.category][o] || 0) + Number(p.total));
    }));
    // 6 month history, combined
    const hist = [];
    for (let k = 5; k >= 0; k--) {
        const [yy, mm] = addMonths(S.y, S.m, -k);
        const inc = owners.reduce((a, o) => a + sum(S.income.filter(i => i.owner === o && inMonth(i.date, yy, mm)).map(i => i.amount)), 0);
        const monthPays = S.payments.filter(p => inMonth(p.date, yy, mm));
        const out = sum(monthPays.map(p => p.total)) - sum(monthPays.filter(p => p.toOwner).map(p => p.received || 0));
        hist.push({ label: MONTHS[mm].slice(0, 3), inc: round2(inc), out: round2(out) });
    }
    const max = Math.max(1, ...hist.map(h => Math.max(h.inc, h.out)));
    const total = add("endEstimate");
    const bal = Object.fromEntries(owners.map(o => [o, balanceFor(o)]));
    const balSum = k => round2(owners.reduce((a, o) => a + (bal[o] ? bal[o][k] : 0), 0));
    const missing = owners.filter(o => !bal[o]).map(o => PEOPLE[o].name);
    const balRow = (label, k) => `<tr><td>${label}</td>${owners.map(o => `<td class="r ${bal[o] ? signClass(bal[o][k]) : "muted"}">${bal[o] ? money(bal[o][k]) : "Not set yet"}</td>`).join("")}<td class="r strong">${money(balSum(k))}</td></tr>`;
    return `
    <div class="grid cards" data-tour="joint">
        <div class="card stat balance"><span class="k">Together: in the bank now</span><span class="v ${signClass(balSum("now"))}">${money(balSum("now"))}</span>${missing.length ? `<span class="sub keep">${esc(missing.join(" and "))} hasn't entered a starting balance yet</span>` : ""}</div>
        <div class="card stat balance"><span class="k">Together: at end of ${MONTHS[new Date().getMonth()]}</span><span class="v ${signClass(balSum("end"))}">${money(balSum("end"))}</span></div>
    </div>
    <div class="grid cards">
        <div class="card stat"><span class="k">Together: needed at start of month</span><span class="v">${money(add("startNeeded"))}</span></div>
        <div class="card stat"><span class="k">Together: money in this month</span><span class="v">${money(add("incomeActual"))}</span><span class="sub">Estimate ${money(add("incomeEstimate"))}</span></div>
        <div class="card stat"><span class="k">Together: money out this month</span><span class="v">${money(add("outActual"))}</span><span class="sub">Bills ${money(add("billsTotal"))}</span></div>
        <div class="card stat"><span class="k">Together: end of month</span><span class="v ${signClass(total)}">${money(total)}</span></div>
    </div>
    <section class="card"><h2>Side by side - ${MONTHS[S.m]} ${S.y}</h2>
        <table class="tbl t-keep"><thead><tr><th></th>${owners.map(o => `<th class="r">${esc(PEOPLE[o].name)} <span class="muted small">${PEOPLE[o].stateCode}</span></th>`).join("")}<th class="r">Combined</th></tr></thead><tbody>
        ${rowsDef.map(([label, k]) => `<tr><td>${label}</td>${owners.map(o => `<td class="r ${k === "endEstimate" ? signClass(sums[o][k]) : ""}">${money(sums[o][k])}</td>`).join("")}<td class="r strong">${money(add(k))}</td></tr>`).join("")}
        ${balRow("Bank balance now", "now")}${balRow(`Bank balance at end of ${MONTHS[new Date().getMonth()]}`, "end")}
        </tbody></table>
        ${internal ? `<p class="muted small">Combined money in and out leave out the ${money(internal)} you sent each other this month, so it isn't counted twice. Only the PayPal fees count as money out.</p>` : ""}
    </section>
    <section class="card"><h2>Money out by category</h2>
        ${Object.keys(perCat).length ? `<table class="tbl t-keep"><thead><tr><th>Category</th>${owners.map(o => `<th class="r">${esc(PEOPLE[o].name)}</th>`).join("")}<th class="r">Combined</th></tr></thead><tbody>
        ${CATEGORIES.filter(c => perCat[c.id]).map(c => `<tr><td>${esc(c.id === "transfer" ? "Sent to each other (Combined = PayPal fees only)" : c.label)}</td>${owners.map(o => `<td class="r">${money(perCat[c.id][o] || 0)}</td>`).join("")}<td class="r strong">${money(c.id === "transfer"
            ? sum(owners.flatMap(o => sums[o].payments.filter(p => p.toOwner).map(p => Number(p.fee) || 0)))
            : sum(owners.map(o => perCat[c.id][o] || 0)))}</td></tr>`).join("")}
        </tbody></table>` : `<p class="muted">Nothing logged yet this month.</p>`}
    </section>
    <section class="card"><h2>Last 6 months together</h2>
        <div class="bars">${hist.map(h => `<div class="bar-group" title="${h.label}: in ${money(h.inc)}, out ${money(h.out)}">
            <div class="bar-pair"><div class="bar in" style="height:${(h.inc / max) * 100}%"></div><div class="bar out" style="height:${(h.out / max) * 100}%"></div></div>
            <span class="bar-label">${h.label}</span></div>`).join("")}</div>
        <p class="legend"><span class="dot in"></span>Money in <span class="dot out"></span>Money out</p>
    </section>
    ${owners.map(o => `<section class="card"><h2>${esc(PEOPLE[o].name)}'s bills in ${MONTHS[S.m]}</h2>${dueTable(sums[o], false)}</section>`).join("")}`;
}

function sendView() {
    const o = partnerOf(S.me), pn = esc(NAMES[o]);
    const mine = S.profiles[S.me] || {}, theirs = S.profiles[o] || {};
    const method = PAYPAL_FEES[mine.feeMethod] ? mine.feeMethod : "bank";
    const scanned = S.edit.scan && S.edit.scan.kind === "transfer" ? S.edit.scan.values : null;
    const m0 = scanned && PAYPAL_FEES[scanned.method] ? scanned.method : method;
    const paidBy = (scanned ? scanned.feePaidBy : mine.feePaidBy) === "partner" ? "partner" : "me";
    const sent = S.payments.filter(p => p.owner === S.me && p.toOwner && inMonth(p.date, S.y, S.m));
    const got = S.payments.filter(p => p.owner === o && p.toOwner === S.me && inMonth(p.date, S.y, S.m));
    const monthKey = `${S.y}-${String(S.m + 1).padStart(2, "0")}-`;
    const monthFees = feesBorneBy(S.payments, S.me, monthKey);
    const yearFees = feesBorneBy(S.payments, S.me, S.y + "-");
    const rows = [...sent, ...got].sort((a, b) => b.date.localeCompare(a.date));
    return `
    <div class="grid cards">
        <div class="card stat"><span class="k">Sent to ${pn} in ${MONTHS[S.m]}</span><span class="v">${money(sum(sent.map(p => p.received)))}</span><span class="sub">${money(sum(sent.map(p => p.total)))} left your account</span></div>
        <div class="card stat"><span class="k">PayPal fees you paid in ${MONTHS[S.m]}</span><span class="v ${monthFees ? "neg" : ""}">${money(monthFees)}</span><span class="sub">${money(yearFees)} in fees so far in ${S.y}, counting fees taken from money you received</span></div>
        <div class="card stat"><span class="k">Received from ${pn} in ${MONTHS[S.m]}</span><span class="v">${money(sum(got.map(p => p.received)))}</span></div>
    </div>
    <section class="card"><h2>Send money to ${pn}</h2>
        <form id="send-form" class="form-grid" ${scanned ? 'data-scanned="1"' : ""}>
            ${scanBar("transfer", "Scan PayPal receipt")}
            <label>Amount to send ($)<input name="amount" type="number" step="0.01" min="0.01" inputmode="decimal" required placeholder="e.g. 200.00" value="${amt(scanned?.amount)}"></label>
            <label>Paying with<select name="method">${Object.entries(PAYPAL_FEES).map(([k, f]) => `<option value="${k}" ${k === m0 ? "selected" : ""}>${feeLabel(k, f, S.me)}</option>`).join("")}</select></label>
            <label>PayPal fee ($)<input name="fee" type="number" step="0.01" min="0" inputmode="decimal" value="${scanned ? amt(scanned.fee) : "0.00"}"></label>
            <label>Who pays the fee<select name="feePaidBy">
                <option value="me" ${paidBy === "me" ? "selected" : ""}>Me (added on top)</option>
                <option value="partner" ${paidBy === "partner" ? "selected" : ""}>${pn} (taken from what they get)</option></select></label>
            <label>Date sent<input name="date" type="date" required value="${esc(scanned?.date || iso(new Date()))}"></label>
            <label>Note<input name="note" maxlength="200" placeholder="e.g. Half of the internet bill" value="${esc(scanned?.note || "")}"></label>
            <div class="send-summary wide" id="send-summary" role="status"></div>
            <div class="actions wide">
                ${theirs.paypalMe ? `<a class="btn" id="paypal-link" target="_blank" rel="noopener noreferrer" href="https://paypal.me/${encodeURIComponent(theirs.paypalMe)}">Open PayPal to pay ${pn}</a>` : ""}
                <button class="btn primary" type="submit">Record transfer</button>
                ${scanned ? `<button class="btn ghost" type="button" data-act="cancel">Clear</button>` : ""}
            </div>
            <p class="muted small wide">This page can't move money by itself. ${theirs.paypalMe
                ? `Press "Open PayPal" to send it there with the amount filled in, then come back and press Record transfer.`
                : `Send it in PayPal first, then press Record transfer here. If ${pn} adds their PayPal.me name in Settings, this page can open PayPal with the amount filled in.`}
                It shows on ${pn}'s side as money in straight away. Choose "Friends and Family" in PayPal; paying from your bank or PayPal balance is free.</p>
        </form>
    </section>
    <section class="card"><h2>Money between you in ${MONTHS[S.m]} ${S.y}</h2>
        ${rows.length ? `<table class="tbl t-row t-send"><thead><tr><th>Date</th><th>Direction</th><th class="r">Left sender</th><th class="r">Fee</th><th class="r">Received</th><th></th></tr></thead><tbody>
        ${rows.map(p => `<tr><td>${fmtDate(p.date)}</td>
            <td>${p.owner === S.me ? `You to ${pn}` : `${pn} to you`}${p.note ? `<div class="muted small">${esc(p.note)}</div>` : ""}</td>
            <td class="r">${money(p.total)}</td><td class="r ${p.fee ? "neg" : ""}">${money(p.fee || 0)}<div class="muted small">${p.fee ? `paid by ${(p.feePaidBy === "partner") === (p.owner === S.me) ? pn : "you"}` : ""}</div></td>
            <td class="r">${money(p.received)}</td>
            <td>${p.owner === S.me ? `<div class="row-actions"><button class="btn small danger" data-act="del" data-col="payments" data-id="${p.id}">Delete</button></div>` : ""}</td></tr>`).join("")}
        </tbody></table>` : `<p class="muted">No money sent between you this month.</p>`}
    </section>`;
}

function partnerView() {
    const o = partnerOf(S.me), n = esc(NAMES[o]);
    const s = summaryFor(o);
    const pays = s.payments.slice().sort((a, b) => b.date.localeCompare(a.date));
    return `
    <div class="card viewing small">Viewing ${n}'s month (${esc(PEOPLE[o].state)}). Only ${n} can change it.</div>
    ${remindersBlock(o)}
    ${hasBalance(o) ? `<div class="grid cards">${balanceCard(o)}</div>` : `<div class="card muted">${n} hasn't entered a starting bank balance yet. It's asked for the first time ${n} signs in.</div>`}
    ${statCards(s)}
    <section class="card"><h2>${n}'s bills due in ${MONTHS[S.m]}</h2>${dueTable(s, false)}</section>
    <section class="card"><h2>${n}'s spending by category</h2>${categoryTable(o, s)}</section>
    <section class="card"><h2>${n}'s money out in ${MONTHS[S.m]} ${S.y}</h2>
        ${pays.length ? `<table class="tbl t-row t-seen"><thead><tr><th>Date</th><th>What</th><th>Category</th><th class="r">Total</th></tr></thead><tbody>
        ${pays.map(p => `<tr><td>${fmtDate(p.date)}</td><td>${esc(p.name)}${p.billId ? ' <span class="tag">bill</span>' : ""}${p.toOwner && p.fee ? ` <span class="tag warn">${money(p.fee)} fee</span>` : ""}</td><td>${esc(catLabel(p.category))}</td><td class="r">${money(p.total)}</td></tr>`).join("")}
        </tbody></table>` : `<p class="muted">Nothing logged this month.</p>`}
    </section>`;
}

function settings() {
    const me = PEOPLE[S.me];
    const pr = S.profiles[S.me] || {};
    const weekday = pr.reminderDay ?? 0;
    const days = ["Sunday","Monday","Tuesday","Wednesday","Thursday","Friday","Saturday"];
    return `
    <section class="card" data-tour="settings-balance"><h2>Bank balance</h2>
        ${(() => { const b = balanceFor(S.me); return b ? `<p>Estimated balance now: <strong class="${signClass(b.now)}">${money(b.now)}</strong> <span class="muted small">(started at ${money(b.start)} on ${fmtDate(b.since)})</span></p>` : ""; })()}
        <p class="muted small">If this drifts from what your bank app shows (a purchase you forgot to log, interest, a refund), enter your real balance here. It becomes the new starting point and nothing you've logged is deleted.</p>
        <form id="balance-form" class="form-grid">
            <label>Real balance right now ($)<input name="amount" type="number" step="0.01" inputmode="decimal" required></label>
            <label>As of<input name="date" type="date" required value="${iso(new Date())}" max="${iso(new Date())}"></label>
            <div class="actions"><button class="btn primary" type="submit">Update balance</button></div>
        </form>
    </section>
    <section class="card"><h2>PayPal</h2>
        <form id="paypal-form" class="form-grid">
            <label>Your PayPal.me name (optional)<input name="paypalMe" maxlength="20" autocapitalize="none" spellcheck="false" value="${esc((S.profiles[S.me] || {}).paypalMe || "")}" placeholder="e.g. MatthewRall"></label>
            <label>I usually pay with<select name="feeMethod">${Object.entries(PAYPAL_FEES).map(([k, f]) => `<option value="${k}" ${k === ((S.profiles[S.me] || {}).feeMethod || "bank") ? "selected" : ""}>${feeLabel(k, f, S.me)}</option>`).join("")}</select></label>
            <label>Card fee: percent (%)<input name="cardPct" type="number" step="0.01" min="0" max="10" inputmode="decimal" value="${cardFee(S.me).pct}"></label>
            <label>Card fee: fixed part ($)<input name="cardFixed" type="number" step="0.01" min="0" max="5" inputmode="decimal" value="${cardFee(S.me).fixed.toFixed(2)}"></label>
            <div class="actions"><button class="btn primary" type="submit">Save</button></div>
            <p class="muted small wide">If PayPal ever charges a different card fee, change the two card fee boxes so the fee fills in correctly. Your PayPal.me name is the part after paypal.me/ in your PayPal link. With it, ${esc(NAMES[partnerOf(S.me)])}'s "Send" tab can open PayPal with your name and the amount already filled in.</p>
        </form>
    </section>
    <section class="card"><h2>Sales tax</h2>
        <form id="tax-form" class="form-grid">
            <label>${esc(me.state)} sales tax rate (%)<input name="taxRate" type="number" step="0.01" min="0" max="20" value="${rate(S.me)}"></label>
            <div class="actions"><button class="btn primary" type="submit">Save</button></div>
            <p class="muted small wide">${S.me === "matthew"
                ? "Texas: 6.25% state + up to 2% local = 8.25% in Austin and most cities."
                : "Pennsylvania: 6% state. Use 7% in Allegheny County (Pittsburgh) or 8% in Philadelphia."}
                Used when you tick "Add sales tax" on a bill or purchase.</p>
        </form>
    </section>
    <section class="card"><h2>Calendar reminders</h2>
        <form id="reminder-form" class="form-grid">
            <label>Remind me to enter earnings every<select name="reminderDay">${days.map((d, i) => `<option value="${i}" ${i === weekday ? "selected" : ""}>${d}</option>`).join("")}</select></label>
            <div class="actions"><button class="btn primary" type="submit">Save</button></div>
        </form>
        <p><a class="btn" target="_blank" rel="noopener" href="${esc(incomeCalLink(weekday))}">Add weekly earnings reminder to Google Calendar</a></p>
        <p><button class="btn" data-act="ics">Download all my reminders (.ics)</button></p>
        <p class="muted small">The .ics file holds every one of your bills (repeating on its due date, with an alert the day before) plus the weekly earnings reminder. Open it on your phone or import it in Google Calendar under Settings &gt; Import. Re-download it after adding new bills. Each bill also has its own "Add to Google Calendar" button on the Bills tab.</p>
    </section>
    <section class="card danger-zone"><h2>Backup and reset</h2>
        <p class="muted small">A backup is a file with all of your own data: bills, earnings, money out, transfers you sent, your starting balance and settings. ${esc(NAMES[partnerOf(S.me)])}'s data is never touched.</p>
        <div class="actions wrap">
            <button class="btn" type="button" data-act="backup">Download backup</button>
            <input type="file" accept="application/json,.json" id="restore-file" hidden>
            <button class="btn" type="button" data-act="restore">Restore from backup</button>
        </div>
        <p class="muted small">Restoring replaces everything you have now with what is in the backup file.</p>
        <form id="reset-form" class="form-grid">
            <label>Type DELETE to remove all of your data<input name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="DELETE"></label>
            <div class="actions"><button class="btn danger" type="submit">Delete all my data</button></div>
            <p class="muted small wide">This can't be undone without a backup. Next time you sign in you'll be asked for your bank balance again, like the first time.</p>
        </form>
    </section>
    <section class="card"><h2>Change password</h2>
        <form id="pw-form" class="form-grid">
            <label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
            <label>New password (12+ characters)<input name="next" type="password" autocomplete="new-password" minlength="12" required></label>
            <div class="actions"><button class="btn primary" type="submit">Change password</button></div>
        </form>
    </section>`;
}

// ---------- Calendar helpers ----------
function billCalLink(b) {
    return googleCalendarLink({
        title: `Pay ${b.name} (${money(withTax(b.amount, b.taxable, rate(b.owner)))})`,
        date: b.anchorDate, frequency: b.frequency,
        details: `${catLabel(b.category)} bill. Mark it paid at ${PAGE_URL}`
    });
}
function nextWeekday(day) {
    const d = new Date(); d.setHours(0, 0, 0, 0);
    while (d.getDay() !== Number(day)) d.setDate(d.getDate() + 1);
    return iso(d);
}
function incomeCalLink(day) {
    return googleCalendarLink({ title: "Enter this week's earnings", date: nextWeekday(day), frequency: "weekly", details: `Log what you earned this week at ${PAGE_URL}` });
}
function downloadBackup() {
    const flat = v => (v && typeof v.toMillis === "function") ? { __ts: v.toMillis() }
        : (v && typeof v === "object" && !Array.isArray(v)) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, flat(x)])) : v;
    const m = S.fb.mine();
    const backup = { app: "mdr-finance", version: 1, owner: S.me, exportedAt: new Date().toISOString(),
        profile: flat(m.profile), bills: m.bills.map(flat), payments: m.payments.map(flat), income: m.income.map(flat) };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `finance-backup-${S.me}-${iso(new Date())}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    toast(`Backup downloaded: ${m.bills.length} bills, ${m.income.length} earnings, ${m.payments.length} money out`);
}

function downloadIcs() {
    const pr = S.profiles[S.me] || {};
    const events = S.bills.filter(b => b.owner === S.me && b.active !== false).map(b => ({
        uid: "bill-" + b.id, title: `Pay ${b.name} (${money(withTax(b.amount, b.taxable, rate(S.me)))})`,
        date: b.anchorDate, frequency: b.frequency, details: `Mark it paid at ${PAGE_URL}`
    }));
    events.push({ uid: "income-" + S.me, title: "Enter this week's earnings", date: nextWeekday(pr.reminderDay ?? 0), frequency: "weekly", details: PAGE_URL, alarm: "-PT0M" });
    const blob = new Blob([buildIcs(events)], { type: "text/calendar" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = "finance-reminders.ics"; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// ---------- Events ----------
const formData = f => Object.fromEntries(new FormData(f).entries());
const run = async (p, ok) => { try { await p; if (ok) toast(ok); } catch (ex) { toast("Could not save: " + (ex.code || ex.message)); } };

// Give every table cell its column name, so on narrow screens each row can show as a card.
function labelTables() {
    document.querySelectorAll("#main table.tbl").forEach(t => {
        const heads = [...t.querySelectorAll("thead th")].map(th => th.textContent.trim());
        t.querySelectorAll("tbody tr, tfoot tr").forEach(tr => {
            let i = 0;
            [...tr.children].forEach((td, idx) => {
                const foot = tr.parentElement.tagName === "TFOOT";
                td.dataset.label = foot && idx === 0 ? "" : (heads[i] || "");
                i += td.colSpan || 1;
                td.innerHTML = `<div class="cell">${td.innerHTML}</div>`;
            });
        });
    });
}

function wire() {
    labelTables();
    foldForms();
    explainButton();

    // Highlight the fields the scanner filled in
    const sc = S.edit.scan;
    if (sc && sc.filled) {
        const form = document.querySelector("#main form");
        sc.filled.forEach(k => { const el = form && form.elements[k]; if (el && el.classList && el.type !== "checkbox") el.classList.add("filled"); });
    }
    const sf = document.getElementById("send-form");
    if (sf) {
        const o = partnerOf(S.me), theirs = S.profiles[o] || {};
        const update = (fromFee, keep = false) => {
            const a = Number(sf.amount.value) || 0;
            if (keep) { /* scanned values: show them exactly as read */ }
            else if (!fromFee) { const cf = cardFee(S.me); const fee = paypalFee(a, sf.method.value, cf.pct, cf.fixed); if (fee !== null) sf.fee.value = fee.toFixed(2); }
            else if (sf.method.value !== "custom") sf.method.value = "custom";
            const x = transferSplit(a, sf.fee.value, sf.feePaidBy.value);
            $("#send-summary").innerHTML = a > 0
                ? `<strong>${money(x.total)}</strong> leaves your account, <strong>${esc(NAMES[o])} gets ${money(x.received)}</strong>, PayPal keeps <strong class="${x.fee ? "neg" : ""}">${money(x.fee)}</strong>.`
                : "Type an amount to see what it costs.";
            const link = document.getElementById("paypal-link");
            if (link && theirs.paypalMe) link.href = `https://paypal.me/${encodeURIComponent(theirs.paypalMe)}${a > 0 ? "/" + a.toFixed(2) : ""}`;
        };
        sf.amount.addEventListener("input", () => update(false));
        sf.method.addEventListener("change", () => update(false));
        sf.feePaidBy.addEventListener("change", () => update(false));
        sf.fee.addEventListener("input", () => update(true));
        update(false, sf.dataset.scanned === "1");
    }

    document.querySelectorAll("input[data-scan]").forEach(inp => inp.addEventListener("change", async () => {
        const file = inp.files && inp.files[0];
        if (!file) return;
        const kind = inp.dataset.scan;
        S.edit = { scan: { kind, busy: true, msg: "Reading your document, this takes a few seconds..." } };
        render();
        try {
            const r = await scanDocument({ app: S.app, kind, file, modelName: CFG.AI_MODEL || "gemini-3.5-flash-lite",
                rate: rate(S.me), stateName: PEOPLE[S.me].state, today: iso(new Date()), card: cardFee(S.me) });
            const values = r.values || null;
            const toWho = r.recipient ? ` to ${r.recipient}` : "";
            if (r.switchTo === "transfer") {
                goTab("send");
                S.edit = { scan: { kind: "transfer", values, filled: Object.keys(values), msg: `This is a PayPal transfer${toWho}, not a store receipt, so it goes here. Check the highlighted fields, then press Record transfer.` } };
            } else {
                S.edit = { scan: { kind, values, filled: values ? Object.keys(values) : [], error: !r.ok,
                    msg: !r.ok ? r.message : kind === "transfer" ? `Filled in from your PayPal receipt${toWho}. Check the highlighted fields, then press Record transfer.`
                        : "Filled in from your photo. Check the highlighted fields, then press Add." } };
            }
        } catch (ex) {
            S.edit = { scan: { kind, msg: ex.message || "Scanning failed.", error: true } };
        }
        render();
        // Bring the filled-in form into view (the Send tab has summary cards above it on phones).
        const filledForm = document.querySelector("#main .filled")?.closest("form");
        if (filledForm) filledForm.scrollIntoView({ block: "start", behavior: "smooth" });
    }));
    document.querySelectorAll("select[data-taxdefault]").forEach(sel => sel.addEventListener("change", () => {
        const box = sel.form.querySelector('input[name="taxable"]');
        const cat = CATEGORIES.find(c => c.id === sel.value);
        if (box && cat) box.checked = cat.tax;
    }));

    const on = (id, fn) => { const f = document.getElementById(id); if (f) f.addEventListener("submit", e => { e.preventDefault(); fn(formData(f), f); }); };

    on("bill-form", async (d, f) => {
        const rec = { name: d.name.trim(), category: d.category, amount: round2(d.amount), frequency: d.frequency,
            anchorDate: d.anchorDate, taxable: !!f.taxable.checked, notes: (d.notes || "").trim() };
        const id = S.edit.bill; S.edit = {}; S.formOpen = false;
        await run(id ? S.fb.update("bills", id, rec) : S.fb.add("bills", { ...rec, active: true }), id ? "Bill updated" : "Bill added");
        f.reset(); render();
    });
    on("income-form", async (d, f) => {
        const rec = { date: d.date, amount: round2(d.amount), source: (d.source || "").trim(), note: (d.note || "").trim() };
        const id = S.edit.income; S.edit = {}; S.formOpen = false;
        await run(id ? S.fb.update("income", id, rec) : S.fb.add("income", rec), "Earnings saved");
        f.reset(); render();
    });
    on("payment-form", async (d, f) => {
        const r = rate(S.me); const taxable = !!f.taxable.checked;
        const rec = { date: d.date, name: d.name.trim(), category: d.category, amount: round2(d.amount), taxable,
            taxRate: taxable ? r : 0, total: withTax(d.amount, taxable, r), note: (d.note || "").trim() };
        const id = S.edit.payment; S.edit = {}; S.formOpen = false;
        await run(id ? S.fb.update("payments", id, rec) : S.fb.add("payments", { ...rec, billId: null }), "Saved");
        f.reset(); render();
    });
    on("balance-form", async (d, f) => {
        const value = Number(d.amount);
        if (!isFinite(value)) return toast("Enter a number, e.g. 1250.00");
        await run(S.fb.setBalance(value, d.date), "Balance saved");
        f.reset(); S.tab = "overview";
        markTab("overview");
        render();
    });
    on("paypal-form", d => {
        const name = String(d.paypalMe || "").trim().replace(/^.*paypal\.me\//i, "").replace(/[^A-Za-z0-9]/g, "").slice(0, 20);
        const pct = Number(d.cardPct), fixed = Number(d.cardFixed);
        return run(S.fb.setProfile({ paypalMe: name, feeMethod: PAYPAL_FEES[d.feeMethod] ? d.feeMethod : "bank",
            cardPct: isFinite(pct) && pct >= 0 ? round2(pct) : PAYPAL_FEES.card.pct,
            cardFixed: isFinite(fixed) && fixed >= 0 ? round2(fixed) : PAYPAL_FEES.card.fixed }), "PayPal settings saved");
    });
    on("send-form", async (d, f) => {
        const o = partnerOf(S.me);
        const split = transferSplit(d.amount, d.fee, d.feePaidBy);
        if (!(split.total > 0)) return toast("Enter an amount to send");
        await run(S.fb.add("payments", {
            date: d.date, name: `PayPal to ${NAMES[o]}`, category: "transfer", amount: round2(d.amount), taxable: false, taxRate: 0,
            total: split.total, fee: split.fee, feePaidBy: d.feePaidBy === "partner" ? "partner" : "me", received: split.received,
            toOwner: o, method: "PayPal", note: (d.note || "").trim(), billId: null, paidOn: d.date
        }), `Recorded ${money(split.received)} to ${NAMES[o]}`);
        S.edit = {}; S.formOpen = false;   // clear scanned values so the same transfer can't be recorded twice by accident
        S.profiles[S.me] = { ...(S.profiles[S.me] || {}), feeMethod: d.method, feePaidBy: d.feePaidBy };
        S.fb.setProfile({ feeMethod: d.method, feePaidBy: d.feePaidBy }).catch(() => {});
        render();
    });
    on("reset-form", async (d, f) => {
        if (String(d.confirm || "").trim().toUpperCase() !== "DELETE") return toast('Type DELETE in the box first');
        try { const n = await S.fb.resetMine(); f.reset(); S.tab = "overview"; S.edit = {};
            markTab("overview");
            toast(`Deleted ${n} entries and your starting balance`); render(); }
        catch (ex) { toast("Could not delete: " + (ex.code || ex.message)); }
    });
    const rf = document.getElementById("restore-file");
    if (rf) rf.addEventListener("change", async () => {
        const file = rf.files && rf.files[0]; if (!file) return;
        let backup;
        try { backup = JSON.parse(await file.text()); } catch { return toast("That file isn't a finance backup"); }
        if (!backup || backup.app !== "mdr-finance") return toast("That file isn't a finance backup");
        if (backup.owner !== S.me) return toast(`That backup belongs to ${NAMES[backup.owner] || backup.owner}. Sign in as them to restore it.`);
        try { const n = await S.fb.restoreMine(backup); toast(`Restored ${n} items from the backup of ${fmtDate(iso(new Date(backup.exportedAt)))}`); render(); }
        catch (ex) { toast("Could not restore: " + (ex.code || ex.message)); }
    });
    on("tax-form", d => run(S.fb.setProfile({ taxRate: round2(d.taxRate) }), "Tax rate saved"));
    on("reminder-form", d => run(S.fb.setProfile({ reminderDay: Number(d.reminderDay) }), "Saved"));
    on("pw-form", async (d, f) => {
        try { await S.fb.changePassword(d.current.trim(), d.next.trim()); f.reset(); toast("Password changed"); }
        catch (ex) { toast(ex.code === "auth/invalid-credential" || ex.code === "auth/wrong-password" ? "Current password is wrong" : "Could not change password: " + ex.code); }
    });

    document.querySelectorAll("[data-act]").forEach(btn => btn.addEventListener("click", async () => {
        const { act, id, col, date } = btn.dataset;
        if (act === "markpaid") {
            const b = S.bills.find(x => x.id === id); const r = rate(S.me);
            await run(S.fb.add("payments", { date, name: b.name, category: b.category, amount: b.amount, taxable: !!b.taxable,
                taxRate: b.taxable ? r : 0, total: withTax(b.amount, b.taxable, r), note: "", billId: b.id,
                paidOn: iso(new Date()) }), `${b.name} marked paid`);   // paidOn = the day money actually left the account
        } else if (act === "del") {
            if (btn.dataset.armed !== "1") {            // first tap arms the button, second tap deletes (no browser pop-up)
                btn.dataset.armed = "1"; const label = btn.textContent; btn.textContent = "Tap again to delete"; btn.classList.add("armed");
                setTimeout(() => { if (btn.isConnected) { btn.dataset.armed = ""; btn.textContent = label; btn.classList.remove("armed"); } }, 4000);
                return;
            }
            await run(S.fb.remove(col, id), "Deleted");
        } else if (act === "edit-bill") { S.edit = { bill: id }; render(); window.scrollTo(0, 0); }
        else if (act === "edit-income") { S.edit = { income: id }; render(); window.scrollTo(0, 0); }
        else if (act === "edit-payment") { S.edit = { payment: id }; render(); window.scrollTo(0, 0); }
        else if (act === "toggle-bill") {
            const b = S.bills.find(x => x.id === id);
            await run(S.fb.update("bills", id, { active: b.active === false }), b.active === false ? "Bill resumed" : "Bill paused");
        }
        else if (act === "fill-week") { S.edit = { prefillDate: date }; render(); document.querySelector('#income-form input[name="amount"]').focus(); }
        else if (act === "cancel") { S.edit = {}; S.formOpen = false; render(); }
        else if (act === "scan") { const inp = btn.parentElement.querySelector("input[data-scan]"); inp.value = ""; inp.click(); }
        else if (act === "ics") downloadIcs();
        else if (act === "backup") downloadBackup();
        else if (act === "restore") { const f = document.getElementById("restore-file"); f.value = ""; f.click(); }
    }));
}
