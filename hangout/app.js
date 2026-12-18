import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
    getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged, setPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
    getFirestore, collection, doc, getDoc, updateDoc, onSnapshot, serverTimestamp, writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
// Same Firebase project and the same two logins as the money tracker.
import { firebaseConfig, LOGIN_DOMAIN, PEOPLE } from "./money/firebase-config.js?v=20261218b";
import { PACKS, DECK } from "./questions.js?v=20261218b";

// ---------- Words you might want to change ----------
const PLAN_KINDS = { visit: "Visit", hangout: "Hangout", special: "Special day" };
const LISTS = { bucket: "Bucket list", watch: "Watchlist" };
const TITLES = { home: "Hangout", questions: "Questions", plans: "Plans", memories: "Memories", money: "Money" };

// ---------- Helpers ----------
const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = n => String(n).padStart(2, "0");
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parse = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
const today = () => iso(new Date());
const daysUntil = s => Math.round((parse(s) - parse(today())) / 864e5);
const niceDate = s => parse(s).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const money = n => Number(n || 0).toLocaleString("en-US", { style: "currency", currency: "USD" });
const when = n => n === 0 ? "Today" : n === 1 ? "Tomorrow" : n > 1 ? `In ${n} days` : n === -1 ? "Yesterday" : `${-n} days ago`;
const millis = t => t && t.toMillis ? t.toMillis() : 0;
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

const COLS = ["answerStatus", "questions", "plans", "lists", "memories", "goals", "goalEntries", "replies", "notes"];
const fresh = () => ({
    me: null, tab: "home", data: Object.fromEntries(COLS.map(c => [c, []])), loaded: new Set(), denied: false,
    pack: "all", later: [], answers: {}, saving: new Set(), editing: null, picked: {}, newSince: 0, photo: null, photos: {}, show: 10, qshow: 10, unsub: []
});
let S = fresh();
let db, auth, installPrompt = null;
const other = () => Object.keys(PEOPLE).find(k => k !== S.me);
const nameOf = k => k === S.me ? "You" : (PEOPLE[k] ? PEOPLE[k].name : k);

function toast(msg) {
    const t = $("#toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), 3000);
}

// ---------- Sign in ----------
const app = initializeApp(firebaseConfig);
auth = getAuth(app);
db = getFirestore(app);

onAuthStateChanged(auth, user => {
    S.unsub.forEach(u => u());
    S = fresh();
    const email = (user && user.email || "").toLowerCase();
    const key = email.endsWith("@" + LOGIN_DOMAIN) ? email.split("@")[0] : null;
    if (!PEOPLE[key]) {
        $("#app-view").hidden = true; $("#login-view").hidden = false; $("#main").innerHTML = "";
        return;
    }
    S.me = key;
    S.newSince = lastLook();
    $("#login-view").hidden = true; $("#app-view").hidden = false;
    const mine = S;
    for (const c of COLS) {
        S.unsub.push(onSnapshot(collection(db, c), snap => {
            if (S !== mine) return;
            S.data[c] = snap.docs.map(d => ({ ...d.data(), id: d.id }));
            S.loaded.add(c);
            render();
        }, err => { console.error(c, err); if (S === mine) { S.denied = true; render(); } }));
    }
    render();
});

$("#login-form").addEventListener("submit", async e => {
    e.preventDefault();
    const err = $("#login-error"); err.textContent = "";
    const typed = $("#login-user").value.trim().toLowerCase();
    const email = typed.includes("@") ? typed : `${typed}@${LOGIN_DOMAIN}`;
    try {
        // Stay signed in on this device until Sign out is pressed.
        await setPersistence(auth, browserLocalPersistence);
        await signInWithEmailAndPassword(auth, email, $("#login-pass").value.trim());
        $("#login-pass").value = "";
    } catch (ex) {
        console.error(ex);
        err.textContent = {
            "auth/too-many-requests": "Too many tries. Wait a few minutes and try again.",
            "auth/network-request-failed": "No connection. Check your internet and try again."
        }[ex.code] || (/credential|password|user|email/.test(ex.code || "") ? "Wrong username or password." : `Sign-in failed (${ex.code || ex.message}).`);
    }
});
$("#logout").addEventListener("click", () => { if (confirm("Sign out on this device? You'll need your password to get back in.")) signOut(auth); });
addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; if (S.me) render(); });

// ---------- Saving ----------
const ref = (c, id) => id ? doc(db, c, id) : doc(collection(db, c));
const rec = d => ({ ...d, owner: S.me, createdAt: serverTimestamp() });
async function attempt(work, ok) {
    try { await work(); if (ok) toast(ok); return true; }
    catch (ex) { console.error(ex); toast(ex.code === "permission-denied" ? "The database refused that. Are the latest rules published?" : "Could not save. Check your connection and try again."); return false; }
}
async function add(c, d) { const b = writeBatch(db); b.set(ref(c), rec(d)); await b.commit(); }
async function removeDocs(refs) { const b = writeBatch(db); refs.forEach(r => b.delete(r)); await b.commit(); }

