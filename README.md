# Konark Apartment

One app for the secretary, the flat owners and the guard.

- **Gate:** the guard adds a visitor, the flat gets an alert and taps Allow or Deny, and the guard sees the answer at once.
- **Maintenance:** each flat's monthly amount, the last date to pay, and warnings to flats that have not paid.
- **Accounts:** one balance sheet that the secretary manages and every owner can read.
- **Cameras:** near-live pictures from the building's Hikvision recorder.

## What is where

| Folder | What it holds |
| --- | --- |
| `src/` | The server (Node.js and PostgreSQL) |
| `public/` | The app's screens |
| `android/` | The Android app. GitHub builds the APK from it. |
| `camera-helper/` | The small program that runs inside the building and reads the Hikvision recorder |
| `test/` | Checks for the money rules, gate flow and permissions |

## Settings on the server

| Name | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection |
| `SETUP_CODE` | Needed once, to create the first secretary account |
| `PUBLIC_URL` | The app's web address |
| `NODE_ENV` | `production` on the live server |

## Run it on a computer

```sh
npm install
DATABASE_URL=postgres://localhost/konark SETUP_CODE=TEST npm start
```

Open http://localhost:3000. To run the checks, point `DATABASE_URL` at an **empty test database**, because the tests erase it, then run `npm test`.
