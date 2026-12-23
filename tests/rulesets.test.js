/**
 * Worldwide rulebook presets, distance units, and localStorage migration.
 * Run: node tests/rulesets.test.js
 */
"use strict";

var assert = require("assert");
var E = require("../engine.js");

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

eq(E.RULESET_IDS.join(","), "ca,us,uk,au,nz,custom");
eq(E.listRulesets().length, 6);
eq(E.resolveRules({}).id, "ca", "missing ruleset defaults to Canada");
eq(E.resolveRules({ ruleset: "nope" }).id, "ca", "unknown ruleset defaults to Canada");

var ca = E.resolveRules({ ruleset: "ca" });
eq(ca.maxDuty, 12);
eq(ca.restHome, 12);
eq(ca.restAway, 10);
eq(ca.cap7, 60);
eq(ca.cap28, 192);

var us = E.resolveRules({ ruleset: "us" });
eq(us.maxDuty, 12);
eq(us.restHome, 10);
eq(us.capMonth, 276);

var uk = E.resolveRules({ ruleset: "uk" });
eq(uk.maxDuty, 12);
eq(uk.restHome, 12);
eq(uk.restAway, 12);
eq(uk.cap7, 72);
eq(uk.maxConsecutiveTurns, 13);

var au = E.resolveRules({ ruleset: "au" });
eq(au.maxDuty, 12);
eq(au.restHome, 12);
eq(au.restAway, 11);
var auCustom = E.resolveRules({ ruleset: "au", auMaxDuty: "11.5", auRestHome: "11", auRestAway: "10" });
eq(auCustom.maxDuty, 11.5);
eq(auCustom.restHome, 11);
eq(auCustom.restAway, 10);

var nz = E.resolveRules({ ruleset: "nz" });
eq(nz.maxDuty, 12);
eq(nz.restHome, 12);
eq(nz.restAway, 12);
eq(nz.maxConsecutiveTurns, 12);
var nzCustom = E.resolveRules({ ruleset: "nz", nzRestHome: "10", nzRestAway: "10" });
eq(nzCustom.restHome, 10);
eq(nzCustom.restAway, 10);

var homeTrip = E.normalizeTrip({
  date: "2026-06-15", onTime: "06:00", offTime: "16:00", terminalType: "home"
});
var awayTrip = E.normalizeTrip({
  date: "2026-06-15", onTime: "06:00", offTime: "16:00", terminalType: "away", roomReadyTime: "17:00"
});

E.setRules(E.resolveRules({ ruleset: "ca" }));
var caHome = E.tripRest(homeTrip);
eq(caHome.baseHours, 12);
check(Math.abs(hoursBetween(caHome.start, caHome.restUp) - 12) < 1e-6, "Canada home rest stays 12 h");
var caAway = E.tripRest(awayTrip);
eq(caAway.baseHours, 10);
eq(caAway.start.getHours(), 17, "Canada away rest still starts at room-ready");

E.setRules(E.resolveRules({ ruleset: "us" }));
eq(E.tripRest(homeTrip).baseHours, 10);
eq(E.tripRest(awayTrip).baseHours, 10);

E.setRules(E.resolveRules({ ruleset: "uk" }));
var ukHome = E.tripRest(homeTrip);
eq(ukHome.baseHours, 12);
check(Math.abs(hoursBetween(ukHome.start, ukHome.restUp) - 12) < 1e-6, "UK rest is 12 h");
var ukAway = E.tripRest(awayTrip);
eq(ukAway.baseHours, 12);
eq(ukAway.start.getHours(), 16, "UK rest starts at booking off, not room-ready");

E.setRules(E.resolveRules({ ruleset: "au" }));
eq(E.tripRest(homeTrip).baseHours, 12);
eq(E.tripRest(awayTrip).baseHours, 11);

E.setRules(E.resolveRules({ ruleset: "nz" }));
eq(E.tripRest(homeTrip).baseHours, 12);
eq(E.tripRest(awayTrip).baseHours, 12);

