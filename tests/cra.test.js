/**
 * CRA TL2 simplified-method meal claims, AFHT grouping, and CSV export.
 * Run: node tests/cra.test.js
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

eq(E.CRA_DEFAULTS.mealRate, 23);
eq(E.CRA_DEFAULTS.deductionPct, 50);

eq(E.craMealsFromHours(0), 0);
eq(E.craMealsFromHours(3.99), 0);
eq(E.craMealsFromHours(4), 1);
eq(E.craMealsFromHours(7.99), 1);
eq(E.craMealsFromHours(8), 2);
eq(E.craMealsFromHours(12), 3);
eq(E.craMealsFromHours(16), 3, "still capped at 3 meals in the first 24 h");
eq(E.craMealsFromHours(24), 3);
eq(E.craMealsFromHours(27.9), 3);
eq(E.craMealsFromHours(28), 4);
eq(E.craMealsFromHours(32), 5);
eq(E.craMealsFromHours(36), 6);
eq(E.craMealsFromHours(48), 6);
eq(E.craMealsFromHours(57), 8, "57 h = 3 + 3 + 2 meals under the 4-hour / 24-hour rule");

var claim = E.craClaimAmounts(3, { craMealRate: 23, craDeductionPct: 50 });
eq(claim.gross, 69);
eq(claim.deductible, 34.5);

var custom = E.craClaimAmounts(2, { craMealRate: 24, craDeductionPct: 50 });
eq(custom.gross, 48);
eq(custom.deductible, 24);

eq(E.craMealsVisible({ ruleset: "ca" }), true);
eq(E.craMealsVisible({ ruleset: "us" }), false);
eq(E.craMealsVisible({ ruleset: "us", craMealsVisible: "on" }), true);
eq(E.craMealsVisible({ ruleset: "ca", craMealsVisible: "off" }), false);

var migrated = E.migrateSettings({ ruleset: "ca" });
eq(migrated.craMealRate, 23);
eq(migrated.craDeductionPct, 50);
eq(migrated.craMealsVisible, "auto");

function trip(fields) {
  return E.normalizeTrip(fields);
}

var outbound = trip({
  id: "out1", date: "2026-03-10", origin: "Home", destination: "AFHT-A",
  onTime: "06:00", offTime: "14:30", terminalType: "away"
});
var inbound = trip({
  id: "in1", date: "2026-03-11", origin: "AFHT-A", destination: "Home",
  onTime: "08:00", offTime: "16:00", terminalType: "home"
});
var local = trip({
  id: "yard1", date: "2026-03-12", origin: "Home", destination: "Home",
  onTime: "07:00", offTime: "15:00", terminalType: "home"
});
var turn = trip({
  id: "turn1", date: "2026-04-02", origin: "Home", destination: "AFHT-B",
  onTime: "05:00", offTime: "18:30", terminalType: "home"
});
var outB = trip({
  id: "outB", date: "2026-04-10", origin: "Home", destination: "AFHT-B",
  onTime: "20:00", offTime: "05:00", terminalType: "away"
});
var inB = trip({
  id: "inB", date: "2026-04-11", origin: "AFHT-B", destination: "Home",
  onTime: "18:00", offTime: "03:30", terminalType: "home"
});
var openAway = trip({
  id: "open1", date: "2026-05-01", origin: "Home", destination: "AFHT-A",
  onTime: "09:00", offTime: "17:00", terminalType: "away"
});

var settings = { homeTerminal: "Home", ruleset: "ca", craMealRate: 23, craDeductionPct: 50 };
var rows = E.craAbsencesFromBook([outbound, inbound, local, turn, outB, inB, openAway], settings, {});
eq(rows.length, 4, "yard trip is skipped; three closed absences plus one open away trip");

var first = rows.filter(function (r) { return r.tripIds.indexOf("out1") >= 0; })[0];
check(first, "paired outbound/return");
eq(first.afht, "AFHT-A");
eq(first.onDate, "2026-03-10");
eq(first.onTime, "06:00");
eq(first.offDate, "2026-03-11");
eq(first.offTime, "16:00");
eq(first.hoursAway, 34);
eq(first.meals, 5, "34 h = 3 meals in first 24 h + 2 meals in the next 10 h");
eq(first.gross, 115);
eq(first.deductible, 57.5);
eq(first.eligible, true);

var sameDay = rows.filter(function (r) { return r.tripIds.indexOf("turn1") >= 0; })[0];
eq(sameDay.afht, "AFHT-B");
eq(sameDay.hoursAway, 13.5);
eq(sameDay.meals, 3);

var secondB = rows.filter(function (r) { return r.tripIds.indexOf("outB") >= 0; })[0];
eq(secondB.afht, "AFHT-B");
eq(secondB.offDate, "2026-04-12");
check(secondB.hoursAway > 31 && secondB.hoursAway < 32, "overnight return rolls to the next day");
eq(secondB.meals, 4);

var open = rows.filter(function (r) { return r.open; })[0];
eq(open.afht, "AFHT-A");
eq(open.eligible, false);
eq(open.meals, 0);

var sum = E.craSummary(rows, "2026", settings);
eq(sum.trips, 3);
eq(sum.meals, 5 + 3 + 4);
eq(sum.gross, 12 * 23);
eq(sum.deductible, 12 * 23 * 0.5);
eq(sum.destinations.length, 2);
eq(sum.destinations[0].afht, "AFHT-A");
eq(sum.destinations[0].trips, 1);
eq(sum.destinations[1].afht, "AFHT-B");
eq(sum.destinations[1].trips, 2);
eq(sum.destinations[1].meals, 7);

var manuals = [{
  id: "m1", onDate: "2025-12-30", onTime: "22:00", offDate: "2025-12-31", offTime: "10:00",
  afht: "AFHT-C", notes: "Manual punch"
}];
var withManual = E.craAbsencesFromBook([outbound, inbound], settings, { craManualTrips: manuals });
eq(withManual.length, 2);
var man = withManual.filter(function (r) { return r.manual; })[0];
eq(man.afht, "AFHT-C");
eq(man.hoursAway, 12);
eq(man.meals, 3);
eq(man.year, "2025");

var years = E.craYears(withManual);
eq(years.join(","), "2026,2025");
eq(E.craSummary(withManual, "2025", settings).trips, 1);
eq(E.craSummary(withManual, "all", settings).trips, 2);

var ovId = first.id;
var overridden = E.craAbsencesFromBook([outbound, inbound], settings, {
  craOverrides: {
    [ovId]: { meals: 2, notes: "Ate two meals", afht: "AFHT-A" }
  }
});
eq(overridden[0].meals, 2);
eq(overridden[0].autoMeals, 5);
eq(overridden[0].notes, "Ate two meals");
eq(overridden[0].gross, 46);

var csv = E.craToCSV(rows, "2026", settings);
check(csv.indexOf("CRA TL2 simplified method log") >= 0);
check(csv.indexOf("AFHT / Destination") >= 0);
check(csv.indexOf("AFHT-A") >= 0);
check(csv.indexOf("AFHT-B") >= 0);
check(csv.indexOf("Eligible meals") >= 0);
check(csv.indexOf("verify with your tax preparer or CRA before filing") >= 0);
var csvOverride = E.craToCSV(overridden, "2026", settings);
check(csvOverride.indexOf("Meals override") >= 0, "CSV notes flag a meals override");
check(csv.indexOf("Home") < 0 || csv.indexOf("yard") < 0);

var packed = E.packBook({
  trips: [outbound, inbound],
  settings: settings,
  craManualTrips: manuals,
  craOverrides: { [ovId]: { meals: 2, notes: "Ate two meals" } }
});
eq(packed.craManualTrips.length, 1);
eq(packed.craOverrides[ovId].meals, 2);
var unpacked = E.unpackBook(JSON.stringify(packed));
eq(unpacked.craManualTrips[0].afht, "AFHT-C");
eq(unpacked.craOverrides[ovId].notes, "Ate two meals");
eq(unpacked.settings.craMealRate, 23);

var older = E.unpackBook(JSON.stringify({ trips: [outbound], settings: { ruleset: "ca" } }));
eq(older.craManualTrips.length, 0);
eq(Object.keys(older.craOverrides).length, 0);

var reimburse = E.craSummary(rows, "2026", Object.assign({}, settings, { craReimbursement: 50 }));
eq(reimburse.afterReimbursement, 12 * 23 - 50);
eq(reimburse.deductible, Math.round((12 * 23 - 50) * 0.5 * 100) / 100);

console.log("cra.test.js: " + passed + " checks passed");
