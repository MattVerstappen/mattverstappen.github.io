# Private finance tracker (matthewderekrall.com/hangout/money/)

A hidden, login-protected page for Matthew (Texas) and Bri (Pennsylvania) to track bills, weekly earnings, money in and out, monthly estimates, and a joint view of both.

- Not linked from anywhere on the site, not in `sitemap.xml`, and marked `noindex` so search engines skip it.
- Real logins and a private database come from **Firebase** (free plan). The page itself is public code, but without a valid login it shows nothing and the database refuses every request.
- Each person can only add or change their own entries. Both can see everything, which is what powers the **Joint** tab.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Login screen and app shell |
| `app.js` | The app (Firebase login, live data, all screens) |
| `calc.js` | Bill schedules, averages, monthly estimates, calendar links |
| `scan.js` | Receipt, bill and pay stub scanning with Gemini |
| `tour.js` | The guided tour |
| `finance.css` | Styling (matches the main site) |
| `firebase-config.js` | **You fill this in** (step 2) |
| `../firestore.rules` | Database security rules (step 4) |

## One-time setup (about 15 minutes)

### 1. Create the Firebase project
1. Go to <https://console.firebase.google.com> and sign in with your Google account.
2. **Create a project**, name it something like `mdr-finance`. Google Analytics can be turned **off**.
3. Stay on the free **Spark** plan. Two people will never come close to its limits.

### 2. Connect the website
1. In the project, click the **Web** icon (`</>`) to add a web app. Name it `finance`. Do not tick Firebase Hosting.
2. Firebase shows a `firebaseConfig` block. Copy those six values into `hangout/money/firebase-config.js`, replacing the `PASTE_...` placeholders.
3. These values are safe to commit. They only identify the project.

### 3. Turn on logins and create the two accounts
1. **Build > Authentication > Get started**, then the **Sign-in method** tab, then enable **Email/Password** (leave "Email link" off).
2. **Users** tab, then **Add user**, twice:
   - Email `matthew@finance.matthewderekrall.com` with a strong password (12+ characters)
   - Email `bri@finance.matthewderekrall.com` with a strong password
   The emails are never used for mail. On the login page you just type the username **matthew** or **bri**.
3. **Settings** tab:
   - **User actions**: untick **Enable create (sign-up)** so nobody else can make an account, and untick **Enable deletion**.
   - **Authorized domains**: add `matthewderekrall.com` (and `www.matthewderekrall.com` if you use it).

### 4. Create the database and lock it down
1. **Build > Firestore Database > Create database**. Choose **Production mode** and a US location (for example `nam5`).
2. Open the **Rules** tab, delete what is there, paste the whole of `hangout/firestore.rules`, and click **Publish**.

### 5. (Recommended) Restrict the API key to your site
Google Cloud console > **APIs & Services > Credentials**, open the "Browser key (auto created by Firebase)", set **Application restrictions** to **Websites**, and add `https://matthewderekrall.com/*` and `http://localhost/*`.

### 6. Publish
Commit and push the `hangout` folder. The page goes live at **https://matthewderekrall.com/hangout/money/** (the old /finance/ link forwards there). Send Bri the link and her password privately (not in the same message). Each of you can change your password on the **Settings** tab.

### 7. Turn on receipt scanning (Gemini)
1. Firebase console > **AI Services > AI Logic** > **Get started**.
2. Choose **Gemini Developer API** (the no-cost option; do not link a billing account) and let it enable the APIs.
3. The model is set in `firebase-config.js` as `AI_MODEL` (default `gemini-3.5-flash-lite`, which does not need billing).

### 8. Protect scanning with App Check (required for scanning)
Firebase turns on App Check for AI Logic, so scanning only works once this is done. It stops anyone else from using your AI allowance. It uses **Fraud Defense** (formerly reCAPTCHA Enterprise), which is free for up to 10,000 checks a month with no billing account.
1. Google Cloud console (project **mdr-finance**) > search **Fraud Defense** (or reCAPTCHA) > enable the API if asked > **Create key**. Name it e.g. `finance web`, platform **Website**, domain `matthewderekrall.com`, and leave "use checkbox challenge" **off** (score-based). Copy the **key ID** (it starts with `6L`). There is no secret key with Fraud Defense.
2. Firebase console > **Security > App Check** > **Apps** tab > your web app > **Fraud Defense**, paste that key into **reCAPTCHA Enterprise site key**, open Advanced settings and set App risk to **0.3**, Save.
3. Paste the same key into `APP_CHECK_SITE_KEY` in `firebase-config.js`.
4. **Testing on your own computer (localhost):** open the page, press F12 > Console, copy the line "App Check debug token: ...", then in App Check > Apps > three-dot menu > **Manage debug tokens**, add it.

