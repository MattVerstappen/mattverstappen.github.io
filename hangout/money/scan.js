// Reads a receipt, bill/invoice or pay stub photo with Gemini (Firebase AI Logic) and
// returns clean values for the matching form. Nothing is saved: the photo is sent once,
// read, and thrown away. The person always checks the filled form before saving.
import { CATEGORIES, FREQUENCIES, round2, paypalFee } from "./calc.js?v=20261218b";

const SDK = "13.4.0";
const MAX_SIDE = 1600;          // shrink photos to this many pixels on the long side
const MAX_BYTES = 15 * 1024 * 1024;

let aiMod = null;
const models = {};

async function loadAi() {
    if (!aiMod) aiMod = await import(`https://www.gstatic.com/firebasejs/${SDK}/firebase-ai.js`);
    return aiMod;
}

const catHelp = CATEGORIES.map(c => `${c.id} (${c.label})`).join(", ");

function schemaFor(kind, Schema) {
    const s = (description) => Schema.string({ description });
    const n = (description) => Schema.number({ description });
    if (kind === "receipt" || kind === "transfer") {
        return Schema.object({
            properties: {
                readable: Schema.boolean({ description: "false if this is not a readable receipt or money transfer" }),
                docType: s("'money transfer' if money was sent to or received from a person (PayPal, Venmo, Zelle, Cash App, a bank transfer to a person); otherwise 'store receipt'"),
                direction: s("For a money transfer: 'sent' if the account owner sent the money, 'received' if they received it"),
                recipient: s("For a money transfer: name of the other person"),
                sentAmount: n("For a money transfer: the amount sent to the person, before any fee (e.g. 'Sent to ...')"),
                fee: n("For a money transfer: the fee charged; 0 if none shown"),
                fundingSource: s("For a money transfer: how it was paid, one word: 'card' (debit or credit card), 'bank', 'balance' (PayPal balance) or 'other'. Never include card or account numbers."),
                transactionId: s("Transaction ID or reference number, if shown"),
                merchant: s("Store or business name, short and tidy, e.g. 'HEB' or 'Shell'"),
                date: s("Purchase date as YYYY-MM-DD"),
                subtotal: n("Amount before sales tax"),
                tax: n("Sales tax charged; 0 if none shown"),
                total: n("Final amount paid, including tax, tip or transfer fee"),
                category: s(`Best matching category id, one of: ${catHelp}`),
                summary: s("Up to 6 words describing what was bought")
            },
            optionalProperties: ["direction", "recipient", "sentAmount", "fee", "fundingSource", "transactionId", "merchant", "date", "subtotal", "tax", "total", "category", "summary"]
        });
    }
    if (kind === "bill") {
        return Schema.object({
            properties: {
                readable: Schema.boolean({ description: "false if this is not a readable bill or invoice" }),
                biller: s("Company or person billing, short, e.g. 'Austin Energy'"),
                amountDue: n("Total amount due now"),
                dueDate: s("Payment due date as YYYY-MM-DD"),
                category: s(`Best matching category id, one of: ${catHelp}`),
                frequency: s(`How often this bill repeats, one of: ${Object.keys(FREQUENCIES).join(", ")}. Utilities, rent, phone, insurance and subscriptions are usually monthly.`),
                accountHint: s("Only the LAST 4 characters of the account number, e.g. 'acct ending 1234'. Never the full number.")
            },
            optionalProperties: ["biller", "amountDue", "dueDate", "category", "frequency", "accountHint"]
        });
    }
    return Schema.object({
        properties: {
            readable: Schema.boolean({ description: "false if this is not a readable pay stub or payment confirmation" }),
            employer: s("Employer or payer name"),
            payDate: s("Pay date / check date as YYYY-MM-DD"),
            netPay: n("Take-home (net) pay for this pay period"),
            grossPay: n("Gross pay for this pay period"),
            periodStart: s("Pay period start as YYYY-MM-DD"),
            periodEnd: s("Pay period end as YYYY-MM-DD")
        },
        optionalProperties: ["employer", "payDate", "netPay", "grossPay", "periodStart", "periodEnd"]
    });
}

