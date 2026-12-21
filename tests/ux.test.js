/**
 * Hours & minutes, crew members, and install-helper tests.
 * Run: node tests/ux.test.js
 *
 * Durations stay decimal hours in saved trips. Hrs/Min is only how they are entered and shown.
 */
"use strict";

var assert = require("assert");
var E = require("../engine.js");
var Install = require("../install.js");

var passed = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, msg || (actual + " !== " + expected));
  passed++;
}

function hoursBetween(a, b) { return (b.getTime() - a.getTime()) / 3600000; }

// ---------- hours and minutes ----------
eq(E.joinHours("", ""), null);
eq(E.joinHours("   ", ""), null);
eq(E.joinHours("abc", "10"), null);
eq(E.joinHours("-1", "0"), null);
eq(E.joinHours("-1", "30"), null);
eq(E.joinHours("8", "45"), 8.75);
eq(E.joinHours("1.5", ""), 1.5);
eq(E.joinHours("1,5", ""), 1.5, "comma decimals still convert");
eq(E.joinHours("1", "90"), 2.5, "minutes past 59 carry into hours");
eq(E.joinHours("", "45"), 0.75);
eq(E.joinHours("0", "20"), Math.round((20 / 60) * 1e6) / 1e6);
eq(E.joinHours(8, 0), 8);

var parts = E.splitHours(8.75);
eq(parts.hours, 8);
eq(parts.minutes, 45);
eq(E.joinHours(parts.hours, parts.minutes), 8.75);
assert.deepStrictEqual(E.splitHours(""), { hours: "", minutes: "" });
assert.deepStrictEqual(E.splitHours(null), { hours: "", minutes: "" });
assert.deepStrictEqual(E.splitHours(undefined), { hours: "", minutes: "" });
passed += 3;
eq(E.splitHours("10.5").hours, 10);
eq(E.splitHours("10.5").minutes, 30);
eq(E.splitHours(0.25).minutes, 15);
eq(E.splitHours(1.5).hours, 1);
eq(E.splitHours(1.5).minutes, 30);

// Every whole-minute duration round-trips through the fields and back to the same decimal.
for (var mins = 0; mins <= 72 * 60; mins++) {
  var stored = E.joinHours(Math.floor(mins / 60), mins % 60);
  var shown = E.splitHours(stored);
  eq(shown.hours, Math.floor(mins / 60));
  eq(shown.minutes, mins % 60);
  eq(E.joinHours(shown.hours, shown.minutes), stored);
}

eq(E.formatHours(8.75), "8h 45m");
eq(E.formatHours(8.75, { withDecimal: true }), "8h 45m (8.75 hrs)");
eq(E.formatHours(8 + 5 / 60), "8h 05m");
eq(E.formatHours(null), "—");
eq(E.formatHours(""), "—");

var claims = E.normalizeClaims([{ type: "TT", hours: "1.5", amount: "52.5" }, { type: "", hours: "", amount: "" }]);
eq(claims.length, 1);
eq(claims[0].hours, 1.5, "claim hours stay a decimal number");
eq(claims[0].amount, 52.5);
var claimLabel = E.claimsText(claims);
check(claimLabel.indexOf("1h 30m") >= 0, "claims show hours and minutes");
check(claimLabel.indexOf("1.50h") >= 0, "claims keep a payroll decimal");
check(claimLabel.indexOf("$52.50") >= 0, claimLabel);
var totals = E.claimsTotals(E.normalizeClaims([
  { type: "TT", hours: "1.5", amount: 10 },
  { type: "FTD", hours: 1, amount: 5 }
]));
eq(totals.hours, 2.5);
eq(totals.amount, 15);