// ---------- Questions ----------
// Each question has up to two status records: one per person, "answered" or "skipped".
function questionState() {
    const st = {};
    for (const a of S.data.answerStatus) (st[a.qid] ||= {})[a.owner] = a;
    const custom = [...S.data.questions].sort((a, b) => millis(a.createdAt) - millis(b.createdAt))
        .map(q => ({ id: "c-" + q.id, text: q.text, pack: "custom", packName: `Asked by ${q.owner === S.me ? "you" : nameOf(q.owner)}` }));
    const all = [...custom, ...DECK].map(q => {
        const s = st[q.id] || {}, mine = s[S.me], theirs = s[other()];
        const skipped = !!((mine && mine.skipped) || (theirs && theirs.skipped));
        return { ...q, mine, theirs, skipped, done: !!(mine && theirs && !skipped) };
    });
    const open = all.filter(q => !q.skipped && !q.mine);
    const waiting = open.filter(q => q.theirs); // the other person has answered, you have not
    const inPack = q => S.pack === "all" || q.pack === S.pack;
    const rank = q => (q.theirs ? 0 : q.pack === "custom" ? 1 : 2) + 10 * (S.later.indexOf(q.id) + 1);
    const current = open.filter(inPack).sort((a, b) => rank(a) - rank(b))[0];
    return {
        all, current, waiting,
        done: all.filter(q => q.done).sort((a, b) => lastTouched(b) - lastTouched(a)),
        sent: all.filter(q => q.mine && !q.theirs && !q.skipped),
        skipped: all.filter(q => q.skipped)
    };
}
const repliesFor = qid => S.data.replies.filter(r => r.qid === qid).sort((a, b) => (millis(a.createdAt) || Infinity) - (millis(b.createdAt) || Infinity) || 0);
const lastTouched = q => Math.max(millis(q.mine.createdAt), millis(q.theirs.createdAt), ...repliesFor(q.id).map(r => millis(r.createdAt))) || Date.now();

// "New since you last looked" is remembered on each device.
const lookKey = () => `hangout-look-${S.me}`;
function lastLook() { try { return Number(localStorage.getItem(lookKey())) || 0; } catch { return 0; } }
function looked() { try { localStorage.setItem(lookKey(), Date.now()); } catch { /* storage blocked: everything just stays new */ } }
function newsFor(q) {
    const out = q.done.filter(x => millis(x.theirs.createdAt) > S.newSince && millis(x.theirs.createdAt) > millis(x.mine.createdAt)).map(x => ["answered", x]);
    const replied = q.done.filter(x => repliesFor(x.id).some(r => r.owner !== S.me && millis(r.createdAt) > S.newSince));
    return [...out, ...replied.map(x => ["replied on", x])];
}

// "Would you rather A or B?" becomes two buttons, so you can pick yours and guess theirs.
function choices(q) {
    if (q.pack !== "fun") return null;
    const two = q.text.replace(/^Would you rather /, "").replace(/\?$/, "").split(" or ");
    return two.length === 2 ? two.map(t => t[0].toUpperCase() + t.slice(1)) : null;
}

// Answers are fetched one at a time, only once the database will allow it.
function answerData(id, owner, status) {
    const key = `${id}_${owner}`, stamp = millis(status.updatedAt), have = S.answers[key];
    if ((!have || have.stamp !== stamp) && !S.saving.has(id)) {
        const mine = S;
        S.answers[key] = { ...have, stamp };
        getDoc(ref("answers", key))
            .then(d => { mine.answers[key] = d.exists() ? { ...d.data(), stamp } : { stamp, text: "(no answer found)" }; })
            .catch(ex => { console.error(ex); mine.answers[key] = { stamp, text: "Could not load this answer. Reopen the app to try again." }; })
            .finally(() => { if (S === mine) render(); });
    }
    return S.answers[key] || {};
}
const answerOf = (q, owner) => answerData(q.id, owner, owner === S.me ? q.mine : q.theirs);
const isPick = v => v === 0 || v === 1;
function answerBox(q, owner) {
    const a = answerOf(q, owner), ch = choices(q);
    if (!ch || !isPick(a.pick)) return `<div class="answer"><b>${esc(nameOf(owner))}</b><p class="text">${esc(a.text === undefined ? "Loading..." : a.text)}</p></div>`;
    let guess = "";
    if (isPick(a.guess)) {
        const real = q.done ? answerOf(q, owner === S.me ? other() : S.me).pick : undefined;
        guess = `<p class="small muted">${owner === S.me ? "You guessed" : "Guessed"}: ${esc(ch[a.guess])}${isPick(real) ? `. <strong class="${real === a.guess ? "right" : ""}">${real === a.guess ? "Right!" : "Not this time"}</strong>` : ""}</p>`;
    }
    return `<div class="answer"><b>${esc(nameOf(owner))}</b><p class="text">${esc(ch[a.pick])}</p>${a.why ? `<p class="text">${esc(a.why)}</p>` : ""}${guess}</div>`;
}

function pickRow(q, name, legend, ch, chosen) {
    return `<fieldset><legend>${legend}</legend>${ch.map((c, i) => `<label class="pick"><input type="radio" name="${name}" value="${i}" data-keep="${name}${i}-${esc(q.id)}" ${chosen === i ? "checked" : ""} required><span>${esc(c)}</span></label>`).join("")}</fieldset>`;
}
function answerForm(q, a = {}) {
    const ch = choices(q), editing = a.text !== undefined, p = esc(PEOPLE[other()].name);
    return `<form data-form="answer" data-qid="${esc(q.id)}">
        ${ch ? `${pickRow(q, "pick", "Your pick", ch, a.pick)}${pickRow(q, "guess", `What will ${p} pick?`, ch, a.guess)}
        <label>Why? (optional)<input name="why" data-keep="w-${esc(q.id)}" maxlength="1000" value="${esc(a.why)}"></label>`
        : `<label>Your answer<textarea name="text" data-keep="a-${esc(q.id)}" maxlength="4000" required>${esc(a.text)}</textarea></label>`}
        <button class="btn primary">${editing ? "Save changes" : "Save answer"}</button>
    </form>`;
}

