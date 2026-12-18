// Pure calculation helpers (no Firebase). Kept separate so they can be tested on their own.

export const CATEGORIES = [
    { id: "rent",              label: "Rent",                  tax: false },
    { id: "electric",          label: "Electricity",           tax: false },
    { id: "water",             label: "Water & sewer",         tax: false },
    { id: "gas_utility",       label: "Gas (home utility)",    tax: false },
    { id: "internet",          label: "Internet",              tax: false },
    { id: "phone",             label: "Phone",                 tax: false },
    { id: "fuel",              label: "Fuel (car)",            tax: false },
    { id: "car_insurance",     label: "Car insurance",         tax: false },
    { id: "renters_insurance", label: "Renters insurance",     tax: false },
    { id: "car_payment",       label: "Car payment",           tax: false },
    { id: "groceries",         label: "Groceries",             tax: false },
    { id: "eating_out",        label: "Eating out",            tax: true  },
    { id: "health",            label: "Health / medical",      tax: false },
    { id: "subscriptions",     label: "Subscriptions",         tax: false },
    { id: "household",         label: "Household & shopping",  tax: true  },
    { id: "entertainment",     label: "Entertainment",         tax: true  },
    { id: "debt",              label: "Debt / loan payment",   tax: false },
    { id: "savings",           label: "Savings transfer",      tax: false },
    { id: "transfer",          label: "Sent to partner",       tax: false, auto: true },
    { id: "other",             label: "Other",                 tax: true  }
];
export const CATEGORY = Object.fromEntries(CATEGORIES.map(c => [c.id, c]));
export const catLabel = id => (CATEGORY[id] ? CATEGORY[id].label : "Other");

export const FREQUENCIES = {
    weekly:    { label: "Weekly",        perMonth: 52 / 12 },
    biweekly:  { label: "Every 2 weeks", perMonth: 26 / 12 },
    monthly:   { label: "Monthly",       perMonth: 1 },
    quarterly: { label: "Every 3 months",perMonth: 1 / 3 },
    yearly:    { label: "Yearly",        perMonth: 1 / 12 },
    once:      { label: "One time",      perMonth: 0 }
};

export const pad = n => String(n).padStart(2, "0");
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parse = s => { const [y, m, d] = String(s).split("-").map(Number); return new Date(y, m - 1, d); };
export const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export const sum = arr => round2(arr.reduce((a, b) => a + (Number(b) || 0), 0));
export const daysInMonth = (y, m) => new Date(y, m + 1, 0).getDate();
export const inMonth = (s, y, m) => typeof s === "string" && s.startsWith(`${y}-${pad(m + 1)}-`);
export const money = n => {
    const v = round2(n || 0);
    return (v < 0 ? "-" : "") + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};
export const mondayOf = d => {
    const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
    return x;
};
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const addMonths = (y, m, n) => { const d = new Date(y, m + n, 1); return [d.getFullYear(), d.getMonth()]; };

export const withTax = (amount, taxable, rate) => round2(Number(amount) * (taxable ? 1 + Number(rate) / 100 : 1));

// Every date a bill falls due inside month (y, m). m is 0-based.
export function occurrences(bill, y, m) {
    const out = [];
    if (!bill || !bill.anchorDate) return out;
    const anchor = parse(bill.anchorDate);
    const start = new Date(y, m, 1);
    const end = new Date(y, m, daysInMonth(y, m));
    switch (bill.frequency) {
        case "monthly":
        case "quarterly":
        case "yearly": {
            const step = { monthly: 1, quarterly: 3, yearly: 12 }[bill.frequency];
            const diff = (y - anchor.getFullYear()) * 12 + (m - anchor.getMonth());
            if (diff < 0 || diff % step !== 0) break;
            out.push(new Date(y, m, Math.min(anchor.getDate(), daysInMonth(y, m))));
            break;
        }
        case "weekly":
        case "biweekly": {
            const step = bill.frequency === "weekly" ? 7 : 14;
            let d = new Date(anchor);
            if (d < start) {
                const days = Math.round((start - d) / 864e5);
                d = addDays(d, Math.ceil(days / step) * step);
            }
            while (d <= end) { out.push(new Date(d)); d = addDays(d, step); }
            break;
        }
        case "once":
            if (anchor >= start && anchor <= end) out.push(anchor);
            break;
    }
    return out;
}