## Using it

- **On a phone**: the main tabs sit along the bottom, and Send, partner, Joint, Settings, Tour and Sign out are under **More**. Add forms stay folded until you press the add or scan button. Phone layout lives in the "Phones" part of `finance.css` (700px and narrower).
- **First login**: each person is asked once how much is in their bank account right now. That is the starting point: earnings add to it and money out (including bills marked paid) comes off it, giving a live **Bank balance now** and **Balance at end of the month** on My month and Joint. If it drifts from the real bank figure, enter the real number in **Settings > Bank balance**; nothing logged is deleted.

- **My month**: reminders (bills due in the next 7 days, weeks with no earnings entered), the four key numbers, this month's bills with **Mark paid**, and spending by category with 3-month averages.
  - **Needed at start of month** = all bills due that month (split into 1st-15th and 16th-end) + your usual non-bill spending (3-month average).
  - **End of month estimate** = expected income (your average week x weeks in the month, or what you have entered if that is higher) - bills - other spending.
- **Bills**: rent, utilities, home gas, car and renters insurance, phone, and so on. Weekly, every 2 weeks, monthly, every 3 months, yearly or one time. Each bill has an **Add to Google Calendar** button that creates a repeating reminder on its due date.
- **Income**: enter take-home pay each week. Shows your weekly average and estimated monthly income, and lists any week you skipped.
- **Money out**: log purchases like groceries, fuel and eating out. Tick **Add sales tax** to add 8.25% (Texas) or 6% (Pennsylvania) to a before-tax amount. Groceries are tax-free in both states. Bills marked paid show up here automatically.
- **Guided tour**: right after the first-login balance question, each person gets a short step-by-step tour of every tab (it switches tabs and highlights each part as it explains it). It only starts on its own once; press **Tour** at the top any time to watch it again. Keyboard: arrows to move, Esc to close.
- **Scanning**: on **Money out** (receipts), **Bills** (bills and invoices) and **Income** (pay stubs), press the Scan button, then take a photo or pick a screenshot or PDF. The form fills itself in and the filled fields are outlined in green. Check them, then press Add; nothing is saved until you do.
  - If a receipt's tax matches your rate, the amount goes in before tax with the tax box ticked. Otherwise (for example a tip was added), the full total goes in and the tax is noted.
  - Bills only keep the last 4 digits of an account number.
  - Photos are shrunk on your phone, sent to Gemini once to be read, and never stored. On the free tier Google may use what is sent to improve its products, so skip scanning anything you would rather keep private.
- **Send to (partner)**: record money you send the other person through PayPal. Pick how you pay (bank or PayPal balance is free; a card costs 2.9% + $0.30 in the US (you can change this in Settings > PayPal)) and who pays the fee; the fee fills in by itself and you can type over it. What left your account (amount + fee) comes off your balance and shows as money out; what they received shows on their side as money in. The fee is tracked per month and per year. The page can't move money itself: if the other person adds their PayPal.me name in Settings, an **Open PayPal** button opens PayPal with the amount filled in, then you press **Record transfer**.
- **(Partner)'s month**: a read-only copy of the other person's My month: their balance, reminders, bills, spending and money out.
- **Joint**: both people side by side plus combined totals, money out by category, a 6-month in/out chart, and each person's bills.
- **Settings**: tax rate (Bri can set 7% for Allegheny County or 8% for Philadelphia), weekly earnings reminder day, a **Download all my reminders (.ics)** button for any calendar app, and change password.

## Good to know

- **Forgotten password**: there is no email reset, because the addresses are not real. In Firebase console > Authentication > Users, delete that user and add them again with the same email and a new password. Their data is kept, because it is tied to the username, not the account.
- **Making the link harder to guess**: `/hangout/` is an easy path to guess. The data is safe either way, but you can rename the folder to something random (for example `/f-7q2k9x/`) and update `PAGE_URL` in `firebase-config.js`.
- **Different usernames or domain**: change `PEOPLE` / `LOGIN_DOMAIN` in `firebase-config.js` **and** the two emails in `hangout/firestore.rules`, then republish the rules.