const REACTIONS = ["\u{1F602}", "\u2764\uFE0F", "\u{1F62E}", "\u{1F44D}"];
const REACTION_NAMES = ["laughing", "heart", "surprised", "thumbs up"];
function repliesBlock(q) {
    return `${repliesFor(q.id).map(r => `<div class="item reply"><p class="grow text"><strong class="small">${esc(nameOf(r.owner))}</strong> ${esc(r.text)}</p>${r.owner === S.me ? `<button class="link quiet" data-act="del" data-col="replies" data-id="${r.id}" aria-label="Delete your reply">Delete</button>` : ""}</div>`).join("")}
    <div class="row">${REACTIONS.map((r, i) => `<button class="btn ghost react" data-act="react" data-id="${esc(q.id)}" data-text="${r}" aria-label="React: ${REACTION_NAMES[i]}">${r}</button>`).join("")}</div>
    <form data-form="reply" data-qid="${esc(q.id)}" class="row"><input class="grow" name="text" data-keep="r-${esc(q.id)}" maxlength="500" aria-label="Reply" placeholder="Reply" required><button class="btn">Send</button></form>`;
}
function guessScore(done) {
    const both = done.filter(choices).map(q => [answerOf(q, S.me), answerOf(q, other())]).filter(([a, b]) => [a.pick, a.guess, b.pick, b.guess].every(isPick));
    if (!both.length) return "";
    const mine = both.filter(([a, b]) => a.guess === b.pick).length, theirs = both.filter(([a, b]) => b.guess === a.pick).length;
    return `<p class="small muted">Right guesses out of ${both.length}: you ${mine}, ${esc(nameOf(other()))} ${theirs}</p>`;
}

function questionCard(q) {
    if (!q) return `<section class="card"><h2>Nothing left in this pack</h2><p class="muted">Pick another pack, or write a question of your own.</p></section>`;
    const p = esc(PEOPLE[other()].name);
    return `<section class="card">
        <p class="small muted">${esc(q.packName)}</p>
        <p class="question">${esc(q.text)}</p>
        <p class="small muted">${q.theirs ? `${p} has answered. You'll see it once you answer too.` : `${p} won't see your answer until they answer too.`}</p>
        ${answerForm(q)}
        <div class="row between">
            <button class="link" data-act="later" data-id="${esc(q.id)}">Show me another</button>
            <button class="link quiet" data-act="skip" data-id="${esc(q.id)}">Skip for both of us</button>
        </div>
    </section>`;
}

function questionsView() {
    const q = questionState(), p = esc(PEOPLE[other()].name);
    const packs = [["all", "All"], ...(S.data.questions.length ? [["custom", "Our own"]] : []), ...PACKS.map(x => [x.id, x.name])];
    return `
    <div class="chips" role="group" aria-label="Question packs">${packs.map(([id, n]) => `<button type="button" data-act="pack" data-id="${id}" aria-pressed="${S.pack === id}">${esc(n)}</button>`).join("")}</div>
    ${questionCard(q.current)}
    <section class="card"><details data-open="ask"><summary>Ask your own question</summary>
        <form data-form="question"><label>Your question<input name="text" data-keep="ask" maxlength="300" required></label>
        <p class="small muted">It goes to the front for both of you, and you both answer it.</p><button class="btn">Add question</button></form>
    </details></section>
    ${q.sent.length ? `<section class="card"><details data-open="sent"><summary>Waiting for ${p} (${q.sent.length})</summary>${q.sent.map(x => `
        <div class="item"><div class="grow"><p>${esc(x.text)}</p>${S.editing === x.id ? answerForm(x, answerOf(x, S.me)) : `${isOpen("sent") ? answerBox(x, S.me) : ""}<button class="link" data-act="edit" data-id="${esc(x.id)}">Change my answer</button>`}</div></div>`).join("")}</details></section>` : ""}
    ${q.done.length ? `<h2>Answered by both (${q.done.length})</h2>${guessScore(q.done)}` + q.done.slice(0, S.qshow).map(x => `<section class="card"><h3>${esc(x.text)}</h3>${answerBox(x, S.me)}${answerBox(x, other())}${repliesBlock(x)}</section>`).join("")
        + (q.done.length > S.qshow ? `<button class="btn" data-act="more-q">Show more</button>` : "") : ""}
    ${q.skipped.length ? `<section class="card"><details data-open="skipped"><summary>Skipped (${q.skipped.length})</summary>${q.skipped.map(x => `
        <div class="item"><p class="grow">${esc(x.text)}</p>${x.mine && x.mine.skipped ? `<button class="link" data-act="unskip" data-id="${esc(x.id)}">Bring back</button>` : ""}</div>`).join("")}</details></section>` : ""}`;
}

// ---------- Plans ----------
// Yearly plans roll forward to their next date. Feb 29 falls on Feb 28 in other years.
function nextDate(p) {
    if (!p.yearly || p.date >= today()) return p.date;
    const [, m, d] = p.date.split("-").map(Number);
    for (let y = new Date().getFullYear(); ; y++) {
        const s = `${y}-${pad(m)}-${pad(Math.min(d, new Date(y, m, 0).getDate()))}`;
        if (s >= today()) return s;
    }
}
function planList() {
    const all = S.data.plans.map(p => ({ ...p, next: nextDate(p) }));
    const ends = p => !p.yearly && p.end > p.date ? p.end : p.next;
    return {
        coming: all.filter(p => ends(p) >= today()).sort((a, b) => a.next.localeCompare(b.next) || (a.time || "").localeCompare(b.time || "")),
        past: all.filter(p => ends(p) < today()).sort((a, b) => b.next.localeCompare(a.next))
    };
}
const planWhen = p => { const n = daysUntil(p.next); return n < 0 && p.end >= today() ? "Happening now" : when(n); };
const clock = t => new Date(`2000-01-01T${t}`).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
const planMeta = p => [niceDate(p.next) + (!p.yearly && p.end > p.date ? ` to ${niceDate(p.end)}` : ""), p.time && clock(p.time), p.yearly && "every year"].filter(Boolean).join(", ");