export const monthlyEquivalent = (bill, rate) =>
    round2(withTax(bill.amount, bill.taxable, rate) * (FREQUENCIES[bill.frequency] ? FREQUENCIES[bill.frequency].perMonth : 1));

// Average earnings per entered week, over the last `weeks` weeks before `asOf`.
export function weeklyIncomeStats(income, owner, asOf, weeks = 8) {
    const from = addDays(mondayOf(asOf), -7 * (weeks - 1));
    const byWeek = new Map();
    income.filter(i => i.owner === owner && !i.transfer).forEach(i => {
        const d = parse(i.date);
        if (d < from || d > addDays(mondayOf(asOf), 6)) return;
        const k = iso(mondayOf(d));
        byWeek.set(k, (byWeek.get(k) || 0) + Number(i.amount));
    });
    const n = byWeek.size;
    const total = sum([...byWeek.values()]);
    const avgWeekly = n ? round2(total / n) : 0;
    return { weeksWithEntries: n, avgWeekly, estMonthly: round2(avgWeekly * 52 / 12) };
}

// Completed weeks (Mon-Sun) in the last `weeks` with no income entered.
export function missingIncomeWeeks(income, owner, today, weeks = 4) {
    const mine = income.filter(i => i.owner === owner && !i.transfer);
    const have = new Set(mine.map(i => iso(mondayOf(parse(i.date)))));
    const out = [];
    const thisMon = mondayOf(today);
    // Don't nag about weeks before the first entry; with no entries yet, only ask about last week.
    const firstMon = mine.length ? mondayOf(parse(mine.map(i => i.date).sort()[0])) : addDays(thisMon, -7);
    for (let k = 1; k <= weeks; k++) {
        const mon = addDays(thisMon, -7 * k);
        if (mon >= firstMon && !have.has(iso(mon))) out.push(mon);
    }
    return out.reverse();
}

// Average spending per category over the 3 months before (y, m), counting only months that have data.
export function categoryAverages(payments, owner, y, m, months = 3) {
    const keys = [];
    for (let k = 1; k <= months; k++) { const [yy, mm] = addMonths(y, m, -k); keys.push(`${yy}-${pad(mm + 1)}`); }
    const pays = payments.filter(p => p.owner === owner && keys.includes(String(p.date).slice(0, 7)));
    const monthsWithData = new Set(pays.map(p => p.date.slice(0, 7))).size || 1;
    const byCat = {};
    pays.forEach(p => { byCat[p.category] = (byCat[p.category] || 0) + Number(p.total); });
    const nonBill = sum(pays.filter(p => !p.billId).map(p => p.total));
    Object.keys(byCat).forEach(k => { byCat[k] = round2(byCat[k] / monthsWithData); });
    return { byCat, avgNonBill: round2(nonBill / monthsWithData), avgTotal: round2(sum(pays.map(p => p.total)) / monthsWithData), hasData: pays.length > 0 };
}

