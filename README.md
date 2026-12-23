# RailRestCrew — Time Book & Duty/Rest Calculator

Unofficial, mobile-first railroad Time Book and duty & rest calculator for rail crews worldwide.
Canada (Transport Canada Duty & Rest Period Rules) is the default rulebook. Other presets cover the US, UK, Australia, New Zealand, and a custom worldwide rulebook.
Works offline, needs no account or server, and keeps every trip in the browser on the device (localStorage).
Rulebooks are reference presets — always verify against your local collective agreement and regulator.

## Open it
- Online: host this folder on any static host (itch.io HTML5 upload, GitHub Pages). `index.html` is the entry file.
- Locally: open `index.html` in a browser.
- Phone: open the hosted link. Use **Install** in the header, or the install banner: Android Chrome can install in one tap; iPhone Safari is Share → Add to Home Screen. It then opens like an app and works offline.

## Screens
- **Status** – live on-duty / resting / available state, Rest up at, Available (and Earliest call if a call lead is set),
  rolling 7-day (60 h), 28-day (192 h), 14-day reference (112 h) and year-to-date (2,500 h reference) bars, reset-break tracker, warnings.
- **Log trip** – fast phone entry: date, train/symbol, subdivision, origin → destination, tie-up terminal (home / away / remote home),
  on-duty and off-duty times (overnight tie-ups roll to the next day automatically), next-day tick, deadhead, short claim,
  end-of-duty reason for trips over 12 h, room-ready time away from home, rest booked and held away as hours and minutes
  (stored as decimal hours, same as before), optional crew members with remembered names, miles, wage claim, notes.
  A live preview shows duty time, rest, rest up, available, undisturbed 8 h and rolling totals before saving.
  Leave the off-duty time blank to start an open trip; **Tie up now** on Status finishes it.
- **Time Book** – ledger grouped by month or semi-monthly (1–15 / 16–end), search, short-claim filter, tap a trip to edit or delete,
  CSV export, print. On phones the ledger shows as cards.
- **CRA Meals (TL2)** – Canadian simplified-method meal claim estimator. Builds round trips from home-terminal on-duty to
  home return off-duty, groups them by AFHT, and totals eligible meals for the tax year. Shown by default for Canada; can be
  turned on or hidden in Settings.
- **Rules** – plain summary of the active rulebook (Canada DRPR by default).
- **Settings** – optional home terminal, pay estimate (hourly, per mile, or per trip; rates blank by default), reset minimum 32/36 h,
  optional call lead, clock format, JSON backup/restore, CSV export, example trips, delete all.

## Rules encoded (public Transport Canada DRPR, freight rules in force 25 May 2023)
- 12 h maximum duty (s. 7.1); +45 min admin/briefing only (s. 7.6); deadhead/re-crew/wait (s. 7.7); emergency up to +4 h (s. 7.8).
- Rest extension after long duty: by the time over 12 h or until 08:00, whichever extension is shorter (ss. 7.7, 7.8).
- Rest 12 h at the home terminal (s. 8.1); 10 h away from home or at a remote home terminal (ss. 8.2, 8.3); away rest starts when the room is ready.
- 8 h undisturbed in each rest period (s. 8.4).
- Booked rest (agreement practice, e.g. up to 24 h at home) can delay availability, never shorten mandatory rest.
- 60 h / 7 days and 192 h / 28 days, rolling (ss. 9.1, 9.2); reset breaks do not zero them.
- Freight reset break: at least 32 h (36 h option) with two 8 h undisturbed periods between 22:00 and 08:00, beginning within any 7 days (s. 10.1).

## Tests
`node tests/ux.test.js`
`node tests/rulesets.test.js`
`node tests/cra.test.js`

## Files
index.html, styles.css, rules.js (DRPR engine from Canadian Crew Log), engine.js (Time Book logic), app.js (screens),
sw.js + manifest.webmanifest (offline/install on https), install.js (Add to Home Screen helper), icons/, tests/, screenshots/.

Not affiliated with any railway, regulator or union. Not an official timeslip, crew system or clearance to work.

## v1.1 — Country / ruleset and time zone
- **Settings → Country, railroad & time zone**: choose Canada — Transport Canada DRPR (default), United States — FRA Hours of Service
  (49 USC 21103 / 49 CFR 228), or Custom / other railroad (any country) with your own max duty, home/away rest, 7-day cap,
  28-day or monthly cap and reset-break hours. Optional railroad / employer name appears in the header and on printed / CSV Time Books.
- **US FRA**: 12 h max on duty; 10 h off-duty rest; limbo time (waiting for / in deadhead to final release) entered per trip — rest starts
  at final release and grows by the amount on-duty + limbo exceeds 12 h; 276 h per calendar month (progress bar); consecutive-day
  tracker (6 consecutive start days → 48 h off at home terminal; 7 → 72 h).
- **Time zone**: defaults to the device zone; pick a North American railroad zone, UTC, or type any IANA zone. The clock, rest-up,
  available, earliest-call and ledger times are shown in that zone with a short label (MST, CST, EST, PST…). Trip times are stored
  as entered wall-clock times in the selected zone; durations are true elapsed hours across daylight-saving changes.
- Header badge shows railroad (if set), active ruleset and time-zone label.
- Tests: `node tests/ux.test.js`.

## v1.11 — CRA TL2 simplified meal claims
- **CRA Meals (TL2)** tab for the simplified method in Guide T4044 and Form TL2: $23 CAD per meal by default, one meal after
  every 4 hours away from the home terminal, maximum 3 meals per 24-hour period from departure, and a 50% deduction estimate
  for railway / standard transport employees. Meal rate and deduction percent are editable in Settings.
- Round trips are built from logged Time Book trips (on-duty leaving home through off-duty back at home) and grouped by AFHT.
  Manual round trips can be added in the Meals view. CSV export and a printable TL2 summary are included.
- Estimator only — verify with a tax preparer or CRA before filing.

## v1.10 — Worldwide rulebooks
- Status, Rules and Settings have a **Country / rest rulebook** selector. Canada DRPR stays the default, so existing Canadian users see the same calculations.
- Presets: Canada DRPR, US FRA Hours of Service, UK ORR / Hidden Fatigue Limits, Australia ONRSR baseline (customisable), New Zealand baseline (customisable), and Custom / Worldwide.
- Distance can be shown in miles or kilometres, with Auto (miles for US/UK, km otherwise). Saved trip numbers are not converted.
- Older Time Books without a rulebook or distance unit keep Canada and miles.

## v1.9 — Hours & minutes, crew, install
- Durations (rest booked, held away, limbo, claim hours, custom rule hours, pay-stub hours) are entered as **Hrs** and **Min**. The Time Book still stores decimal hours, so older trips, rest math, and backups stay the same. Screens show `8h 45m` plus the decimal when it helps payroll.
- Optional **Crew members** on each trip (Engineer, Conductor, Trainee/Brakeman, or any role). Names are remembered on this device for tap-to-fill. They show on the trip card, in search, in print, and in the CSV.
- **Install** in the header, a dismissible banner, and a Settings guide: one-tap install when the browser offers it, two-step Add to Home Screen on iPhone Safari, and a short tip on a computer. Hidden when the app is already installed. Dismissal is remembered on this device.

## License & Copyright

© 2026 MoneyMakerAI. All rights reserved. No license is granted to copy, redistribute, or resell this software.