function calendarLink(p) {
    const c = s => s.replace(/-/g, ""), after = s => { const d = parse(s); d.setDate(d.getDate() + 1); return c(iso(d)); };
    const q = new URLSearchParams({ action: "TEMPLATE", text: p.title, details: p.note || "" });
    if (p.time && !(p.end > p.date)) {
        const a = new Date(`${p.next}T${p.time}`), b = new Date(+a + 36e5), f = d => d.toISOString().replace(/[-:]|\.\d{3}/g, "");
        q.set("dates", `${f(a)}/${f(b)}`);
    } else q.set("dates", `${c(p.next)}/${after(!p.yearly && p.end > p.date ? p.end : p.next)}`);
    if (p.yearly) q.set("recur", "RRULE:FREQ=YEARLY");
    return "https://calendar.google.com/calendar/render?" + q;
}

function planForm(p = {}) {
    const k = p.id || "new";
    return `<form data-form="plan" data-id="${esc(p.id || "")}">
        <label>What<input name="title" data-keep="pt-${k}" maxlength="120" value="${esc(p.title)}" placeholder="Movie night" required></label>
        <label>Type<select name="kind" data-keep="pk-${k}">${Object.entries(PLAN_KINDS).map(([v, n]) => `<option value="${v}" ${v === (p.kind || "hangout") ? "selected" : ""}>${n}</option>`).join("")}</select></label>
        <div class="two"><label>Date<input name="date" type="date" data-keep="pd-${k}" value="${esc(p.date)}" required></label>
        <label>Last day (optional)<input name="end" type="date" data-keep="pe-${k}" value="${esc(p.end)}"></label></div>
        <label>Time (optional)<input name="time" type="time" data-keep="ph-${k}" value="${esc(p.time)}"></label>
        <label>Notes (optional)<input name="note" data-keep="pn-${k}" maxlength="500" value="${esc(p.note)}"></label>
        <label class="check"><input name="yearly" type="checkbox" data-keep="py-${k}" ${p.yearly ? "checked" : ""}> Repeats every year</label>
        <div class="row"><button class="btn primary">${p.id ? "Save changes" : "Add plan"}</button>${p.id ? `<button type="button" class="btn ghost" data-act="cancel">Cancel</button>` : ""}</div>
    </form>`;
}
const planItem = p => `<div class="item"><div class="grow">${S.editing === p.id ? planForm(p) : `
    <p class="small muted">${esc(PLAN_KINDS[p.kind] || "Plan")}, ${planWhen(p).toLowerCase()}</p><h3>${esc(p.title)}</h3><p class="small muted">${esc(planMeta(p))}</p>${p.note ? `<p class="text">${esc(p.note)}</p>` : ""}
    <div class="row"><a class="link" href="${esc(calendarLink(p))}" target="_blank" rel="noopener">Add to Google Calendar</a><button class="link" data-act="edit" data-id="${p.id}">Edit</button><button class="link quiet" data-act="del" data-col="plans" data-id="${p.id}">Delete</button></div>`}</div></div>`;