E.setRules(E.resolveRules({ ruleset: "custom", customRestHome: "9", customRestAway: "8", customMaxDuty: "11" }));
eq(E.getRules().maxDuty, 11);
eq(E.tripRest(homeTrip).baseHours, 9);
eq(E.tripRest(awayTrip).baseHours, 8);

var longTrip = E.normalizeTrip({
  date: "2026-06-16", onTime: "06:00", offTime: "19:00", terminalType: "home"
});
["ca", "us", "uk", "au", "nz", "custom"].forEach(function (id) {
  E.setRules(E.resolveRules({ ruleset: id }));
  var c = E.computeTrip(longTrip, [longTrip]);
  check(c.dutyHours > 12, id + " duty hours");
  check(c.flags.some(function (f) { return f.level === "block"; }), id + " flags a trip over max duty");
  check(c.rest && c.rest.restUp, id + " still computes rest");
});

var now = E.R.parseLocal("2026-06-20T12:00");
["ca", "us", "uk", "au", "nz", "custom"].forEach(function (id) {
  var st = E.status([homeTrip, awayTrip], now, { ruleset: id });
  eq(st.rules.id, id);
  check(st.h7 >= 0, id + " status 7-day total");
  check(Array.isArray(st.warnings), id + " warnings array");
});

var ukStatus = E.status([homeTrip], now, { ruleset: "uk" });
eq(ukStatus.rules.cap7, 72);
check(ukStatus.consecutive, "UK tracks consecutive turns");

eq(E.autoDistanceUnit("us"), "mi");
eq(E.autoDistanceUnit("uk"), "mi");
eq(E.autoDistanceUnit("ca"), "km");
eq(E.autoDistanceUnit("au"), "km");
eq(E.autoDistanceUnit("nz"), "km");
eq(E.resolveDistanceUnit({ ruleset: "us", distanceUnit: "auto" }), "mi");
eq(E.resolveDistanceUnit({ ruleset: "ca", distanceUnit: "auto" }), "km");
eq(E.resolveDistanceUnit({ ruleset: "ca", distanceUnit: "mi" }), "mi");
eq(E.distanceLabel("km"), "Kilometres");
eq(E.distanceLabel("mi", { short: true }), "mi");

var legacyRaw = JSON.stringify({
  version: 1,
  trips: [{
    id: "old",
    date: "2026-06-15",
    onTime: "06:00",
    offTime: "14:45",
    terminalType: "home",
    bookedRest: 8.75,
    miles: 140,
    notes: "legacy"
  }],
  settings: { homeTerminal: "Yard", ruleset: "ca" }
});
var legacyBook = E.unpackBook(legacyRaw);
eq(legacyBook.trips[0].miles, 140, "saved distance numbers are not converted");
eq(legacyBook.trips[0].bookedRest, 8.75);
eq(legacyBook.settings.ruleset, "ca");
eq(legacyBook.settings.homeTerminal, "Yard");
eq(legacyBook.settings.distanceUnit, "mi", "older books keep miles");
E.setRules(E.resolveRules(legacyBook.settings));
eq(E.tripRest(legacyBook.trips[0]).baseHours, 12, "legacy Canada rest is unchanged");

var missingRules = E.unpackBook(JSON.stringify({
  trips: [{ id: "x", date: "2026-06-15", onTime: "07:00", offTime: "15:00", terminalType: "away" }],
  settings: { homeTerminal: "Home" }
}));
eq(missingRules.settings.ruleset, "ca");
eq(missingRules.trips[0].terminalType, "away");

var fresh = E.migrateSettings({}, { legacyBook: false });
eq(fresh.ruleset, "ca");
eq(fresh.distanceUnit, "auto");

var packed = E.packBook({
  trips: [homeTrip],
  settings: { ruleset: "uk", distanceUnit: "auto" }
});
var round = E.unpackBook(JSON.stringify(packed));
eq(round.settings.ruleset, "uk");
eq(round.settings.distanceUnit, "auto");
eq(round.trips[0].onTime, "06:00");

E.setRules(E.resolveRules({ ruleset: "ca" }));
console.log("rulesets.test.js: " + passed + " checks passed");