// Full picture of one person's month. `today` decides whether the month is past, current or future.
export function monthSummary(data, owner, y, m, rate, today = new Date()) {
    const bills = data.bills.filter(b => b.owner === owner && b.active !== false);
    const due = [];
    bills.forEach(b => occurrences(b, y, m).forEach(d => due.push({ bill: b, date: d, total: withTax(b.amount, b.taxable, rate) })));
    due.sort((a, b) => a.date - b.date);

    const pays = data.payments.filter(p => p.owner === owner && inMonth(p.date, y, m));
    const paidCount = {};
    pays.forEach(p => { if (p.billId) paidCount[p.billId] = (paidCount[p.billId] || 0) + 1; });
    const seen = {};
    due.forEach(x => { seen[x.bill.id] = (seen[x.bill.id] || 0) + 1; x.paid = seen[x.bill.id] <= (paidCount[x.bill.id] || 0); });

    const billsTotal = sum(due.map(x => x.total));
    const firstHalf = sum(due.filter(x => x.date.getDate() <= 15).map(x => x.total));
    const secondHalf = round2(billsTotal - firstHalf);
    const billsUnpaid = sum(due.filter(x => !x.paid).map(x => x.total));

    const incMonth = data.income.filter(i => i.owner === owner && inMonth(i.date, y, m));
    const incomeActual = sum(incMonth.map(i => i.amount));
    const transfersIn = sum(incMonth.filter(i => i.transfer).map(i => i.amount));
    const wagesActual = round2(incomeActual - transfersIn);
    const sent = pays.filter(p => p.toOwner);
    const transfersOut = sum(sent.map(p => p.total));                     // what left this person's account
    const transferFees = sum(sent.filter(p => p.feePaidBy !== "partner").map(p => Number(p.fee) || 0));   // fees this person actually lost
    const outActual = sum(pays.map(p => p.total));
    const outNonBill = sum(pays.filter(p => !p.billId).map(p => p.total));

    const monthStart = new Date(y, m, 1);
    const monthEnd = new Date(y, m, daysInMonth(y, m));
    const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const status = monthEnd < t ? "past" : monthStart > t ? "future" : "current";

    const stats = weeklyIncomeStats(data.income, owner, status === "future" ? today : (status === "past" ? monthEnd : today));
    const avgs = categoryAverages(data.payments, owner, y, m);
    const fullMonthIncome = round2(stats.avgWeekly * daysInMonth(y, m) / 7);

    let incomeEstimate, variableEstimate;
    if (status === "past") { incomeEstimate = incomeActual; variableEstimate = outNonBill; }
    else { incomeEstimate = round2(Math.max(wagesActual, fullMonthIncome) + transfersIn); variableEstimate = Math.max(outNonBill, avgs.avgNonBill); }

    const startNeeded = round2(billsTotal + avgs.avgNonBill);
    const endEstimate = round2(incomeEstimate - billsTotal - variableEstimate);

    return {
        owner, y, m, status, due, billsTotal, firstHalf, secondHalf, billsUnpaid,
        incomeActual, outActual, outNonBill, incomeEstimate, variableEstimate,
        wagesActual, transfersIn, transfersOut, transferFees,
        startNeeded, endEstimate, avgWeekly: stats.avgWeekly, estMonthlyIncome: stats.estMonthly,
        weeksWithEntries: stats.weeksWithEntries, categoryAverages: avgs, payments: pays
    };
}

// Google Calendar "add event" link for a repeating all-day reminder.
export function rrule(frequency, anchorDate) {
    const day = parse(anchorDate).getDate();
    switch (frequency) {
        case "weekly": return "RRULE:FREQ=WEEKLY";
        case "biweekly": return "RRULE:FREQ=WEEKLY;INTERVAL=2";
        case "monthly": return day > 28 ? "RRULE:FREQ=MONTHLY;BYMONTHDAY=-1" : "RRULE:FREQ=MONTHLY";
        case "quarterly": return "RRULE:FREQ=MONTHLY;INTERVAL=3";
        case "yearly": return "RRULE:FREQ=YEARLY";
        default: return "";
    }
}

const compact = d => iso(d).replace(/-/g, "");

export function googleCalendarLink({ title, date, frequency, details }) {
    const start = parse(date);
    const p = new URLSearchParams({
        action: "TEMPLATE",
        text: title,
        dates: `${compact(start)}/${compact(addDays(start, 1))}`,
        details: details || ""
    });
    const r = rrule(frequency, date);
    if (r) p.set("recur", r);
    return "https://calendar.google.com/calendar/render?" + p.toString();
}

const icsEscape = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