// Legacy decimal records are not rewritten on load, and they match Hrs/Min entry.
var legacyRaw = JSON.stringify({
  version: 1,
  trips: [{
    id: "old",
    date: "2026-06-15",
    onTime: "06:00",
    offTime: "14:45",
    terminalType: "home",
    bookedRest: 8.75,
    heldAway: 1.5,
    limboHours: 0.25,
    claims: [{ type: "TT", hours: 1.5, amount: 52.5 }],
    notes: "legacy"
  }],
  settings: { homeTerminal: "Yard", ruleset: "ca" }
});
var legacyBook = E.unpackBook(legacyRaw);
var oldTrip = legacyBook.trips[0];
eq(oldTrip.bookedRest, 8.75);
eq(oldTrip.heldAway, 1.5);
eq(oldTrip.limboHours, 0.25);
eq(oldTrip.claims[0].hours, 1.5);
assert.deepStrictEqual(oldTrip.crew, []);
passed++;
eq(legacyBook.settings.homeTerminal, "Yard");
eq(legacyBook.crewRoster.length, 0);
eq(E.dutyHours(oldTrip), 8.75);

E.setRules(E.resolveRules({ ruleset: "ca" }));
var hmTrip = E.normalizeTrip({
  date: "2026-06-15", onTime: "06:00", offTime: "14:45", terminalType: "home",
  bookedRest: E.joinHours(8, 45), heldAway: E.joinHours(1, 30)
});
eq(E.dutyHours(oldTrip), E.dutyHours(hmTrip));
eq(oldTrip.bookedRest, hmTrip.bookedRest);
var restA = E.tripRest(oldTrip);
var restB = E.tripRest(hmTrip);
eq(restA.available.getTime(), restB.available.getTime());
eq(restA.restUp.getTime(), restB.restUp.getTime());
eq(restA.bookedApplied, false, "8h 45m booked rest does not shorten the 12 h home rest");

var longBook = E.normalizeTrip({
  date: "2026-06-15", onTime: "06:00", offTime: "14:00", terminalType: "home",
  bookedRest: E.joinHours(24, 30)
});
var longRest = E.tripRest(longBook);
eq(longRest.bookedApplied, true);
check(Math.abs(hoursBetween(longRest.start, longRest.available) - 24.5) < 1e-6, "24h 30m booked rest");

E.setRules(E.resolveRules({ ruleset: "us" }));
var usTrip = E.normalizeTrip({
  date: "2026-06-15", onTime: "06:00", offTime: "18:00", terminalType: "home",
  limboHours: E.joinHours(1, 30)
});
eq(usTrip.limboHours, 1.5);
var usRest = E.tripRest(usTrip);
eq(usRest.extension.applied, true);
check(Math.abs(usRest.regulatoryHours - 11.5) < 1e-6, "FRA rest uses the decimal limbo hours");
E.setRules(E.resolveRules({ ruleset: "ca" }));

var custom = E.resolveRules({
  ruleset: "custom",
  customMaxDuty: String(E.joinHours(11, 30)),
  customRestHome: String(E.joinHours(10, 15)),
  customRestAway: "",
  customCap7: "",
  customCap28: ""
});
eq(custom.maxDuty, 11.5);
eq(custom.restHome, 10.25);
eq(custom.restAway, 10, "blank away rest still uses the default");
eq(custom.cap7, 60);

// ---------- crew ----------
var crewTrip = E.normalizeTrip({
  id: "t9",
  date: "2026-06-15",
  onTime: "06:00",
  offTime: "14:00",
  terminalType: "home",
  crew: [
    { role: "Engineer", name: "  Pat Singh  " },
    { role: "Conductor", name: "" },
    { role: "   ", name: "   " },
    "Jordan Lee",
    { role: "Trainee/Brakeman", name: "Sam Patel" }
  ]
});
eq(crewTrip.crew.length, 3);
eq(crewTrip.crew[0].role, "Engineer");
eq(crewTrip.crew[0].name, "Pat Singh");
eq(crewTrip.crew[1].name, "Jordan Lee");
eq(crewTrip.crew[1].role, "");
eq(E.crewText(crewTrip.crew), "Engineer Pat Singh · Jordan Lee · Trainee/Brakeman Sam Patel");