async function getModel(app, kind, modelName) {
    const key = kind + "|" + modelName;
    if (models[key]) return models[key];
    const { getAI, getGenerativeModel, GoogleAIBackend, Schema } = await loadAi();
    const ai = getAI(app, { backend: new GoogleAIBackend() });
    models[key] = getGenerativeModel(ai, {
        model: modelName,
        generationConfig: { responseMimeType: "application/json", responseSchema: schemaFor(kind, Schema), temperature: 0 }
    });
    return models[key];
}

const readAsBase64 = blob => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1]);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
});

// Shrinks big phone photos (faster upload, same accuracy). PDFs and unusual formats are sent as-is.
async function toPart(file) {
    if (file.size > MAX_BYTES * 3) throw new Error("That file is too large. Try a screenshot or a smaller photo.");
    if (file.type === "application/pdf") {
        if (file.size > MAX_BYTES) throw new Error("That PDF is too large (15 MB max).");
        return { inlineData: { data: await readAsBase64(file), mimeType: "application/pdf" } };
    }
    try {
        const bmp = await createImageBitmap(file);
        const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(bmp.width * scale);
        canvas.height = Math.round(bmp.height * scale);
        canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(res => canvas.toBlob(res, "image/jpeg", 0.85));
        return { inlineData: { data: await readAsBase64(blob), mimeType: "image/jpeg" } };
    } catch {
        if (file.size > MAX_BYTES) throw new Error("Could not shrink that photo. Try a screenshot instead.");
        return { inlineData: { data: await readAsBase64(file), mimeType: file.type || "image/jpeg" } };
    }
}

const isDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s));
const num = v => (typeof v === "number" && isFinite(v) && v >= 0 ? round2(v) : null);
const cleanCat = (id, fallback) => (CATEGORIES.some(c => c.id === id) ? id : fallback);
const tidy = s => (typeof s === "string" ? s.trim().replace(/\s+/g, " ").slice(0, 60) : "");

function prompt(kind, today, stateName) {
    const what = { receipt: "receipt (a store receipt, or possibly a money transfer such as a PayPal payment to a person)",
        transfer: "money transfer receipt or screenshot (for example a PayPal payment to a person)", bill: "bill or invoice" }[kind] || "pay stub";
    const base = `Today is ${today}. The person lives in ${stateName}, USA. Read the attached ${what} and fill in the fields. ` +
        `If the year is missing from a date, assume the most recent past date (for receipts and pay stubs) or the next upcoming date (for bills). ` +
        `Use plain numbers without $ signs. Leave a field out if it is not on the document; do not guess amounts.`;
    return base;
}

const isTransfer = raw => /transfer/i.test(String(raw.docType || ""));

// A PayPal (or similar) transfer -> values for the "Send to partner" form.
function transferValues(raw, card) {
    if (/receiv/i.test(String(raw.direction || ""))) {
        return { ok: false, message: "This shows money you received. The person who sent it records it on their Send tab, and it then shows up for you automatically." };
    }
    let sent = num(raw.sentAmount), fee = num(raw.fee) ?? 0, total = num(raw.total);
    if (sent == null && total != null) sent = round2(total - fee);
    if (sent == null) return { ok: false, message: "Found the transfer but not the amount. Please type it." };
    // Fee added on top (total = sent + fee) or taken out of what the other person gets (total = sent).
    const feePaidBy = fee > 0 && total != null && Math.abs(total - sent) <= 0.01 ? "partner" : "me";
    const src = String(raw.fundingSource || "").toLowerCase();
    let method = "custom";
    if (fee === 0) method = "bank";
    else if (/card/.test(src) && Math.abs(paypalFee(sent, "card", card.pct, card.fixed) - fee) <= 0.02) method = "card";
    const v = { amount: sent, method, fee: round2(fee), feePaidBy, note: tidy(raw.transactionId) ? `PayPal ID ${tidy(raw.transactionId)}` : "" };
    if (isDate(raw.date)) v.date = raw.date;
    return { ok: true, values: v, recipient: tidy(raw.recipient) };
}