// Ratings use the same hidden-until-both-done system as the questions.
const rateId = x => `rate-${x.id}`;
function ratingBlock(x) {
    const st = who => S.data.answerStatus.find(a => a.id === `${rateId(x)}_${who}`), mine = st(S.me), theirs = st(other()), p = esc(nameOf(other()));
    const n = who => { const r = answerData(rateId(x), who, who === S.me ? mine : theirs).rating; return r ? `${r}/5` : "..."; };
    if (mine && theirs) return `<p class="small">You ${n(S.me)}, ${p} ${n(other())}</p>`;
    const got = mine ? answerData(rateId(x), S.me, mine).rating : 0;
    return `<p class="small muted">${mine ? `You gave it ${n(S.me)}. ${p} hasn't rated it yet.` : theirs ? `${p} rated it. Rate it to see.` : "Rate it out of 5"}</p>
        <div class="stars">${[1, 2, 3, 4, 5].map(i => `<button class="${i <= got ? "on" : ""}" data-act="rate" data-id="${x.id}" data-n="${i}" aria-label="${i} out of 5">\u2605</button>`).join("")}</div>`;
}
function listCard(id) {
    const items = S.data.lists.filter(x => x.list === id).sort((a, b) => !!a.done - !!b.done || (millis(a.createdAt) || Infinity) - (millis(b.createdAt) || Infinity) || 0);
    const open = items.filter(x => !x.done), picked = open.find(x => x.id === S.picked[id]);
    return `<section class="card"><h2>${LISTS[id]}</h2>
        ${picked ? `<div class="answer" role="status"><b>How about</b><p class="question">${esc(picked.text)}</p></div>` : ""}
        ${open.length > 1 ? `<button class="btn" data-act="choose" data-id="${id}">${picked ? "Pick again" : "Pick for us"}</button>` : ""}
        ${items.length ? items.map(x => `<div class="item"><div class="grow"><label class="check"><input type="checkbox" data-act="tick" data-id="${x.id}" ${x.done ? "checked" : ""}><span class="text ${x.done ? "done" : ""}">${esc(x.text)}</span></label>${id === "watch" && x.done ? ratingBlock(x) : ""}</div><button class="link quiet" data-act="del" data-col="lists" data-id="${x.id}" aria-label="Delete ${esc(x.text)}">Delete</button></div>`).join("") : `<p class="muted">${id === "watch" ? "Movies and shows to watch together." : "Things you'd both like to do one day."}</p>`}
        <form data-form="list" data-list="${id}" class="row"><input class="grow" name="text" data-keep="l-${id}" maxlength="200" aria-label="Add to ${LISTS[id]}" placeholder="Add something" required><button class="btn">Add</button></form>
    </section>`;
}
function plansView() {
    const { coming, past } = planList();
    return `<section class="card"><h2>Coming up</h2>${coming.length ? coming.map(planItem).join("") : `<p class="muted">No plans yet. Add the first one below.</p>`}
        <details data-open="plan"><summary>Add a plan</summary>${planForm()}</details></section>
    ${listCard("bucket")}${listCard("watch")}
    ${past.length ? `<section class="card"><details data-open="past"><summary>Past plans (${past.length})</summary>${past.map(planItem).join("")}</details></section>` : ""}`;
}

// ---------- Memories ----------
// Shrinks a photo so it fits in the free database. Redrawing it also strips hidden location data.
async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = new Image();
        await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error("unreadable")); img.src = url; });
        for (const [max, quality] of [[1400, .8], [1200, .7], [1000, .6], [700, .5]]) {
            const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement("canvas");
            c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
            const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
            const out = c.toDataURL("image/jpeg", quality);
            if (out.length < 450000) return out;
        }
        throw new Error("too big");
    } finally { URL.revokeObjectURL(url); }
}
function loadPhoto(id) {
    if (S.photos[id] !== undefined) return;
    const mine = S; S.photos[id] = null;
    getDoc(ref("photos", id)).then(d => {
        const src = d.exists() ? d.data().data : "";
        mine.photos[id] = /^data:image\/jpeg;base64,/.test(src) ? src : "";
        if (S === mine) document.querySelectorAll(`img[data-photo="${id}"]`).forEach(i => { if (mine.photos[id]) i.src = mine.photos[id]; });
    }).catch(ex => { console.error(ex); delete mine.photos[id]; });
}
const seen = new IntersectionObserver(es => es.forEach(e => { if (e.isIntersecting) { seen.unobserve(e.target); loadPhoto(e.target.dataset.photo); } }), { rootMargin: "300px" });
const sortedMemories = () => [...S.data.memories].sort((a, b) => b.date.localeCompare(a.date) || millis(b.createdAt) - millis(a.createdAt));

function memoryForm(m = {}) {
    const k = m.id || "new";
    return `<form data-form="memory" data-id="${esc(m.id || "")}">
        <label>Title<input name="title" data-keep="mt-${k}" maxlength="120" value="${esc(m.title)}" required></label>
        <label>When<input name="date" type="date" data-keep="md-${k}" value="${esc(m.date || today())}" required></label>
        <label>Note (optional)<textarea name="note" data-keep="mn-${k}" maxlength="2000">${esc(m.note)}</textarea></label>
        ${m.id ? "" : `<label>Photo (optional)<input type="file" accept="image/*" data-act="photo"></label>${S.photo ? `<img class="photo" src="${S.photo}" alt="Photo to add"><button type="button" class="link quiet" data-act="nophoto">Remove photo</button>` : ""}`}
        <div class="row"><button class="btn primary">${m.id ? "Save changes" : "Add memory"}</button>${m.id ? `<button type="button" class="btn ghost" data-act="cancel">Cancel</button>` : ""}</div>
    </form>`;
}
const photoTag = m => m.hasPhoto ? `<img class="photo" data-photo="${m.id}" ${S.photos[m.id] ? `src="${S.photos[m.id]}"` : ""} alt="${esc(m.title)}">` : "";
const memoryCard = m => `<section class="card">${S.editing === m.id ? memoryForm(m) : `
    <p class="small muted">${niceDate(m.date)}, added by ${m.owner === S.me ? "you" : esc(nameOf(m.owner))}</p><h3>${esc(m.title)}</h3>${photoTag(m)}${m.note ? `<p class="text">${esc(m.note)}</p>` : ""}
    ${m.owner === S.me ? `<div class="row"><button class="link" data-act="edit" data-id="${m.id}">Edit</button><button class="link quiet" data-act="del" data-col="memories" data-id="${m.id}">Delete</button></div>` : ""}`}</section>`;
function memoriesView() {
    const all = sortedMemories();
    return `<section class="card"><details data-open="memory"><summary>Add a memory</summary>${memoryForm()}</details></section>
    ${all.length ? all.slice(0, S.show).map(memoryCard).join("") : `<section class="card"><h2>No memories yet</h2><p class="muted">A funny call, a good day, a photo you both like. Add one whenever.</p></section>`}
    ${all.length > S.show ? `<button class="btn" data-act="more-m">Show more</button>` : ""}`;
}

// ---------- Money ----------
const entriesFor = g => S.data.goalEntries.filter(e => e.goalId === g.id);
const saved = (g, who) => entriesFor(g).filter(e => !who || e.owner === who).reduce((a, e) => a + Math.round(e.amount * 100), 0) / 100;
function goalBar(g) {
    const s = saved(g), pct = Math.max(0, Math.min(100, Math.round(s / g.target * 100)));
    return `<p><strong>${money(s)}</strong> <span class="muted">of ${money(g.target)} (${pct}%)</span></p><div class="bar" role="progressbar" aria-label="${esc(g.title)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></div>`;
}
function goalForm(g = {}) {
    const k = g.id || "new";
    return `<form data-form="goal" data-id="${esc(g.id || "")}"><label>Saving for<input name="title" data-keep="gt-${k}" maxlength="100" value="${esc(g.title)}" placeholder="Next visit" required></label>
        <div class="two"><label>Target ($)<input name="target" type="number" inputmode="decimal" min="1" step="0.01" data-keep="ga-${k}" value="${esc(g.target)}" required></label>
        <label>By (optional)<input name="by" type="date" data-keep="gb-${k}" value="${esc(g.by)}"></label></div>
        <div class="row"><button class="btn primary">${g.id ? "Save changes" : "Add goal"}</button>${g.id ? `<button type="button" class="btn ghost" data-act="cancel">Cancel</button>` : ""}</div></form>`;
}
function goalCard(g) {
    if (S.editing === g.id) return `<section class="card">${goalForm(g)}</section>`;
    const es = entriesFor(g).sort((a, b) => b.date.localeCompare(a.date)), left = Math.max(0, g.target - saved(g));
    const weeks = g.by ? Math.ceil(daysUntil(g.by) / 7) : 0;
    return `<section class="card"><h2>${esc(g.title)}</h2>${goalBar(g)}
        <p class="small muted">You: ${money(saved(g, S.me))}. ${esc(nameOf(other()))}: ${money(saved(g, other()))}.${left === 0 ? " You made it!" : g.by ? ` By ${niceDate(g.by)}${weeks > 0 ? `, about ${money(left / weeks)} a week between you` : ""}.` : ""}</p>
        <form data-form="entry" data-goal="${g.id}" class="row"><input class="grow" name="amount" type="number" inputmode="decimal" step="0.01" data-keep="e-${g.id}" aria-label="Amount you saved" placeholder="Amount you saved" required><button class="btn primary">Add</button></form>
        ${es.length ? `<details data-open="g-${g.id}"><summary>History (${es.length})</summary>${es.map(e => `<div class="item"><p class="grow">${money(e.amount)} <span class="small muted">${esc(nameOf(e.owner))}, ${niceDate(e.date)}</span></p>${e.owner === S.me ? `<button class="link quiet" data-act="del" data-col="goalEntries" data-id="${e.id}">Delete</button>` : ""}</div>`).join("")}</details>` : ""}
        <div class="row"><button class="link" data-act="edit" data-id="${g.id}">Edit goal</button>${es.length ? "" : `<button class="link quiet" data-act="del" data-col="goals" data-id="${g.id}">Delete goal</button>`}</div></section>`;
}
const sortedGoals = () => [...S.data.goals].sort((a, b) => millis(a.createdAt) - millis(b.createdAt));
const moneyView = () => `
    <section class="card"><h2>Money tracker</h2><p class="muted">Bills, income, spending and transfers.</p><a class="btn primary" href="money/">Open money tracker</a></section>
    ${sortedGoals().map(goalCard).join("")}
    <section class="card"><details data-open="goal"><summary>Add a savings goal</summary>${goalForm()}<p class="small muted">This only counts what you say you've put aside. It doesn't change your balance in the money tracker. To take money back out, enter a minus amount.</p></details></section>`;