var roster = E.mergeRoster(["Pat Singh", "Sam Patel"], ["pat singh", "Jordan Lee"]);
assert.deepStrictEqual(roster, ["pat singh", "Jordan Lee", "Sam Patel"]);
passed++;
assert.deepStrictEqual(E.suggestCrew(["Pat Singh", "Jordan Lee", "Sam Patel"], "pa"), ["Pat Singh", "Sam Patel"]);
passed++;
assert.deepStrictEqual(E.suggestCrew(["Pat Singh", "Jordan Lee"], ""), ["Pat Singh", "Jordan Lee"]);
passed++;
assert.deepStrictEqual(E.suggestCrew(["A", "B", "C", "D", "E", "F", "G", "H", "I"], " ", 3), ["A", "B", "C"]);
passed++;
eq(E.suggestCrew(["Pat Singh"], "zzz").length, 0);

var packed = E.packBook({
  trips: [crewTrip],
  settings: { ruleset: "ca" },
  crewRoster: ["Pat Singh", "Jordan Lee", "Pat Singh"]
});
assert.deepStrictEqual(packed.crewRoster, ["Pat Singh", "Jordan Lee"]);
passed++;
var roundTrip = E.unpackBook(JSON.stringify(packed));
eq(roundTrip.trips[0].id, "t9");
eq(roundTrip.trips[0].crew[0].name, "Pat Singh");
eq(roundTrip.trips[0].onTime, "06:00");
assert.deepStrictEqual(roundTrip.crewRoster, ["Pat Singh", "Jordan Lee", "Sam Patel"]);
passed++;

// Older saves have no roster key. Names already on trips become quick picks.
var harvested = E.unpackBook(JSON.stringify({ trips: [crewTrip], settings: { ruleset: "ca" } }));
check(harvested.crewRoster.indexOf("Pat Singh") >= 0, "names remembered from saved trips");
check(harvested.crewRoster.indexOf("Sam Patel") >= 0, harvested.crewRoster.join(","));

var demo = E.normalizeTrip({
  id: "demo1", demo: true, date: "2026-06-15", onTime: "06:00", offTime: "14:00",
  crew: [{ role: "Engineer", name: "Example Person" }]
});
var demoBook = E.unpackBook(JSON.stringify({ trips: [demo] }));
eq(demoBook.trips[0].demo, true);
eq(demoBook.trips[0].crew[0].name, "Example Person");
eq(demoBook.crewRoster.length, 0, "example names are not offered as real coworkers");

var backup = E.makeBackup({ trips: [crewTrip], settings: { ruleset: "ca" }, crewRoster: ["Jordan Lee"] });
var restored = E.readBackup(backup);
eq(restored.trips[0].crew[0].role, "Engineer");
check(restored.crewRoster.indexOf("Jordan Lee") >= 0);
check(restored.crewRoster.indexOf("Pat Singh") >= 0);
assert.throws(function () { E.readBackup("{}"); }, /not a RailRestCrew backup/);
passed++;

var csvTrip = E.normalizeTrip({
  id: "csv1", date: "2026-06-15", onTime: "06:00", offTime: "14:45", terminalType: "home",
  bookedRest: 8.75, heldAway: 1.5, crew: [{ role: "Conductor", name: "Jordan Lee" }],
  claims: [{ type: "TT", hours: 1.5, amount: 10 }]
});
var csv = E.toCSV([csvTrip], { railroad: "CN", timeZone: "America/Winnipeg" });
check(csv.indexOf("CN") === 1 || csv.indexOf("CN") >= 0, "railroad line is kept on the CSV");
check(csv.split("\r\n")[0].indexOf("CN") >= 0, "railroad header is the first line");
check(csv.indexOf("Booked rest (h)") >= 0, "decimal booked-rest column stays for payroll");
check(csv.indexOf("Booked rest (h:mm)") >= 0);
check(csv.indexOf("8.75") >= 0);
check(csv.indexOf("8h 45m") >= 0);
check(csv.indexOf("Held away (h)") >= 0);
check(csv.indexOf("1h 30m") >= 0);
check(csv.indexOf("Crew") >= 0);
check(csv.indexOf("Conductor Jordan Lee") >= 0);
check(csv.indexOf("1h 30m, 1.50h") >= 0, "claim hours in the CSV are readable and still decimal");