// Turns the model's answer into form values. `rate` is the person's sales tax %; `card` their PayPal card fee.
export function toFormValues(kind, raw, rate, card = { pct: 2.9, fixed: 0.30 }) {
    if (!raw || raw.readable === false) return { ok: false, message: "Couldn't read that. Try a clearer, flatter photo with the whole document in frame." };
    if (kind === "transfer") {
        if (!isTransfer(raw)) return { ok: false, message: "This looks like a store receipt, not a transfer. Scan it on the Money out tab." };
        return transferValues(raw, card);
    }
    if (kind === "receipt" && isTransfer(raw)) {
        const t = transferValues(raw, card);
        return t.ok ? { ...t, switchTo: "transfer" } : t;      // a transfer scanned on Money out moves to the Send tab
    }
    if (kind === "receipt") {
        const subtotal = num(raw.subtotal), tax = num(raw.tax), total = num(raw.total);
        const v = { name: tidy(raw.merchant) || tidy(raw.summary) || "Receipt", category: cleanCat(raw.category, "other"), taxable: false, note: tidy(raw.summary) };
        if (isDate(raw.date)) v.date = raw.date;
        if (subtotal != null && tax > 0 && total != null && Math.abs(round2(subtotal * (1 + rate / 100)) - total) <= 0.05) {
            v.amount = subtotal; v.taxable = true;                // tax matches the person's rate: let the app add it
        } else if (total != null) {
            v.amount = total;                                    // tax already included in the total
            if (tax > 0) v.note = [v.note, `incl. $${tax.toFixed(2)} tax`].filter(Boolean).join(" - ");
        } else if (subtotal != null) {
            v.amount = subtotal;
        }
        return { ok: v.amount != null, values: v, message: v.amount != null ? "" : "Found the receipt but not the total. Please type the amount." };
    }
    if (kind === "bill") {
        const v = { name: tidy(raw.biller) || "Bill", category: cleanCat(raw.category, "other"),
            frequency: FREQUENCIES[raw.frequency] ? raw.frequency : "monthly", taxable: false, notes: tidy(raw.accountHint) };
        if (num(raw.amountDue) != null) v.amount = num(raw.amountDue);
        if (isDate(raw.dueDate)) v.anchorDate = raw.dueDate;
        return { ok: v.amount != null, values: v, message: v.amount != null ? "" : "Found the bill but not the amount due. Please type it." };
    }
    const v = { source: tidy(raw.employer) };
    if (num(raw.netPay) != null) v.amount = num(raw.netPay);
    if (isDate(raw.payDate)) v.date = raw.payDate; else if (isDate(raw.periodEnd)) v.date = raw.periodEnd;
    if (num(raw.grossPay) != null) v.note = `Gross $${num(raw.grossPay).toFixed(2)}`;
    return { ok: v.amount != null, values: v, message: v.amount != null ? "" : "Found the pay stub but not the take-home pay. Please type it." };
}

export async function scanDocument({ app, kind, file, modelName, rate, stateName, today, card }) {
    const part = await toPart(file);
    const model = await getModel(app, kind, modelName);
    let res;
    try {
        res = await model.generateContent([prompt(kind, today, stateName), part]);
    } catch (ex) {
        const m = String(ex && (ex.message || ex.code) || ex);
        if (/app[- ]?check/i.test(m)) throw new Error("Scanning is blocked by App Check. Finish the App Check step in finance/README.md.");
        if (/not been used|disabled|api-not-enabled|PERMISSION_DENIED|403/i.test(m)) throw new Error("AI Logic isn't turned on for this Firebase project yet. See finance/README.md, step 7.");
        if (/quota|429|RESOURCE_EXHAUSTED/i.test(m)) throw new Error("Free scanning limit reached for now. Try again in a minute, or type it in.");
        throw new Error("Scanning failed: " + m.slice(0, 160));
    }
    let raw;
    try { raw = JSON.parse(res.response.text()); } catch { raw = null; }
    return toFormValues(kind, raw, rate, card);
}