// ---------- Home ----------
function installCard() {
    if (standalone()) return "";
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (ios) return `<section class="card"><h2>Put this on your Home Screen</h2><p>In Safari, tap the Share button, then <strong>Add to Home Screen</strong>, then <strong>Add</strong>. After that, open it like any other app.</p></section>`;
    return installPrompt ? `<section class="card"><h2>Put this on your Home screen</h2><button class="btn primary" data-act="install">Install Hangout</button></section>` : "";
}
const byNewest = (a, b) => (millis(b.createdAt) || Infinity) - (millis(a.createdAt) || Infinity) || 0;
function noteCards() {
    const p = esc(nameOf(other())), all = [...S.data.notes].sort(byNewest);
    const fresh = all.filter(n => n.owner !== S.me && !n.read), waiting = all.filter(n => n.owner === S.me && !n.read), old = all.filter(n => n.read);
    const line = n => `<div class="item"><div class="grow"><p class="small muted">${esc(nameOf(n.owner))}${n.createdAt ? `, ${niceDate(iso(new Date(millis(n.createdAt))))}` : ""}</p><p class="text">${esc(n.text)}</p></div>${n.owner === S.me ? `<button class="link quiet" data-act="del" data-col="notes" data-id="${n.id}">Delete</button>` : ""}</div>`;
    return {
        top: fresh.reverse().map(n => `<section class="card note"><h2>A note from ${p}</h2><p class="text">${esc(n.text)}</p><button class="btn" data-act="readnote" data-id="${n.id}">Got it</button></section>`).join(""),
        bottom: `<section class="card"><details data-open="note"><summary>Leave ${p} a note</summary><form data-form="note"><label>Your note<textarea name="text" data-keep="note" maxlength="1000" required></textarea></label><p class="small muted">${p} will see it the next time the app is opened.</p><button class="btn primary">Leave note</button></form></details>
            ${waiting.length ? `<details data-open="notes-waiting"><summary>Waiting for ${p} (${waiting.length})</summary>${waiting.map(line).join("")}</details>` : ""}
            ${old.length ? `<details data-open="notes-old"><summary>Past notes (${old.length})</summary>${old.map(line).join("")}</details>` : ""}</section>`
    };
}
function homeView() {
    const q = questionState(), { coming } = planList(), next = coming[0], m = sortedMemories()[0], g = sortedGoals().find(x => saved(x) < x.target);
    const p = esc(PEOPLE[other()].name), notes = noteCards(), news = newsFor(q);
    return `${notes.top}${installCard()}
    ${news.length ? `<section class="card"><h2>New from ${p}</h2>${news.slice(0, 3).map(([what, x]) => `<p>${p} ${what} <strong>${esc(x.text)}</strong></p>`).join("")}${news.length > 3 ? `<p class="small muted">And ${news.length - 3} more</p>` : ""}<button class="btn" data-act="go" data-id="questions">Take a look</button></section>` : ""}
    <section class="card"><h2>Next up</h2>${next ? `<p class="big">${planWhen(next)}</p><h3>${esc(next.title)}</h3><p class="muted small">${esc(planMeta(next))}</p>` : `<p class="muted">Nothing planned yet.</p>`}<button class="btn" data-act="go" data-id="plans">${next ? "See all plans" : "Add a plan"}</button></section>
    <section class="card"><h2>${q.waiting.length ? `${p} answered ${q.waiting.length === 1 ? "a question" : q.waiting.length + " questions"}` : "A question for you"}</h2>
        ${q.current ? `<p class="question">${esc(q.current.text)}</p>` : ""}<button class="btn primary" data-act="go" data-id="questions">${q.current ? "Answer it" : "See your answers"}</button></section>
    ${m ? `<section class="card"><h2>Latest memory</h2><p class="small muted">${niceDate(m.date)}</p><h3>${esc(m.title)}</h3>${photoTag(m)}<button class="btn" data-act="go" data-id="memories">See all memories</button></section>` : ""}
    ${g ? `<section class="card"><h2>${esc(g.title)}</h2>${goalBar(g)}<button class="btn" data-act="go" data-id="money">Open savings</button></section>` : ""}
    ${notes.bottom}`;
}

