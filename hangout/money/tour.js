// Guided tour: switches to each tab, spotlights one part of the page and explains it in plain words.
// ctx = { me, partner, meInfo, partnerInfo, taxRate, goTab(tab), onFinish() }

const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function steps(c) {
    const p = esc(c.partnerInfo.name), st = esc(c.meInfo.state), code = esc(c.meInfo.stateCode);
    return [
        { title: `Hi ${esc(c.meInfo.name)}, welcome!`,
          text: `This is your private money tracker. It keeps track of your bills, what you earn and what you spend, so you always know roughly how much you have and whether you'll be OK at the end of the month.<br><br>This tour takes about 2 minutes. Use <b>Next</b> and <b>Back</b>, or press <b>Skip</b> to leave. You can watch it again any time.` },
        { tab: "overview", sel: ".tabs", title: "The tabs",
          text: `Everything is split into tabs. Tap one to switch. On a phone, the rest are under <b>More</b>. We'll go through each of them now.` },
        { tab: "overview", sel: ".month-nav", title: "Pick a month",
          text: `Use the arrows to look at an earlier or later month. <b>This month</b> jumps back to today.` },
        { tab: "overview", sel: "[data-tour=balance]", title: "Your bank balance",
          text: `<b>Bank balance now</b> starts from the amount you typed in when you first signed in. Money you earn is added and money you spend is taken off.<br><br><b>Balance at end of the month</b> is a guess at where you'll land once the rest of your pay comes in and your bills go out.` },
        { tab: "overview", sel: "[data-tour=stats]", title: "Your month at a glance",
          text: `<b>Needed at start of month</b> is how much you need to cover this month's bills (and your usual spending).<br><br><b>End of month</b> is what should be left over. Green means you're fine, red means you'd be short.` },
        { tab: "overview", sel: "[data-tour=reminders]", title: "Reminders",
          text: `Bills due in the next 7 days and any week you haven't entered your earnings show up here, so nothing slips through.` },
        { tab: "overview", sel: "[data-tour=due]", title: "Paying a bill",
          text: `This lists every bill due this month. When you pay one, press <b>Mark paid</b>. It's then taken off your balance and shows as Paid.` },
        { tab: "bills", sel: "#bill-form", title: "Add your bills",
          text: `Add each regular bill once: rent, electric, phone, car and renters insurance, subscriptions and so on. Choose how often it repeats and when it's next due, and the tracker remembers it every month after that.<br><br>Got the bill as a photo, screenshot or PDF? Press <b>Scan bill or invoice</b> and the form can fill itself in.` },
        { tab: "income", sel: "#income-form", title: "Enter what you earn",
          text: `Once a week, type in what you were paid (the amount that actually reached your bank). The tracker works out your weekly average from this to estimate your month.<br><br>If you had no income one week, enter 0 so the reminder stops.` },
        { tab: "spending", sel: "#payment-form", title: "Log money you spend",
          text: `Groceries, fuel, eating out, shopping: add them here. Press <b>Scan receipt</b> to fill it in from a photo.<br><br>Tick <b>Add ${code} sales tax (${esc(c.taxRate)}%)</b> only if the amount you typed doesn't include tax yet. Groceries in ${st} have no sales tax.` },
        { tab: "send", sel: "#send-form", title: `Sending money to ${p}`,
          text: `When you send ${p} money with PayPal, record it here. Type the amount, choose how you paid, and the PayPal fee fills itself in.<br><br>The money comes off your balance (with the fee) and shows up on ${p}'s side as money in. This page doesn't move any money itself: you still send it in PayPal.` },
        { tab: "partner", sel: ".card.viewing", title: `${p}'s month`,
          text: `This shows ${p}'s month exactly the way ${p} sees it, so you're both on the same page. You can look but you can't change anything here, and ${p} can't change your things either.` },
        { tab: "joint", sel: "[data-tour=joint]", title: "Together",
          text: `<b>Joint</b> adds both of you up: money in the bank, bills, money in and out, and where you'll both be at the end of the month. Money you send each other isn't counted twice, only the PayPal fees count.` },
        { tab: "settings", sel: "[data-tour=settings-balance]", title: "Fixing your balance",
          text: `If the tracker's balance ever drifts from what your bank app shows (a purchase you forgot, a refund, interest), type your real balance here. Nothing you've entered is lost.` },
        { tab: "settings", sel: "#paypal-form", title: "Your PayPal link",
          text: `Add your PayPal.me name here (the part after paypal.me/). Then ${p} gets a button that opens PayPal with your name and the amount already filled in.<br><br>Settings also has your sales tax rate, calendar reminders and a backup button.` },
        { tab: "overview", sel: "#tour-btn", title: "That's it!",
          text: `You're all set. If you ever forget how something works, press <b>Tour</b> to watch this again (on a phone it's under <b>More</b>).<br><br>A good first step: add your bills on the <b>Bills</b> tab.`, last: true }
    ];
}

let active = null;

export function isTourOpen() { return !!active; }

