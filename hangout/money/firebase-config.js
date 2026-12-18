// Firebase project settings for the private finance tracker.
// Paste the values from Firebase console > Project settings > General > Your apps > Web app.
// These values are NOT secret - Firebase uses them to find your project. The real protection
// is the username/password login plus the rules in firestore.rules.
export const firebaseConfig = {
    apiKey: "AIzaSyAtuRQx8H-2byXTlto2o24s0k1IEOwAjRE",
    authDomain: "mdr-finance-4611c.firebaseapp.com",
    projectId: "mdr-finance-4611c",
    storageBucket: "mdr-finance-4611c.firebasestorage.app",
    messagingSenderId: "990947790157",
    appId: "1:990947790157:web:5bd2d75176e26c8b31bb04",
    measurementId: "G-6JVJF17950"
};

// Usernames are turned into "username@LOGIN_DOMAIN" behind the scenes, because Firebase logins
// need an email shape. Nothing is ever emailed to these addresses.
// If you change this, change it in firestore.rules too.
export const LOGIN_DOMAIN = "finance.matthewderekrall.com";

// The two accounts. The key (matthew / bri) is the username each person types to log in.
export const PEOPLE = {
    matthew: { name: "Matthew", state: "Texas", stateCode: "TX", defaultTaxRate: 8.25 },
    bri:     { name: "Bri",     state: "Pennsylvania", stateCode: "PA", defaultTaxRate: 6.0 }
};

// Public address of this page, used in calendar reminders so the reminder links straight here.
export const PAGE_URL = "https://matthewderekrall.com/hangout/money/";

// Receipt scanning (see README steps 7 and 8).
// Gemini model used to read receipts, bills and pay stubs. This one is fast and does not need billing.
export const AI_MODEL = "gemini-3.5-flash-lite";
// reCAPTCHA v3 SITE key (the public one) for App Check. Scanning is blocked until this is set.
export const APP_CHECK_SITE_KEY = "6LfeHkcuAAAAAJOUqTW44ncJivFawL59ax3USE7Q";