// One .ics file with every reminder; works in Google Calendar, Apple Calendar and Outlook.
export function buildIcs(events, stamp = new Date()) {
    const dtstamp = stamp.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
    const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//matthewderekrall.com//finance//EN", "CALSCALE:GREGORIAN"];
    events.forEach((e, i) => {
        const start = parse(e.date);
        lines.push("BEGIN:VEVENT",
            `UID:${e.uid || ("fin-" + i + "-" + compact(start))}@matthewderekrall.com`,
            `DTSTAMP:${dtstamp}`,
            `DTSTART;VALUE=DATE:${compact(start)}`,
            `DTEND;VALUE=DATE:${compact(addDays(start, 1))}`,
            `SUMMARY:${icsEscape(e.title)}`,
            `DESCRIPTION:${icsEscape(e.details || "")}`);
        const r = rrule(e.frequency, e.date);
        if (r) lines.push(r);
        lines.push("BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${icsEscape(e.title)}`, `TRIGGER:${e.alarm || "-PT15H"}`, "END:VALARM", "END:VEVENT");
    });
    lines.push("END:VCALENDAR");
    return lines.join("\r\n") + "\r\n";
}

// ---------- Bank balance ----------
// Firestore timestamps, plain numbers or missing values -> milliseconds (or null).
export const toMs = t => (t == null ? null : typeof t.toMillis === "function" ? t.toMillis()
    : typeof t === "number" ? t : typeof t.seconds === "number" ? t.seconds * 1000 : null);

// Today's estimated bank balance: the starting figure the person entered, plus earnings and minus
// money out recorded after that point. Entries dated before the starting date are assumed to be
// already in the bank figure; entries on the same day count only if they were added after it.
// Future-dated entries are not counted yet.
export function bankBalance(data, owner, profile, today = new Date()) {
    if (!profile || typeof profile.startBalance !== "number" || !profile.balanceDate) return null;
    const start = profile.balanceDate;
    const setAt = toMs(profile.balanceSetAt);
    const todayIso = iso(today);
    const counts = (r, when) => {
        if (r.owner !== owner || !when || when > todayIso) return false;
        if (when > start) return true;
        if (when < start) return false;
        const made = toMs(r.createdAt);
        return setAt == null || made == null || made > setAt;   // same day: only things added after the balance
    };
    const inc = sum(data.income.filter(i => counts(i, i.date)).map(i => i.amount));
    const out = sum(data.payments.filter(p => counts(p, p.paidOn || p.date)).map(p => p.total));
    return { start: round2(profile.startBalance), since: start, incomeSince: inc, outSince: out, now: round2(profile.startBalance + inc - out) };
}

// Where the balance should land at the end of the current month, from a monthSummary of that month.
export function projectedMonthEnd(balanceNow, s) {
    const moreIncome = Math.max(0, round2(s.incomeEstimate - s.incomeActual));
    const moreSpending = Math.max(0, round2(s.variableEstimate - s.outNonBill));
    return { moreIncome, billsLeft: s.billsUnpaid, moreSpending, end: round2(balanceNow + moreIncome - s.billsUnpaid - moreSpending) };
}

// ---------- Sending money to the partner (PayPal) ----------
// US personal payments: free from a bank account or PayPal balance; cards cost 2.9% + a fixed fee.
// Default card fee matches what PayPal actually charged ($3.20 on $100); each person can change it in Settings.
export const PAYPAL_FEES = {
    bank:   { label: "Bank or PayPal balance (free)", pct: 0, fixed: 0 },
    card:   { label: "Card (2.9% + $0.30)", pct: 2.9, fixed: 0.30 },   // matches a real $100 transfer: $3.20 fee
    custom: { label: "Other fee (type it in)" }
};
export function paypalFee(amount, method, pct, fixed) {
    const a = Number(amount);
    if (!(a > 0)) return 0;
    const f = PAYPAL_FEES[method];
    if (!f || method === "custom") return null;
    const p = method === "card" && pct != null ? Number(pct) : f.pct;
    const x = method === "card" && fixed != null ? Number(fixed) : f.fixed;
    return round2(a * p / 100 + x);
}
// feePaidBy "me": fee added on top (partner gets the full amount). "partner": fee taken out of what they get.
export function transferSplit(amount, fee, feePaidBy) {
    const a = round2(Number(amount) || 0), f = round2(Number(fee) || 0);
    return feePaidBy === "partner"
        ? { total: a, received: round2(Math.max(0, a - f)), fee: f }
        : { total: round2(a + f), received: a, fee: f };
}
// Each transfer is stored once, by the sender, as money out. This turns it into money in for the receiver.
export function transferIncome(payments, names = {}) {
    return payments.filter(p => p.toOwner && Number(p.received) > 0).map(p => ({
        id: "tr-" + p.id, owner: p.toOwner, date: p.date, amount: round2(p.received),
        source: `${p.method || "PayPal"} from ${names[p.owner] || p.owner}`, note: p.note || "",
        transfer: true, fromOwner: p.owner, createdAt: p.createdAt
    }));
}

// PayPal fees a person actually lost: on what they sent when they paid the fee, plus on what they
// received when the fee was taken out of their side.
export function feesBorneBy(payments, owner, prefix) {
    return sum(payments.filter(p => p.toOwner && String(p.date).startsWith(prefix) &&
        ((p.owner === owner && p.feePaidBy !== "partner") || (p.toOwner === owner && p.feePaidBy === "partner")))
        .map(p => Number(p.fee) || 0));
}