// ---------- Drawing the page ----------
const openSet = new Set();
const isOpen = k => openSet.has(k);
const tickable = el => el.type === "checkbox" || el.type === "radio";
function render() {
    if (!S.me) return;
    const main = $("#main"), kept = {}, active = document.activeElement;
    // Live updates redraw the page, so carry over anything half typed.
    main.querySelectorAll("[data-keep]").forEach(el => { kept[el.dataset.keep] = tickable(el) ? el.checked : el.value; });
    const focus = active && active.dataset && active.dataset.keep;
    let sel = null; try { sel = [active.selectionStart, active.selectionEnd]; } catch { /* date inputs have none */ }

    $("#title").textContent = TITLES[S.tab];
    document.querySelectorAll(".tabs button").forEach(b => b.dataset.tab === S.tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
    const view = { home: homeView, questions: questionsView, plans: plansView, memories: memoriesView, money: moneyView }[S.tab];
    main.innerHTML = S.denied
        ? `<section class="card warn"><h2>Can't open the database</h2><p>The new database rules probably haven't been published yet. Paste <strong>hangout/firestore.rules</strong> into Firebase console, Firestore Database, Rules, then press Publish and reopen this page.</p><a class="btn" href="money/">Open money tracker</a></section>`
        : S.loaded.size < COLS.length ? `<p class="muted">Loading...</p>` : view();

    main.querySelectorAll("details[data-open]").forEach(d => {
        d.open = openSet.has(d.dataset.open);
        d.addEventListener("toggle", () => { if (!d.isConnected) return; const k = d.dataset.open, had = openSet.has(k); if (d.open === had) return; d.open ? openSet.add(k) : openSet.delete(k); if (k === "sent") render(); });
    });
    main.querySelectorAll("[data-keep]").forEach(el => {
        const v = kept[el.dataset.keep]; if (v === undefined) return;
        if (tickable(el)) el.checked = v; else el.value = v;
        if (el.dataset.keep === focus) { el.focus({ preventScroll: true }); try { if (sel) el.setSelectionRange(...sel); } catch { /* not a text box */ } }
    });
    main.querySelectorAll("img[data-photo]:not([src])").forEach(i => seen.observe(i));
}
function go(tab) {
    if (S.tab === "questions") { looked(); S.newSince = lastLook(); }
    if (tab === "questions") looked();
    S.tab = tab; S.editing = null; $("#main").innerHTML = ""; render(); scrollTo(0, 0); }
// Forget typed text in a form once it has been saved.
const clearForm = f => f.querySelectorAll("[data-keep]").forEach(el => el.removeAttribute("data-keep"));

// ---------- Clicks and forms ----------
document.querySelector(".tabs").addEventListener("click", e => { const b = e.target.closest("button"); if (b) go(b.dataset.tab); });

async function setStatus(qid, text, extra = {}) {
    const b = writeBatch(db), id = `${qid}_${S.me}`, had = S.data.answerStatus.find(a => a.id === id);
    const base = { qid, owner: S.me, createdAt: (had && had.createdAt) || serverTimestamp(), updatedAt: serverTimestamp() };
    b.set(ref("answerStatus", id), { ...base, skipped: text === null });
    if (text !== null) b.set(ref("answers", id), { ...base, ...extra, text });
    S.saving.add(qid);
    try { await b.commit(); } finally { S.saving.delete(qid); }
}

$("#main").addEventListener("click", async e => {
    const el = e.target.closest("[data-act]"); if (!el) return;
    const { act, id, col } = el.dataset;
    if (act === "go") go(id);
    else if (act === "pack") { S.pack = id; render(); }
    else if (act === "later") { S.later = [...S.later.filter(x => x !== id), id]; render(); }
    else if (act === "more-q") { S.qshow += 10; render(); }
    else if (act === "more-m") { S.show += 10; render(); }
    else if (act === "edit") {
        if (el.closest('[data-open="sent"]') && !(S.answers[`${id}_${S.me}`] || {}).text) return; // answer still loading
        S.editing = id; render();
    }
    else if (act === "cancel") { S.editing = null; render(); }
    else if (act === "nophoto") { S.photo = null; render(); }
    else if (act === "install") { const p = installPrompt; installPrompt = null; await p.prompt(); render(); }
    else if (act === "skip") { await attempt(() => setStatus(id, null), "Skipped"); render(); }
    else if (act === "react") await attempt(() => add("replies", { qid: id, text: el.dataset.text }));
    else if (act === "choose") {
        const open = S.data.lists.filter(x => x.list === id && !x.done && x.id !== S.picked[id]);
        S.picked[id] = open[Math.floor(Math.random() * open.length)].id; render();
    }
    else if (act === "rate") { const r = Number(el.dataset.n); await attempt(() => setStatus(`rate-${id}`, `${r}/5`, { rating: r }), "Rated"); render(); }
    else if (act === "readnote") await attempt(() => updateDoc(ref("notes", id), { read: true }));
    else if (act === "unskip") await attempt(() => removeDocs([ref("answerStatus", `${id}_${S.me}`)]), "It's back in the pile");
    else if (act === "tick") await attempt(() => updateDoc(ref("lists", id), { done: el.checked }));
    else if (act === "del" && confirm("Delete this? It can't be undone.")) {
        const m = col === "memories" && S.data.memories.find(x => x.id === id);
        const rated = col === "lists" && S.data.answerStatus.some(a => a.id === `rate-${id}_${S.me}`);
        await attempt(() => removeDocs([ref(col, id), ...(m && m.hasPhoto ? [ref("photos", id)] : []),
            ...(rated ? ["answerStatus", "answers"].map(c => ref(c, `rate-${id}_${S.me}`)) : [])]), "Deleted");
    }
});

$("#main").addEventListener("change", async e => {
    if (e.target.dataset.act !== "photo" || !e.target.files[0]) return;
    toast("Getting your photo ready...");
    try { S.photo = await shrink(e.target.files[0]); render(); toast("Photo ready"); }
    catch (ex) { console.error(ex); toast("That photo couldn't be opened. Try a different one, or a screenshot of it."); }
});

$("#main").addEventListener("submit", async e => {
    e.preventDefault();
    const f = e.target, d = Object.fromEntries(new FormData(f)), { form: kind, id, qid } = f.dataset, btn = f.querySelector("button:not([type='button'])");
    for (const k in d) if (typeof d[k] === "string") d[k] = d[k].trim();
    if (("text" in d && !d.text) || ("title" in d && !d.title)) return toast("Type something first");
    if (kind === "plan" && d.end && d.end < d.date) return toast("The last day is before the first day");
    if (kind === "entry" && !Number(d.amount)) return toast("Enter an amount");
    btn.disabled = true;
    const save = async (c, data) => id ? updateDoc(ref(c, id), data) : add(c, data);
    const jobs = {
        answer: () => {
            if (d.text) return setStatus(qid, d.text);
            const q = DECK.find(x => x.id === qid), pick = Number(d.pick), guess = Number(d.guess);
            return setStatus(qid, choices(q)[pick], { pick, guess, why: d.why || "" });
        },
        reply: () => add("replies", { qid, text: d.text }),
        note: () => add("notes", { text: d.text, read: false }),
        question: () => add("questions", { text: d.text }),
        list: () => add("lists", { list: f.dataset.list, text: d.text, done: false }),
        plan: () => save("plans", { title: d.title, kind: d.kind, date: d.date, end: d.end || "", time: d.time || "", note: d.note || "", yearly: f.yearly.checked }),
        goal: () => save("goals", { title: d.title, target: Number(d.target), by: d.by || "" }),
        entry: () => add("goalEntries", { goalId: f.dataset.goal, amount: Number(d.amount), date: today() }),
        memory: async () => {
            const data = { title: d.title, date: d.date, note: d.note || "" };
            if (id) return updateDoc(ref("memories", id), data);
            const r = ref("memories"), b = writeBatch(db), photo = S.photo;
            b.set(r, rec({ ...data, hasPhoto: !!photo }));
            if (photo) b.set(ref("photos", r.id), rec({ data: photo }));
            await b.commit();
            if (photo) S.photos[r.id] = photo;
        }
    };
    const formKeys = [...f.querySelectorAll("[data-keep]")].map(x => x.dataset.keep);
    const theirsDone = kind === "answer" && S.data.answerStatus.some(a => a.qid === qid && a.owner === other() && !a.skipped);
    const ok = await attempt(jobs[kind], { answer: theirsDone ? "Saved. You can both see the answers now" : "Saved", entry: "Added to savings", reply: "Sent", note: "Note left" }[kind] || "Saved");
    if (ok) {
        // The page may have redrawn while saving, so clear whichever copy of the form is there now.
        document.querySelectorAll("#main [data-keep]").forEach(x => { if (formKeys.includes(x.dataset.keep)) clearForm(x.form); });
        S.editing = null;
        if (kind === "memory" && !id) { S.photo = null; openSet.delete("memory"); }
        if (kind === "plan" && !id) openSet.delete("plan");
        if (kind === "goal" && !id) openSet.delete("goal");
        if (kind === "question") openSet.delete("ask");
        if (kind === "note") openSet.delete("note");
    }
    btn.disabled = false;
    render();
});