export function startTour(ctx) {
    if (active) return;
    const list = steps(ctx);
    let i = 0;

    const shade = document.createElement("div");
    shade.className = "tour-shade";
    const spot = document.createElement("div");
    spot.className = "tour-spot";
    const card = document.createElement("div");
    card.className = "tour-card";
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-labelledby", "tour-title");
    document.body.append(shade, spot, card);
    document.body.classList.add("touring");

    const target = () => {
        const s = list[i];
        if (!s.sel) return null;
        const el = document.querySelector(s.sel);
        if (!el || !el.getClientRects().length) return null;
        return el.closest("section.card") && s.sel.startsWith("#") && !s.sel.startsWith("#tour") ? el.closest("section.card") : el;
    };

    const place = () => {
        if (!active) return;
        const el = target();
        const vw = window.innerWidth, vh = window.innerHeight, pad = 8;
        if (!el) {
            spot.style.display = "none";
            shade.classList.add("solid");
            card.classList.remove("dock", "dock-top"); card.classList.add("center"); card.style.top = ""; card.style.left = "";
            return;
        }
        shade.classList.remove("solid");
        spot.style.display = "block";
        const r = el.getBoundingClientRect();
        spot.style.top = `${r.top - pad}px`; spot.style.left = `${r.left - pad}px`;
        spot.style.width = `${r.width + pad * 2}px`; spot.style.height = `${r.height + pad * 2}px`;
        card.classList.remove("center");
        if (vw <= 700) { card.style.top = ""; card.style.left = ""; card.classList.add("dock"); card.classList.toggle("dock-top", r.top > vh / 2); return; }  // phones: card sits at the bottom
        card.classList.remove("dock", "dock-top");
        const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14;
        let top = r.bottom + pad + gap;
        if (top + ch > vh - 10) top = r.top - pad - gap - ch;          // not enough room below: go above
        let left = Math.min(Math.max(10, r.left), vw - cw - 10);
        if (top < 10) { top = vh - ch - 16; left = vw - cw - 16; }      // no room above or below: tuck into the bottom-right corner
        card.style.top = `${top}px`; card.style.left = `${left}px`;
    };

    const show = () => {
        const s = list[i];
        if (s.tab) ctx.goTab(s.tab);
        card.innerHTML = `
            <div class="tour-progress" aria-hidden="true">${list.map((_, k) => `<span class="${k === i ? "on" : k < i ? "done" : ""}"></span>`).join("")}</div>
            <h3 id="tour-title">${s.title}</h3>
            <div class="tour-text">${s.text}</div>
            <div class="tour-actions">
                <button type="button" class="btn ghost small" data-tour-act="skip">${s.last ? "Close" : "Skip tour"}</button>
                <span class="tour-count">${i + 1} of ${list.length}</span>
                ${i > 0 ? `<button type="button" class="btn small" data-tour-act="back">Back</button>` : ""}
                <button type="button" class="btn primary small" data-tour-act="next">${s.last ? "Finish" : i === 0 ? "Start the tour" : "Next"}</button>
            </div>`;
        const el = target();
        if (el) {
            // Scroll so the highlighted part sits just below the sticky header (phones) or in view (larger screens).
            const header = document.querySelector(".topbar");
            const top = el.getBoundingClientRect().top + window.scrollY;
            const offset = (header ? header.offsetHeight : 0) + 16;
            const fits = el.offsetHeight < window.innerHeight * 0.45;
            const y = window.innerWidth <= 700 || !fits ? top - offset : top - (window.innerHeight - el.offsetHeight) / 2;
            if (!el.closest(".topbar") && getComputedStyle(el).position !== "fixed") window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
        }
        requestAnimationFrame(() => { place(); card.querySelector("[data-tour-act=next]").focus({ preventScroll: true }); });
    };

    const close = () => {
        clearInterval(active.timer);
        window.removeEventListener("resize", place);
        window.removeEventListener("scroll", place, true);
        document.removeEventListener("keydown", onKey, true);
        shade.remove(); spot.remove(); card.remove();
        document.body.classList.remove("touring");
        active = null;
        ctx.goTab("overview");
        ctx.onFinish && ctx.onFinish();
    };
    const go = d => { i = Math.max(0, Math.min(list.length - 1, i + d)); show(); };
    const onKey = e => {
        if (e.key === "Escape") { e.preventDefault(); close(); }
        else if (e.key === "ArrowRight") { e.preventDefault(); list[i].last ? close() : go(1); }
        else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
        else if (e.key === "Tab") {                                   // keep keyboard focus inside the tour card
            const f = [...card.querySelectorAll("button")]; if (!f.length) return;
            const a = f.indexOf(document.activeElement);
            e.preventDefault(); f[(a + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus();
        }
    };
    card.addEventListener("click", e => {
        const b = e.target.closest("[data-tour-act]"); if (!b) return;
        const a = b.dataset.tourAct;
        if (a === "skip") close();
        else if (a === "back") go(-1);
        else if (a === "next") list[i].last ? close() : go(1);
    });
    shade.addEventListener("click", e => e.stopPropagation());

    active = { timer: setInterval(place, 250) };   // keeps the highlight in place if the page redraws
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    document.addEventListener("keydown", onKey, true);
    show();
}