// ---------- install helper ----------
var iosUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
var criosUa = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1";
var androidUa = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.6099.230 Mobile Safari/537.36";
var desktopUa = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
var ipadUa = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

eq(Install.DISMISS_KEY, "railrestcrew.installDismissed");
check(Install.DISMISS_KEY !== "railrestcrew.v1", "dismissal is not the Time Book key");

var ios = Install.installState({ ua: iosUa });
eq(ios.platform, "ios");
eq(ios.mode, "ios");
eq(ios.showBanner, true);
eq(ios.showMenu, true);
eq(ios.installed, false);
eq(ios.canNative, false);
var iosSteps = Install.instructions("ios");
eq(iosSteps.steps.length, 2);
check(/Share icon/.test(iosSteps.steps[0]) && /bottom of Safari/.test(iosSteps.steps[0]), iosSteps.steps[0]);
check(/Add to Home Screen/.test(iosSteps.steps[1]), iosSteps.steps[1]);

var iosOther = Install.installState({ ua: criosUa });
eq(iosOther.platform, "ios-other");
eq(iosOther.mode, "ios-other");
check(/Safari/.test(Install.instructions("ios-other").lead), "Chrome on iPhone is sent to Safari");
eq(Install.instructions("ios-other").steps.length, 2);

var dismissed = Install.installState({ ua: iosUa, dismissed: true });
eq(dismissed.showBanner, false, "dismiss hides the banner");
eq(dismissed.showMenu, true, "Install stays in the menu after dismiss");
eq(dismissed.installed, false);

var standalone = Install.installState({ ua: iosUa, navigatorStandalone: true, dismissed: false });
eq(standalone.installed, true);
eq(standalone.showBanner, false);
eq(standalone.showMenu, false);
eq(standalone.mode, "installed");

eq(Install.installState({ ua: androidUa, displayMode: "standalone", hasPrompt: true }).showBanner, false);
eq(Install.installState({ ua: desktopUa, displayMode: "minimal-ui" }).installed, true);
eq(Install.installState({ ua: desktopUa, standalone: true }).showMenu, false);

var native = Install.installState({ ua: androidUa, hasPrompt: true });
eq(native.platform, "android");
eq(native.mode, "native");
eq(native.canNative, true);
eq(native.showBanner, true);
eq(Install.instructions("native").steps[0], "Tap Install App.");

var manual = Install.installState({ ua: androidUa, hasPrompt: false, dismissed: false });
eq(manual.mode, "android-manual");
check(/menu/i.test(Install.instructions("android-manual").steps[0]));
check(/Install app or Add to Home screen/.test(Install.instructions("android-manual").steps[1]));

var desk = Install.installState({ ua: desktopUa });
eq(desk.mode, "desktop");
eq(desk.showBanner, true);
check(/Install RailRestCrew/.test(Install.instructions("desktop").steps[0]));
check(/bookmark/i.test(Install.instructions("desktop").steps[1]));

var deskNative = Install.installState({ ua: desktopUa, hasPrompt: true });
eq(deskNative.mode, "native", "a desktop browser that can prompt still gets the one-tap install");

eq(Install.installState({ ua: ipadUa, touchPoints: 5 }).platform, "ios");
eq(Install.installState({ ua: ipadUa, touchPoints: 0 }).platform, "desktop");

var nativeDismissed = Install.installState({ ua: androidUa, hasPrompt: true, dismissed: true });
eq(nativeDismissed.showBanner, false);
eq(nativeDismissed.showMenu, true);
eq(nativeDismissed.canNative, true, "the menu can still launch the native prompt after dismiss");

console.log("ux.test.js: " + passed + " checks passed");
