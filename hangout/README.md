# Hangout (matthewderekrall.com/hangout/)

A private app for two: questions to get to know each other, plans, memories, and money. It installs on iPhone and Android from a link, with no app store.

Not linked from the site, not in `sitemap.xml`, and marked `noindex`. The code is public, so never put personal notes, dates or photos in it. Those belong in the database, which only the two logins can read.

| File | What it is |
| --- | --- |
| `index.html`, `app.js`, `hangout.css` | The app |
| `questions.js` | All the questions. Only add new ones at the END of a pack |
| `firestore.rules` | Database rules for the app and the money tracker |
| `manifest.webmanifest`, `icons/` | Name and icon once installed |
| `money/` | The money tracker (it has its own README) |

## Going live

1. **Publish the rules first.** Firebase console > Firestore Database > Rules. Replace everything with `firestore.rules`, then press Publish. The old tracker keeps working with these rules.
2. Merge the branch into `main`.
3. Open https://matthewderekrall.com/hangout/ and sign in with the same username and password as the money tracker.

## Installing

- **iPhone:** open the link in Safari, tap Share, then Add to Home Screen, then Add. Open it from the new icon and sign in there once.
- **Android:** open the link in Chrome, tap the menu, then Add to Home screen or Install.

## How it works

- **Questions:** nobody sees the other answer until both have answered. The database enforces it. There are no streaks or deadlines, and either person can skip a question for both.
- **Would you rather:** you each pick an answer and guess the other's. Keep these in the form "Would you rather A or B?" with exactly one " or ", because the buttons are made from the text.
- **Replies and ratings:** you can react or reply once both have answered. Watchlist ratings stay hidden until both have rated.
- **Notes:** left on Home and shown the next time the other person opens the app.
- **Signing in:** once per device. It lasts until Sign out is pressed, the password changes, or the browser's data is cleared.
- **Photos:** shrunk on the phone to under about 450 KB and stored in Firestore, so no billing account is needed. The shrunk copy has no location data. The free plan holds 1 GB, roughly 2,000 photos or more.
- **Who can change what:** plans, lists and savings goals are shared. Answers, memories and savings amounts can only be changed by whoever added them.
- **Savings goals** are separate from the bank balance in the money tracker.
- **Names of things:** plan types and list names are at the top of `app.js`.
- **After changing a file**, raise the `?v=` number where it is loaded so phones pick up the new version.
