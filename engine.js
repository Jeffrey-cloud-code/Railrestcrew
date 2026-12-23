/**
 * RailRestCrew — calculation engine.
 * Wraps the tested Canadian Crew Log DRPR engine (rules.js; Transport Canada
 * Duty and Rest Period Rules, public text 25 Nov 2020, application document
 * 25 May 2023) and adds Time Book helpers: trip normalisation, overnight
 * tie-ups, booked rest, live status, cumulative caps, yearly total, pay
 * estimate, CSV export, CRA TL2 simplified meal claims, and backup validation.
 *
 * Canada DRPR is the default ruleset. Other presets (US FRA, UK Hidden
 * limits, Australia ONRSR baseline, New Zealand baseline, Custom) reuse the
 * same Time Book and only change rest / duty / cap math.
 *
 * Unofficial personal estimator. Not affiliated with any railway, regulator
 * or union. Does not replace the company crew system, timeslip or agreement.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./rules.js"));
  } else {
    root.RRC = factory(root.CrewRules);
  }
})(typeof self !== "undefined" ? self : this, function (R) {
  "use strict";

  var HOUR = 3600000;
  var MIN = 60000;
  var LIMITS = {
    maxDuty: 12,
    restHome: 12,
    restAway: 10,
    undisturbed: 8,
    cap7: 60,
    cap28: 192,
    cap14: 112,
    capYear: 2500,
    resetMin: 32,
    bookedRestMaxHome: 24
  };

  function num(v) {
    if (v === "" || v == null) return null;
    var n = Number(v);
    return isNaN(n) ? null : n;
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function TZ() { var g = typeof globalThis !== "undefined" ? globalThis : this; return g.RRCTZ || null; }
  function nowZ() { return TZ() ? TZ().now() : new Date(); }
  function zoned(d) { return TZ() && d ? TZ().toZone(d) : d; }
  function addH(d, h) { return zoned(new Date(d.getTime() + h * HOUR)); }
  function addDaysWall(d, n) {
    if (TZ()) return TZ().fromParts(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
  }
  function hours(a, b) { return (b.getTime() - a.getTime()) / HOUR; }
  function combine(date, time) {
    if (!date || !time) return null;
    return R.parseLocal(date + "T" + time);
  }
  function ymd(d) { return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }

  function uid() {
    return "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  /**
   * Normalise a Time Book entry.
   * Input: date (YYYY-MM-DD), onTime (HH:MM), offDate (optional), offTime.
   * Overnight: if no off date is given and the off time is earlier than the on
   * time, the tie-up is the next day. If nextDay is ticked, the tie-up is the
   * next day even when the off time is later.
   */
  function claimNum(x) {
    if (x === "" || x == null) return null;
    var n = Number(x);
    return isFinite(n) && n >= 0 ? n : null;
  }
  /** Claims: [{ type, hours, amount }]; completely blank rows are dropped. */
  function normalizeClaims(list) {
    if (!Array.isArray(list)) return [];
    return list.map(function (c) {
      c = c || {};
      return { type: String(c.type == null ? "" : c.type).trim(), hours: claimNum(c.hours), amount: claimNum(c.amount) };
    }).filter(function (c) { return c.type || c.hours != null || c.amount != null; });
  }
  function claimsTotals(claims) {
    var out = { hours: 0, amount: 0, anyHours: false, anyAmount: false, count: 0 };
    (claims || []).forEach(function (c) {
      out.count++;
      if (c.hours != null) { out.hours += c.hours; out.anyHours = true; }
      if (c.amount != null) { out.amount += c.amount; out.anyAmount = true; }
    });
    return out;
  }

  function roundHours(n) { return Math.round(n * 1e6) / 1e6; }

  /**
   * Stored decimal hours -> whole hours and minutes for the Hrs / Min fields.
   * Blank stays blank. Values round to the nearest minute (60 minutes carries).
   */
  function splitHours(value) {
    if (value === "" || value == null) return { hours: "", minutes: "" };
    var n = Number(String(value).trim().replace(",", "."));
    if (!isFinite(n)) return { hours: "", minutes: "" };
    var neg = n < 0;
    var abs = Math.abs(n);
    var h = Math.floor(abs + 1e-9);
    var m = Math.round((abs - h) * 60);
    if (m === 60) { h += 1; m = 0; }
    return { hours: neg ? -h : h, minutes: m };
  }

  /**
   * Hrs + Min entry -> decimal hours for storage, or null if both are blank
   * or not a number. A decimal typed in Hrs (for example 1.5) still works.
   * Minutes past 59 carry into hours. Trips keep storing this decimal so
   * older Time Books and every rest / pay calculation stay unchanged.
   */
  function joinHours(hours, minutes) {
    var hs = String(hours == null ? "" : hours).trim().replace(",", ".");
    var ms = String(minutes == null ? "" : minutes).trim().replace(",", ".");
    if (!hs && !ms) return null;
    var h = hs === "" ? 0 : Number(hs);
    var m = ms === "" ? 0 : Number(ms);
    if (!isFinite(h) || !isFinite(m) || h < 0 || m < 0) return null;
    var whole = Math.floor(h + 1e-9);
    var fracMin = (h - whole) * 60;
    var totalMin = Math.round(whole * 60 + fracMin + m);
    return roundHours(totalMin / 60);
  }

  /** "8h 45m" or, with withDecimal, "8h 45m (8.75 hrs)" for payroll. */
  function formatHours(hours, opts) {
    opts = opts || {};
    if (hours === "" || hours == null) return "—";
    var n = Number(hours);
    if (!isFinite(n)) return "—";
    var pretty = R.formatDuration(n);
    if (!opts.withDecimal) return pretty;
    return pretty + " (" + n.toFixed(2) + " hrs)";
  }

  /** "TT (1h 30m, 1.50h, $52.50) · FTD ($25.00)" */
  function claimsText(claims) {
    return (claims || []).map(function (c) {
      var bits = [];
      if (c.hours != null) bits.push(R.formatDuration(c.hours) + ", " + (Math.round(c.hours * 100) / 100).toFixed(2) + "h");
      if (c.amount != null) bits.push("$" + c.amount.toFixed(2));
      return (c.type || "Claim") + (bits.length ? " (" + bits.join(", ") + ")" : "");
    }).join(" · ");
  }

  var CREW_ROLES = ["Engineer", "Conductor", "Trainee/Brakeman", "Brakeman", "Pilot"];

  /** Crew on a trip: [{ role, name }]. Blank names are dropped. A plain string is just a name. */
  function normalizeCrew(list) {
    if (typeof list === "string") {
      list = list.split(/[,;\n]/).map(function (s) { return { role: "", name: s }; });
    }
    if (!Array.isArray(list)) return [];
    return list.map(function (c) {
      if (typeof c === "string") return { role: "", name: String(c).trim().slice(0, 80) };
      c = c || {};
      return {
        role: String(c.role == null ? "" : c.role).trim().slice(0, 40),
        name: String(c.name == null ? "" : c.name).trim().slice(0, 80)
      };
    }).filter(function (c) { return c.name; });
  }

  function crewText(crew) {
    return normalizeCrew(crew).map(function (c) {
      return c.role ? c.role + " " + c.name : c.name;
    }).join(" · ");
  }

  /**
   * Remembered crew names. Newly typed names (incoming) are listed first and
   * their spelling wins. Matching is case-insensitive. Capped so the phone
   * list stays short.
   */
  function mergeRoster(existing, incoming) {
    var out = [];
    var seen = {};
    function add(n) {
      n = String(n == null ? "" : n).trim().slice(0, 80);
      if (!n) return;
      var k = n.toLowerCase();
      if (seen[k]) return;
      seen[k] = true;
      out.push(n);
    }
    (incoming || []).forEach(add);
    (existing || []).forEach(add);
    return out.slice(0, 48);
  }

  function suggestCrew(roster, query, limit) {
    var q = String(query || "").trim().toLowerCase();
    var out = [];
    var cap = limit || 8;
    (roster || []).forEach(function (n) {
      if (out.length >= cap) return;
      n = String(n || "").trim();
      if (!n) return;
      if (q && n.toLowerCase().indexOf(q) < 0) return;
      out.push(n);
    });
    return out;
  }

  function crewNamesFromTrips(trips) {
    var names = [];
    (trips || []).forEach(function (t) {
      if (!t || t.demo) return;
      normalizeCrew(t.crew).forEach(function (c) { names.push(c.name); });
    });
    return names;
  }

  function normalizeTrip(e) {
    e = e || {};
    var t = {
      id: e.id || uid(),
      demo: !!e.demo,
      date: e.date || (e.onDuty ? String(e.onDuty).slice(0, 10) : ""),
      train: String(e.train || "").trim(),
      subdivision: String(e.subdivision || "").trim(),
      origin: String(e.origin || "").trim(),
      destination: String(e.destination || "").trim(),
      tieUpStation: String(e.tieUpStation || "").trim(),
      claims: normalizeClaims(e.claims),
      crew: normalizeCrew(e.crew),
      terminalType: e.terminalType === "away" ? "away" : e.terminalType === "home-remote" ? "home-remote" : "home",
      onTime: e.onTime || (e.onDuty ? String(e.onDuty).slice(11, 16) : ""),
      offDate: e.offDate || "",
      offTime: e.offTime || (e.offDuty ? String(e.offDuty).slice(11, 16) : ""),
      nextDay: !!e.nextDay,
      endReason: e.endReason || "released",
      roomReadyDate: e.roomReadyDate || "",
      roomReadyTime: e.roomReadyTime || "",
      bookedRest: num(e.bookedRest),
      deadhead: !!e.deadhead,
      heldAway: num(e.heldAway),
      limboHours: num(e.limboHours),
      miles: num(e.miles),
      wageClaim: String(e.wageClaim || "").trim(),
      payAmount: num(e.payAmount),
      shortClaim: !!e.shortClaim,
      notes: String(e.notes || "").trim(),
      createdAt: e.createdAt || new Date().toISOString(),
      updatedAt: e.updatedAt || null
    };
    if (!e.offDate && !e.offTime && e.offDuty) t.offDate = String(e.offDuty).slice(0, 10);
    var on = combine(t.date, t.onTime);
    t.onDuty = on ? R.toLocalInput(on) : "";
    t.offDuty = "";
    t.overnight = false;
    if (on && t.offTime) {
      var off;
      if (t.offDate) {
        off = combine(t.offDate, t.offTime);
      } else {
        off = combine(t.date, t.offTime);
        if (off && (off.getTime() < on.getTime() || t.nextDay)) {
          off = addDaysWall(off, 1);
        }
      }
      if (off) {
        t.offDuty = R.toLocalInput(off);
        t.offDate = ymd(off);
        t.overnight = ymd(off) !== ymd(on);
      }
    }
    t.locationType = t.terminalType;
    if (t.deadhead && t.endReason === "released") t.endReason = "deadhead";
    t.roomReady = "";
    if (t.terminalType === "away" && t.roomReadyTime) {
      var rr = combine(t.roomReadyDate || t.offDate || t.date, t.roomReadyTime);
      var offD = t.offDuty ? R.parseLocal(t.offDuty) : null;
      if (rr && offD && rr.getTime() < offD.getTime() && !t.roomReadyDate) {
        rr = addDaysWall(rr, 1);
      }
      t.roomReady = rr ? R.toLocalInput(rr) : "";
    }
    return t;
  }

  function sortTrips(trips) {
    return (trips || []).slice().sort(function (a, b) {
      return String(a.onDuty).localeCompare(String(b.onDuty));
    });
  }

  function dutyHours(trip) {
    var d = R.dutyInterval(trip);
    return d && d.hours != null ? d.hours : null;
  }

  /**
   * Rest for one trip.
   * Regulatory rest: 12 h home / 10 h away or remote home, plus any s. 7.7 / 7.8
   * extension. Booked rest: total rest hours booked (agreement practice, e.g. up
   * to 24 h at the home terminal). It can lengthen rest, never shorten it.
   */
  function tripRestCanada(trip) {
    if (!trip || !trip.offDuty) return null;
    var plan = R.restPlan(trip);
    if (!plan) return null;
    var regEnd = plan.regulatoryEnd;
    var booked = trip.bookedRest;
    var bookedEnd = null;
    if (booked != null && booked > 0) bookedEnd = addH(plan.start, booked);
    var avail = regEnd;
    if (bookedEnd && bookedEnd.getTime() > regEnd.getTime()) avail = bookedEnd;
    return {
      start: plan.start,
      baseHours: plan.baseHours,
      extension: plan.extension,
      regulatoryHours: plan.regulatoryHours,
      restUp: regEnd,
      bookedRest: booked,
      bookedEnd: bookedEnd,
      bookedApplied: !!(bookedEnd && bookedEnd.getTime() > regEnd.getTime()),
      available: avail,
      undisturbed: plan.undisturbed
    };
  }

  // Active ruleset (set by the app / tests). Canada DRPR is the default.
  var activeRules = null;
  function setRules(rs) { activeRules = rs || null; }
  function getRules() { return activeRules || RULESETS.ca.resolve({}); }

  function undisturbed(start, end, block) {
    block = block || 8;
    var duration = end.getTime() - start.getTime();
    if (duration <= block * HOUR) return { start: start, end: end, method: "entire rest" };
    var lead = (duration - block * HOUR) / 2;
    return { start: addH(start, lead / HOUR), end: addH(start, lead / HOUR + block), method: "middle " + block + " hours of rest" };
  }

  function withBooked(trip, start, baseHours, extHours, extInfo) {
    var regEnd = addH(start, baseHours + extHours);
    var booked = trip.bookedRest;
    var bookedEnd = null;
    if (booked != null && booked > 0) bookedEnd = addH(start, booked);
    var avail = regEnd;
    if (bookedEnd && bookedEnd.getTime() > regEnd.getTime()) avail = bookedEnd;
    return {
      start: start, baseHours: baseHours,
      extension: extInfo || { hours: extHours, applied: extHours > 0 },
      regulatoryHours: baseHours + extHours,
      restUp: regEnd, bookedRest: booked, bookedEnd: bookedEnd,
      bookedApplied: !!(bookedEnd && bookedEnd.getTime() > regEnd.getTime()),
      available: avail, undisturbed: undisturbed(start, regEnd)
    };
  }

  /**
   * Rest for one trip under the active ruleset.
   * Canada: DRPR 12 h home / 10 h away or remote home (+ s. 7.7/7.8 extension).
   * US FRA (49 USC 21103): 10 h off duty; if on-duty + limbo (waiting for or in
   *   deadhead to final release) exceeds 12 h, rest grows by the excess.
   * UK Hidden limits: 12 h between booking off and the next booking on.
   * Australia / New Zealand / Custom: preset or user home/away rest hours.
   */
  function tripRest(trip) {
    var rs = getRules();
    if (rs.id === "ca" || !trip || !trip.offDuty) return tripRestCanada(trip);
    var d = R.dutyInterval(trip);
    if (!d || d.error || !d.end) return null;
    if (rs.id === "us") {
      var limbo = trip.limboHours != null && trip.limboHours > 0 ? trip.limboHours : 0;
      var start = addH(d.end, limbo); // final release after any limbo time
      var total = d.hours + limbo;
      var ext = Math.max(0, total - 12);
      return withBooked(trip, start, 10, ext, {
        hours: ext, applied: ext > 0,
        reason: ext > 0 ? "FRA limbo / over-12 additional rest" : null,
        detail: ext > 0 ? "on-duty + limbo exceeded 12 h by " + R.formatDuration(ext) : null
      });
    }
    var loc = trip.terminalType;
    var homeLike = loc === "home" || (loc === "home-remote" && rs.id !== "custom");
    var base = homeLike ? rs.restHome : rs.restAway;
    // UK Hidden limits count rest from booking off, not from room-ready.
    var st = (rs.id !== "uk" && loc === "away") ? R.restStart(trip) : d.end;
    return withBooked(trip, st, base, 0);
  }

  /** Duty-length flags under the active ruleset. */
  function rulesetFlags(trip, base) {
    var rs = getRules();
    if (rs.id === "ca") return base;
    var d = R.dutyInterval(trip);
    var flags = [];
    if (!d || d.hours == null || d.error) return flags;
    var limbo = rs.id === "us" && trip.limboHours > 0 ? trip.limboHours : 0;
    if (d.hours > rs.maxDuty + 1e-9) {
      flags.push({ level: "block", code: "over-max", text: "On duty " + R.formatDuration(d.hours) + " — over the " + rs.maxDuty + "-hour" + (rs.id === "us" ? " max duty time, as per FRA rest rules. Waiting for or riding a deadhead to final release after 12 h is limbo time — enter it as limbo." : " max duty time (" + (rs.short || "selected rulebook") + ").") });
    }
    if (rs.id === "us" && limbo > 0 && d.hours + limbo > 12) {
      flags.push({ level: "info", code: "limbo-ext", text: "On duty + limbo exceeds 12 h: required rest is 10 h + " + R.formatDuration(d.hours + limbo - 12) + ", as per FRA rest rules." });
    }
    return flags;
  }

  /** Rolling total: duty inside [anchorStart - (n-1) days, anchorEnd]. */
  function rollingAt(trips, anchorStart, anchorEnd, days) {
    return R.cumulativeDuty(trips, anchorStart, anchorEnd, days - 1).hours;
  }

  function computeTrip(trip, allTrips, settings) {
    if (settings) setRules(resolveRules(settings));
    var d = R.dutyInterval(trip);
    var out = {
      trip: trip,
      open: !trip.offDuty,
      dutyHours: d && d.hours != null ? d.hours : null,
      error: d && d.error ? d.error : null,
      flags: rulesetFlags(trip, R.dutyFlags(trip)),
      rest: tripRest(trip)
    };
    if (d && d.start && trip.offDuty && !d.error) {
      var list = allTrips || [trip];
      out.h7 = rollingAt(list, d.start, d.end, 7);
      out.h28 = rollingAt(list, d.start, d.end, 28);
    }
    return out;
  }

  /** Duty hours inside [end - n days, end]. */
  function windowEnding(trips, end, days) {
    var start = addH(end, -days * 24);
    var total = 0;
    (trips || []).forEach(function (t) {
      var d = R.dutyInterval(t);
      if (!d || !d.start || d.error) return;
      var tEnd = d.end || end;
      var a = Math.max(d.start.getTime(), start.getTime());
      var b = Math.min(tEnd.getTime(), end.getTime());
      if (b > a) total += (b - a) / HOUR;
    });
    return total;
  }

  function yearTotal(trips, year) {
    var total = 0;
    (trips || []).forEach(function (t) {
      var d = R.dutyInterval(t);
      if (!d || !d.start || d.hours == null || d.error) return;
      if (d.start.getFullYear() === year) total += d.hours;
    });
    return total;
  }

  function level(used, cap, warnAt) {
    var r = used / cap;
    if (r > 1 + 1e-9) return "over";
    if (r >= (warnAt || 0.85)) return "warn";
    return "ok";
  }

  // ---------------- Rulesets: Canada / US / UK / AU / NZ / Custom ----------------
  function posNum(v, dflt) {
    var n = num(v);
    return n != null && n > 0 ? n : dflt;
  }
  var RULESET_IDS = ["ca", "us", "uk", "au", "nz", "custom"];
  var RULESETS = {
    ca: {
      id: "ca", country: "Canada", short: "Canada DRPR",
      label: "Canada — Transport Canada Duty & Rest Period Rules",
      resolve: function () {
        return { id: "ca", country: "Canada", short: "Canada DRPR", maxDuty: 12, restHome: 12, restAway: 10, cap7: 60, cap28: 192, monthly: false, distanceDefault: "km" };
      }
    },
    us: {
      id: "us", country: "United States", short: "US FRA",
      label: "United States — FRA Hours of Service (49 CFR Part 228)",
      resolve: function () {
        return { id: "us", country: "United States", short: "US FRA", maxDuty: 12, restHome: 10, restAway: 10, capMonth: 276, monthly: true, distanceDefault: "mi" };
      }
    },
    uk: {
      id: "uk", country: "United Kingdom", short: "UK Hidden",
      label: "United Kingdom — ORR / Hidden Fatigue Limits",
      resolve: function () {
        return {
          id: "uk", country: "United Kingdom", short: "UK Hidden",
          maxDuty: 12, restHome: 12, restAway: 12,
          cap7: 72, monthly: false,
          maxConsecutiveTurns: 13, turnsIn14: 13,
          distanceDefault: "mi"
        };
      }
    },
    au: {
      id: "au", country: "Australia", short: "Australia ONRSR",
      label: "Australia — Rail Safety National Law / ONRSR baseline",
      resolve: function (s) {
        s = s || {};
        return {
          id: "au", country: "Australia", short: "Australia ONRSR",
          maxDuty: posNum(s.auMaxDuty, 12),
          restHome: posNum(s.auRestHome, 12),
          restAway: posNum(s.auRestAway, 11),
          monthly: false, customizable: true,
          turnsIn14: 12,
          distanceDefault: "km"
        };
      }
    },
    nz: {
      id: "nz", country: "New Zealand", short: "New Zealand",
      label: "New Zealand — Railways Act 2005 / NZTA baseline",
      resolve: function (s) {
        s = s || {};
        return {
          id: "nz", country: "New Zealand", short: "New Zealand",
          maxDuty: posNum(s.nzMaxDuty, 12),
          restHome: posNum(s.nzRestHome, 12),
          restAway: posNum(s.nzRestAway, 12),
          monthly: false, customizable: true,
          maxConsecutiveTurns: 12,
          distanceDefault: "km"
        };
      }
    },
    custom: {
      id: "custom", country: "Custom", short: "Custom",
      label: "Custom / Worldwide — set your own duty and rest limits",
      resolve: function (s) {
        s = s || {};
        return {
          id: "custom", country: s.customCountry ? String(s.customCountry) : "Custom", short: "Custom",
          maxDuty: posNum(s.customMaxDuty, 12),
          restHome: posNum(s.customRestHome, 12),
          restAway: posNum(s.customRestAway, 10),
          cap7: posNum(s.customCap7, 60),
          cap28: posNum(s.customCap28, 192),
          monthly: s.customCapMode === "month",
          resetHours: posNum(s.customResetHours, 0),
          distanceDefault: "km"
        };
      }
    }
  };
  function resolveRules(settings) {
    settings = settings || {};
    var id = RULESETS[settings.ruleset] ? settings.ruleset : "ca";
    return RULESETS[id].resolve(settings);
  }
  function listRulesets() {
    return RULESET_IDS.map(function (id) {
      return { id: id, label: RULESETS[id].label, short: RULESETS[id].short, country: RULESETS[id].country };
    });
  }
  function autoDistanceUnit(ruleset) {
    var id = RULESETS[ruleset] ? ruleset : "ca";
    var rs = RULESETS[id].resolve({});
    return rs.distanceDefault === "mi" ? "mi" : "km";
  }
  /**
   * Distance unit for labels. Stored trip numbers stay in the `miles` field
   * and are never rewritten. "auto" follows the active rulebook.
   * Existing books that never stored a unit keep miles (the previous UI).
   */
  function resolveDistanceUnit(settings, opts) {
    settings = settings || {};
    opts = opts || {};
    if (settings.distanceUnit === "mi" || settings.distanceUnit === "km") return settings.distanceUnit;
    if (opts.legacyMiles) return "mi";
    if (!settings.distanceUnit || settings.distanceUnit === "auto") return autoDistanceUnit(settings.ruleset || "ca");
    return "mi";
  }
  function distanceLabel(unit, opts) {
    opts = opts || {};
    if (unit === "km") return opts.short ? "km" : "Kilometres";
    return opts.short ? "mi" : "Miles";
  }
  /**
   * Fill missing settings after loading an older Time Book. Trip records are
   * left unchanged. Canada stays the default ruleset.
   */
  function migrateSettings(settings, opts) {
    settings = settings && typeof settings === "object" ? Object.assign({}, settings) : {};
    opts = opts || {};
    if (!RULESETS[settings.ruleset]) settings.ruleset = "ca";
    if (settings.distanceUnit !== "mi" && settings.distanceUnit !== "km" && settings.distanceUnit !== "auto") {
      settings.distanceUnit = opts.legacyBook ? "mi" : "auto";
    }
    if (settings.craMealsVisible !== "on" && settings.craMealsVisible !== "off" && settings.craMealsVisible !== "auto") {
      settings.craMealsVisible = "auto";
    }
    if (settings.craMealRate === "" || settings.craMealRate == null || !isFinite(Number(settings.craMealRate)) || Number(settings.craMealRate) < 0) {
      settings.craMealRate = CRA_DEFAULTS.mealRate;
    } else {
      settings.craMealRate = Number(settings.craMealRate);
    }
    if (settings.craDeductionPct === "" || settings.craDeductionPct == null || !isFinite(Number(settings.craDeductionPct)) || Number(settings.craDeductionPct) < 0) {
      settings.craDeductionPct = CRA_DEFAULTS.deductionPct;
    } else {
      settings.craDeductionPct = Math.min(100, Number(settings.craDeductionPct));
    }
    if (settings.craReimbursement === "" || settings.craReimbursement == null || !isFinite(Number(settings.craReimbursement)) || Number(settings.craReimbursement) < 0) {
      settings.craReimbursement = "";
    } else {
      settings.craReimbursement = Number(settings.craReimbursement);
    }
    return settings;
  }

  function finalRelease(trip) {
    if (!trip.offDuty) return null;
    var off = R.parseLocal(trip.offDuty);
    var limbo = getRules().id === "us" && trip.limboHours > 0 ? trip.limboHours : 0;
    return addH(off, limbo);
  }

  /** Hours of on-duty (+ limbo for US) falling inside [a, b]. */
  function serviceHoursBetween(trips, a, b, includeLimbo) {
    var total = 0;
    (trips || []).forEach(function (t) {
      var d = R.dutyInterval(t);
      if (!d || !d.start || d.error) return;
      var tEnd = d.end || b;
      var s = Math.max(d.start.getTime(), a.getTime());
      var e = Math.min(tEnd.getTime(), b.getTime());
      if (e > s) total += (e - s) / HOUR;
      if (includeLimbo && t.limboHours > 0 && d.end) {
        var ls = Math.max(d.end.getTime(), a.getTime());
        var le = Math.min(addH(d.end, t.limboHours).getTime(), b.getTime());
        if (le > ls) total += (le - ls) / HOUR;
      }
    });
    return total;
  }

  function monthBounds(now) {
    var start = TZ() ? TZ().fromParts(now.getFullYear(), now.getMonth(), 1, 0, 0)
      : new Date(now.getFullYear(), now.getMonth(), 1);
    var end = TZ() ? TZ().fromParts(now.getFullYear(), now.getMonth() + 1, 1, 0, 0)
      : new Date(now.getFullYear(), now.getMonth() + 1, 1);
    return { start: start, end: end };
  }

  function dayNumber(d) { return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000); }

  /**
   * US consecutive-days rule (49 USC 21103(a)(4)):
   * initiating an on-duty period on 6 consecutive days → 48 consecutive hours off
   * at the home terminal; a 7th consecutive day is allowed only to return home
   * from an away terminal, and after 7 consecutive days → 72 consecutive hours
   * off at the home terminal.
   * The streak counts consecutive initiation days since the last break of at
   * least 48 h between final release and the next on-duty.
   */
  function consecutiveDaysStatus(trips, now) {
    var list = sortTrips(trips).map(function (t) {
      var d = R.dutyInterval(t);
      if (!d || !d.start || d.start > now) return null;
      return { trip: t, start: d.start, release: d.end ? finalRelease(t) : null };
    }).filter(Boolean);
    var out = { streak: 0, required: 0, level: "none", text: "Log trips to track consecutive days." };
    if (!list.length) return out;
    // find start index of current streak: after the last gap >= 48 h
    var idx = 0;
    for (var i = 1; i < list.length; i++) {
      var prevRel = list[i - 1].release;
      if (prevRel && (list[i].start.getTime() - prevRel.getTime()) >= 48 * HOUR - 1000) idx = i;
    }
    var days = [];
    for (var j = idx; j < list.length; j++) {
      var dn = dayNumber(list[j].start);
      if (days.indexOf(dn) < 0) days.push(dn);
    }
    days.sort(function (a, b) { return a - b; });
    // count consecutive days ending at the last initiation day
    var streak = 1;
    for (var k = days.length - 1; k > 0; k--) {
      if (days[k] - days[k - 1] === 1) streak++;
      else if (days[k] !== days[k - 1]) break;
    }
    var lastItem = list[list.length - 1];
    out.streak = streak;
    out.lastRelease = lastItem.release;
    out.lastTerminal = lastItem.trip.terminalType;
    var openNow = !lastItem.release || lastItem.release > now;
    if (streak >= 7) out.required = 72;
    else if (streak === 6) out.required = 48;
    var base = streak + " consecutive day" + (streak === 1 ? "" : "s") + " with an on-duty start";
    if (streak < 5) {
      out.level = "ok";
      out.text = "You've started work " + streak + " day" + (streak === 1 ? "" : "s") + " in a row. After 6 days in a row you need 48 h off at your home terminal, as per FRA rest rules.";
    } else if (streak === 5) {
      out.level = "warn";
      out.text = "You've started work 5 days in a row. One more day means 48 h off at your home terminal, as per FRA rest rules.";
    } else if (streak === 6) {
      out.level = "warn";
      out.text = "You've started work 6 days in a row. You need 48 h off at your home terminal before your next start" +
        (out.lastTerminal === "away" ? ", unless you work a 7th day to get home (then 72 h off)" : "") + ", as per FRA rest rules.";
      if (out.lastTerminal === "away") out.requiredIfSeventh = 72;
    } else {
      out.level = "warn";
      out.text = "You've started work " + streak + " days in a row. You need 72 h off at your home terminal before your next start, as per FRA rest rules.";
    }
    if (out.required && lastItem.release && !openNow) {
      out.offSince = lastItem.release;
      out.requiredUntil = addH(lastItem.release, out.required);
      out.offHours = hours(lastItem.release, now);
      if (now < out.requiredUntil) {
        out.restRunning = true;
        out.text += " Off since " + R.formatClock(lastItem.release) + " — " + out.required + " h off is done at " + R.formatClock(out.requiredUntil) + ".";
      } else {
        out.level = "ok";
      }
    }
    return out;
  }

  /**
   * Consecutive turns / start-days for UK Hidden limits (13) and the NZ
   * baseline (12). A gap of at least the rest minimum between release and
   * the next on-duty starts a new streak. Counts unique calendar start days.
   */
  function consecutiveTurnsStatus(trips, now, maxTurns, restHours) {
    maxTurns = maxTurns || 13;
    restHours = restHours || 12;
    var list = sortTrips(trips).map(function (t) {
      var d = R.dutyInterval(t);
      if (!d || !d.start || d.start > now) return null;
      return { trip: t, start: d.start, release: d.end || null };
    }).filter(Boolean);
    var out = { streak: 0, maxTurns: maxTurns, required: restHours, level: "none", text: "Log trips to track consecutive turns." };
    if (!list.length) return out;
    var idx = 0;
    for (var i = 1; i < list.length; i++) {
      var prevRel = list[i - 1].release;
      if (prevRel && (list[i].start.getTime() - prevRel.getTime()) >= restHours * HOUR - 1000) idx = i;
    }
    var days = [];
    for (var j = idx; j < list.length; j++) {
      var dn = dayNumber(list[j].start);
      if (days.indexOf(dn) < 0) days.push(dn);
    }
    days.sort(function (a, b) { return a - b; });
    var streak = 1;
    for (var k = days.length - 1; k > 0; k--) {
      if (days[k] - days[k - 1] === 1) streak++;
      else if (days[k] !== days[k - 1]) break;
    }
    out.streak = streak;
    if (streak >= maxTurns) {
      out.level = "block";
      out.text = "You've started " + streak + " turns in a row. This rulebook's reference limit is " + maxTurns + " consecutive turns.";
    } else if (streak >= maxTurns - 1) {
      out.level = "warn";
      out.text = "You've started " + streak + " turns in a row. One more reaches the " + maxTurns + "-turn reference limit.";
    } else {
      out.level = "ok";
      out.text = "You've started " + streak + " turn" + (streak === 1 ? "" : "s") + " in a row. Reference limit: " + maxTurns + " consecutive turns.";
    }
    return out;
  }

  /** Turns whose on-duty start falls in the last `days` days ending at `now`. */
  function turnsInWindow(trips, now, days) {
    var start = addH(now, -days * 24);
    var n = 0;
    (trips || []).forEach(function (t) {
      var d = R.dutyInterval(t);
      if (!d || !d.start || d.error) return;
      if (d.start.getTime() >= start.getTime() && d.start.getTime() <= now.getTime()) n++;
    });
    return n;
  }

  /** Custom reset: simple continuous hours off (user figure). */
  function customResetStatus(trips, now, rs) {
    var minH = rs.resetHours;
    var out = { minHours: minH };
    if (!minH) { out.level = "none"; out.text = "No reset break length set."; return out; }
    var gaps = R.offDutyGaps(trips, now);
    var last = null;
    gaps.forEach(function (g) {
      if (hours(g.start, g.end) >= minH - 1e-6) last = { start: g.start, qualifiedAt: addH(g.start, minH), actualEnd: g.end };
    });
    out.last = last;
    var cur = gaps.length ? gaps[gaps.length - 1] : null;
    if (cur && Math.abs(cur.end.getTime() - now.getTime()) < 2000) {
      out.current = { start: cur.start, qualifiesAt: addH(cur.start, minH), qualified: hours(cur.start, now) >= minH, offHours: hours(cur.start, now) };
    }
    if (out.current && out.current.qualified) {
      out.level = "ok";
      out.text = "You are in a " + minH + "-hour break now (off since " + R.formatClock(out.current.start) + ").";
    } else if (last) {
      out.level = "ok";
      out.text = "Last break of " + minH + " h or more began " + R.formatClock(last.start) + ".";
    } else {
      out.level = "warn";
      out.text = "No continuous break of " + minH + " h found in the log yet.";
    }
    return out;
  }

  /** Live status at `now`. */
  function status(trips, now, settings) {
    now = now ? zoned(now) : nowZ();
    settings = settings || {};
    setRules(resolveRules(settings));
    var sorted = sortTrips(trips).filter(function (t) { return t.onDuty; });
    var res = { now: now, state: "empty", warnings: [] };
    var open = null, last = null;
    sorted.forEach(function (t) {
      var on = R.parseLocal(t.onDuty);
      if (on > now) return;
      if (!t.offDuty) { open = t; return; }
      var off = R.parseLocal(t.offDuty);
      if (off <= now) { if (!last || off >= R.parseLocal(last.offDuty)) last = t; }
      else open = t;
    });
    if (open) {
      var onD = R.parseLocal(open.onDuty);
      var elapsed = hours(onD, now);
      res.state = "onDuty";
      res.openTrip = open;
      res.onDutyAt = onD;
      res.elapsed = elapsed;
      res.dutyLimitAt = addH(onD, LIMITS.maxDuty);
      res.dutyLeft = LIMITS.maxDuty - elapsed;
      res.level = elapsed >= 12 ? "over" : elapsed >= 10 ? "warn" : "ok";
      if (elapsed >= 12) res.warnings.push("Past the 12-hour max duty time — on duty " + R.formatDuration(elapsed) + ", as per DRPR.");
      else if (elapsed >= 10) res.warnings.push("Getting close to the 12-hour max duty time — on duty " + R.formatDuration(elapsed) + ".");
    } else if (last) {
      var rest = tripRest(last);
      res.state = "resting";
      res.lastTrip = last;
      res.rest = rest;
      res.restUp = rest.restUp;
      res.available = rest.available;
      var callLead = num(settings.callLeadMinutes) || 0;
      res.earliestCall = zoned(new Date(rest.available.getTime() - callLead * MIN));
      res.callLeadMinutes = callLead;
      if (now < rest.restUp) {
        res.restPhase = "mandatory";
        res.restLeft = hours(now, rest.restUp);
      } else if (now < rest.available) {
        res.restPhase = "booked";
        res.restLeft = hours(now, rest.available);
      } else {
        res.restPhase = "available";
        res.state = "available";
        res.restLeft = 0;
      }
      res.offDutyAt = R.parseLocal(last.offDuty);
      res.offFor = hours(res.offDutyAt, now);
    } else if (sorted.length) {
      res.state = "available";
    }

    var h7 = windowEnding(sorted, now, 7);
    var h28 = windowEnding(sorted, now, 28);
    var h14 = windowEnding(sorted, now, 14);
    res.h7 = h7; res.h28 = h28; res.h14 = h14;
    res.left7 = LIMITS.cap7 - h7;
    res.left28 = LIMITS.cap28 - h28;
    res.level7 = level(h7, LIMITS.cap7);
    res.level28 = level(h28, LIMITS.cap28);
    if (res.level7 === "over") res.warnings.push("Over the 7-day hours limit (60 h), as per DRPR.");
    else if (res.level7 === "warn") res.warnings.push("Close to the 7-day hours limit — " + R.formatDuration(res.left7) + " left.");
    if (res.level28 === "over") res.warnings.push("Over the 28-day hours limit (192 h), as per DRPR.");
    else if (res.level28 === "warn") res.warnings.push("Close to the 28-day hours limit — " + R.formatDuration(res.left28) + " left.");
    if (open) {
      var s = R.dutyInterval(open).start;
      res.duty7 = rollingAt(sorted, s, now, 7);
      res.duty28 = rollingAt(sorted, s, now, 28);
    }

    var yr = now.getFullYear();
    res.year = yr;
    res.yearHours = yearTotal(sorted, yr);
    res.yearLeft = LIMITS.capYear - res.yearHours;
    res.levelYear = level(res.yearHours, LIMITS.capYear, 0.9);

    var rs = resolveRules(settings);
    setRules(rs);
    res.rules = rs;
    if (rs.id === "ca") {
      res.reset = resetStatus(sorted, now, settings);
      if (res.reset.level === "block") res.warnings.push(res.reset.text);
      else if (res.reset.level === "warn" && res.reset.short) res.warnings.push(res.reset.short);
      return res;
    }
    return applyRulesetStatus(res, rs, sorted, now, settings, open, last);
  }

  function applyRulesetStatus(res, rs, sorted, now, settings, open, last) {
    // recompute rest under this ruleset (tripRest reads activeRules)
    res.warnings = res.warnings.filter(function (w) { return !/7-day hours limit|28-day hours limit|12-hour max duty/.test(w); });
    if (open) {
      var elapsed = res.elapsed;
      res.dutyLimitAt = addH(res.onDutyAt, rs.maxDuty);
      res.dutyLeft = rs.maxDuty - elapsed;
      res.level = elapsed >= rs.maxDuty ? "over" : elapsed >= rs.maxDuty - 2 ? "warn" : "ok";
      if (elapsed >= rs.maxDuty) res.warnings.push("Past the " + rs.maxDuty + "-hour max duty time — on duty " + R.formatDuration(elapsed) + (rs.id === "us" ? ", as per FRA rest rules." : " (" + (rs.short || "selected rulebook") + ")."));
      else if (elapsed >= rs.maxDuty - 2) res.warnings.push("Getting close to the " + rs.maxDuty + "-hour max duty time — on duty " + R.formatDuration(elapsed) + ".");
    } else if (last && last.offDuty) {
      // limbo: still waiting for final release?
      var rel = finalRelease(last);
      var rest = tripRest(last);
      if (rel && now < rel) {
        res.state = "limbo";
        res.finalReleaseAt = rel;
      }
      res.rest = rest; res.restUp = rest.restUp; res.available = rest.available;
      var callLead = num(settings.callLeadMinutes) || 0;
      res.earliestCall = zoned(new Date(rest.available.getTime() - callLead * MIN));
      res.offDutyAt = rel || R.parseLocal(last.offDuty);
      if (now < rest.restUp) { res.restPhase = "mandatory"; res.restLeft = hours(now, rest.restUp); res.state = res.state === "limbo" ? "limbo" : "resting"; }
      else if (now < rest.available) { res.restPhase = "booked"; res.restLeft = hours(now, rest.available); res.state = "resting"; }
      else { res.restPhase = "available"; res.restLeft = 0; res.state = "available"; }
    }
    // caps
    res.bars = [];
    if (rs.cap7) {
      res.left7 = rs.cap7 - res.h7; res.level7 = level(res.h7, rs.cap7);
    }
    if (rs.cap28 && !rs.monthly) {
      res.left28 = rs.cap28 - res.h28; res.level28 = level(res.h28, rs.cap28);
    }
    var mb = monthBounds(now);
    var monthEnd = now < mb.end ? now : mb.end;
    res.monthHours = serviceHoursBetween(sorted, mb.start, monthEnd, rs.id === "us");
    res.monthStart = mb.start;
    res.turns14 = turnsInWindow(sorted, now, 14);
    if (rs.id === "us") {
      res.monthLeft = rs.capMonth - res.monthHours;
      res.levelMonth = level(res.monthHours, rs.capMonth);
      if (res.levelMonth === "over") res.warnings.push("Over the monthly hours limit (276 h), as per FRA rest rules.");
      else if (res.levelMonth === "warn") res.warnings.push("Close to the monthly hours limit — " + R.formatDuration(res.monthLeft) + " left.");
      res.consecutive = consecutiveDaysStatus(sorted, now);
      if (res.consecutive.restRunning) {
        // required consecutive-day rest overrides availability
        if (res.state !== "onDuty" && res.consecutive.requiredUntil > res.available) {
          res.consecutiveRestUntil = res.consecutive.requiredUntil;
        }
      }
      res.reset = { level: res.consecutive.level, text: res.consecutive.text, minHours: res.consecutive.required };
    } else {
      if (rs.cap7) {
        if (res.level7 === "over") res.warnings.push("Over the 7-day hours limit (" + rs.cap7 + " h) under " + (rs.short || "your rulebook") + ".");
        else if (res.level7 === "warn") res.warnings.push("Close to the 7-day hours limit — " + R.formatDuration(res.left7) + " left.");
      }
      if (rs.cap28 && !rs.monthly) {
        if (res.level28 === "over") res.warnings.push("Over the 28-day hours limit (" + rs.cap28 + " h) under " + (rs.short || "your rulebook") + ".");
        else if (res.level28 === "warn") res.warnings.push("Close to the 28-day hours limit — " + R.formatDuration(res.left28) + " left.");
      }
      if (rs.monthly) {
        res.monthLeft = rs.cap28 - res.monthHours;
        res.levelMonth = level(res.monthHours, rs.cap28);
        if (res.levelMonth === "over") res.warnings.push("Over your monthly hours limit (" + rs.cap28 + " h), as per your railroad's rest rules.");
      }
      if (rs.maxConsecutiveTurns) {
        res.consecutive = consecutiveTurnsStatus(sorted, now, rs.maxConsecutiveTurns, rs.restHome);
        if (res.consecutive.level === "block") res.warnings.push(res.consecutive.text);
        else if (res.consecutive.level === "warn") res.warnings.push(res.consecutive.text);
      }
      if (rs.turnsIn14 && res.turns14 > rs.turnsIn14) {
        res.warnings.push("More than " + rs.turnsIn14 + " turns in 14 days (" + res.turns14 + "), a reference limit under " + (rs.short || "this rulebook") + ".");
      }
      res.reset = rs.id === "custom" ? customResetStatus(sorted, now, rs) : {
        level: res.consecutive ? res.consecutive.level : "none",
        text: res.consecutive ? res.consecutive.text : "This rulebook uses rest between turns rather than a Canada-style reset break.",
        minHours: rs.restHome
      };
    }
    return res;
  }

  /**
   * Freight reset break (s. 10.1): at least 32 continuous hours off including two
   * 8-hour undisturbed periods between 22:00 and 08:00; must begin within any
   * consecutive 7 days. A 36-hour option is offered where an agreement or
   * company practice uses the longer figure.
   */
  function resetStatus(trips, now, settings) {
    now = now ? zoned(now) : nowZ();
    var minH = settings && Number(settings.resetHours) === 36 ? 36 : 32;
    var gaps = R.offDutyGaps(trips, now);
    var last = null;
    gaps.forEach(function (g) {
      var plan = R.earliestFreightResetEnd(g.start);
      var end = plan.end;
      var minEnd = addH(g.start, minH);
      if (minEnd > end) end = minEnd;
      if (g.end.getTime() >= end.getTime() - 1000) {
        last = { start: g.start, qualifiedAt: end, actualEnd: g.end, hours: hours(g.start, end) };
      }
    });
    var out = { minHours: minH, last: last };
    var cur = gaps.length ? gaps[gaps.length - 1] : null;
    if (cur && Math.abs(cur.end.getTime() - now.getTime()) < 2000) {
      var p2 = R.earliestFreightResetEnd(cur.start);
      var qEnd = p2.end;
      if (addH(cur.start, minH) > qEnd) qEnd = addH(cur.start, minH);
      out.current = { start: cur.start, qualifiesAt: qEnd, qualified: now >= qEnd, offHours: hours(cur.start, now) };
    }
    var first = null;
    (trips || []).forEach(function (t) {
      var d = R.dutyInterval(t);
      if (d && d.start && d.start <= now && (!first || d.start < first)) first = d.start;
    });
    if (!first) { out.level = "none"; out.text = "Log trips to track your reset break."; return out; }
    var anchor = last ? last.start : first;
    out.nextMustBeginBy = addH(anchor, 7 * 24);
    var left = hours(now, out.nextMustBeginBy);
    if (out.current && out.current.qualified) {
      out.level = "ok";
      out.text = "You're on a reset break now (off since " + R.formatClock(out.current.start) + ").";
    } else if (left < 0) {
      out.level = last ? "block" : "warn";
      out.text = last
        ? "Reset break needed — it's been over 7 days since your last one (" + R.formatClock(last.start) + "), as per DRPR."
        : "Reset break needed — no " + minH + "-hour reset break found in your log, and it's been over 7 days since your first trip, as per DRPR.";
      out.short = last ? out.text : "Reset break needed — check your last 7 days, as per DRPR.";
    } else if (left <= 48) {
      out.level = "warn";
      out.text = "Reset break due soon — start it by " + R.formatClock(out.nextMustBeginBy) + " (" + R.formatDuration(left) + " left), as per DRPR.";
      out.short = out.text;
    } else {
      out.level = "ok";
      out.text = (last ? "Last reset break started " + R.formatClock(last.start) + ". " : "") + "Next reset break due by " + R.formatClock(out.nextMustBeginBy) + ".";
    }
    return out;
  }

  /**
   * Total hours worked: completed trips' duty hours, all-time, last 7 days and
   * last 30 days (by on-duty time), plus trip counts. An open trip adds the
   * hours worked so far.
   */
  function hoursWorked(trips, now) {
    now = now ? R.parseLocal(now) : (TZ() ? TZ().now() : new Date());
    var out = { allTime: 0, last7: 0, last30: 0, trips: 0, trips7: 0, trips30: 0, open: false };
    (trips || []).forEach(function (t) {
      var d = R.dutyInterval(t);
      if (!d || !d.start || d.error) return;
      var h;
      if (d.hours != null) h = d.hours;
      else if (d.open && d.start <= now) { h = hours(d.start, now); out.open = true; }
      else return;
      if (d.start > now) return;
      out.allTime += h; out.trips++;
      var age = hours(d.start, now);
      if (age <= 7 * 24) { out.last7 += h; out.trips7++; }
      if (age <= 30 * 24) { out.last30 += h; out.trips30++; }
    });
    return out;
  }

  /** Pay estimate for one trip. Rates are user-set; blank = no estimate. */
  /** 12.5 mph basis (100 miles = 8 hours): convert any one rate into all three. */
  function ratesFrom(kind, value) {
    var v = num(value);
    if (v == null || v < 0) return null;
    var hourly, day;
    if (kind === "hourly") { hourly = v; day = v * 8; }
    else if (kind === "day") { day = v; hourly = v / 8; }
    else if (kind === "mile") { day = v * 100; hourly = v * 12.5; }
    else return null;
    return { hourly: hourly, day: day, mile: day / 100 };
  }
  /** Pay stub helper: gross plus hours or miles -> all three rates. */
  function ratesFromStub(gross, hours, miles) {
    var g = num(gross);
    if (g == null || g < 0) return null;
    var h = num(hours), m = num(miles);
    if (h != null && h > 0) return ratesFrom("hourly", g / h);
    if (m != null && m > 0) return ratesFrom("mile", g / m);
    return null;
  }

  function tripPay(trip, settings) {
    settings = settings || {};
    if (trip.payAmount != null) return { amount: trip.payAmount, source: "entered" };
    var mode = settings.payMode || "hourly";
    if (mode === "flat") mode = "trip";
    if (mode === "none") return null;
    var total = 0, used = false;
    var dh = dutyHours(trip);
    if (mode === "hourly") {
      var hr = num(settings.hourlyRate);
      if (hr == null && num(settings.mileRate) != null) hr = num(settings.mileRate) * 12.5;
      if (hr != null && dh != null) {
        if (settings.otAfter8 && dh > 8) total += hr * 8 + hr * 1.5 * (dh - 8);
        else total += hr * dh;
        if (settings.shiftDiff) {
          var on = R.parseLocal(trip.onDuty);
          if (on) {
            var hh = on.getHours();
            var diff = null;
            if (hh >= 14 && hh <= 21) diff = num(settings.shiftDiffAfternoon);
            else if (hh >= 22 || hh <= 5) diff = num(settings.shiftDiffNight);
            if (diff != null) total += diff * dh;
          }
        }
        used = true;
      }
    } else if (mode === "mileage") {
      var mr = num(settings.mileRate);
      if (mr != null && trip.miles != null) { total += mr * trip.miles; used = true; }
    } else if (mode === "trip") {
      var tr = num(settings.tripRate);
      if (tr != null) { total += tr; used = true; }
    }
    return used ? { amount: total, source: mode } : null;
  }

  function dt(d) { return d ? R.toLocalInput(d).replace("T", " ") : ""; }

  var CSV_COLUMNS = [
    ["Date", function (t) { return t.date; }],
    ["Train / Symbol", function (t) { return t.train; }],
    ["Subdivision", function (t) { return t.subdivision; }],
    ["Origin", function (t) { return t.origin; }],
    ["Destination", function (t) { return t.destination; }],
    ["Tie-up station", function (t) { return t.tieUpStation || ""; }],
    ["Tied up at", function (t) { return t.terminalType === "away" ? "AFHT (Away-from-home terminal)" : t.terminalType === "home-remote" ? "Remote home" : "Home terminal"; }],
    ["On duty", function (t) { return t.onTime; }],
    ["Off duty", function (t) { return t.offTime ? t.offTime + (t.overnight ? " (+1 day, " + t.offDate + ")" : "") : ""; }],
    ["Duty hours", function (t) { var h = dutyHours(t); return h == null ? "" : h.toFixed(2); }],
    ["Duty (h:mm)", function (t) { var h = dutyHours(t); return h == null ? "" : R.formatDuration(h); }],
    ["Rest start", function (t, c) { return c.rest ? dt(c.rest.start) : ""; }],
    ["Rest up at", function (t, c) { return c.rest ? dt(c.rest.restUp) : ""; }],
    ["Booked rest (h)", function (t) { return t.bookedRest == null ? "" : String(t.bookedRest); }],
    ["Booked rest (h:mm)", function (t) { return t.bookedRest == null ? "" : R.formatDuration(t.bookedRest); }],
    ["Available / earliest report", function (t, c) { return c.rest ? dt(c.rest.available) : ""; }],
    ["7-day total at tie-up", function (t, c) { return c.h7 == null ? "" : c.h7.toFixed(2); }],
    ["28-day total at tie-up", function (t, c) { return c.h28 == null ? "" : c.h28.toFixed(2); }],
    ["Deadhead", function (t) { return t.deadhead ? "Yes" : ""; }],
    ["Held away (h)", function (t) { return t.heldAway == null ? "" : String(t.heldAway); }],
    ["Held away (h:mm)", function (t) { return t.heldAway == null ? "" : R.formatDuration(t.heldAway); }],
    ["Limbo (h)", function (t) { return t.limboHours == null ? "" : String(t.limboHours); }],
    ["Limbo (h:mm)", function (t) { return t.limboHours == null ? "" : R.formatDuration(t.limboHours); }],
    ["Miles", function (t) { return t.miles == null ? "" : String(t.miles); }],
    ["Wage claim", function (t) { return t.wageClaim; }],
    ["Est. pay", function (t, c, s) { var p = tripPay(t, s); return p ? p.amount.toFixed(2) : ""; }],
    ["Short claim / grievance", function (t) { return t.shortClaim ? "Yes" : ""; }],
    ["Notes", function (t) { return t.notes; }],
    ["Crew", function (t) { return crewText(t.crew); }],
    ["Claims", function (t) { return claimsText(t.claims); }]
  ];

  function csvCell(v) {
    v = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(v) && isNaN(Number(v))) v = "'" + v;
    if (/[",\n\r]/.test(v)) v = '"' + v.replace(/"/g, '""') + '"';
    return v;
  }

  function toCSV(trips, settings) {
    setRules(resolveRules(settings || {}));
    var sorted = sortTrips(trips);
    settings = settings || {};
    var lines = [CSV_COLUMNS.map(function (c) { return csvCell(c[0]); }).join(",")];
    if (settings.railroad && String(settings.railroad).trim()) {
      var rsn = getRules();
      lines.unshift(csvCell("RailRestCrew Time Book - " + String(settings.railroad).trim() + " - " + rsn.short + (settings.timeZone ? " - " + settings.timeZone : "")));
    }
    sorted.forEach(function (t) {
      var c = computeTrip(t, sorted);
      lines.push(CSV_COLUMNS.map(function (col) { return csvCell(col[1](t, c, settings)); }).join(","));
    });
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  /** localStorage / backup shape. Durations stay decimal hours. crewRoster is the quick-pick name list. */
  function packBook(data) {
    data = data || {};
    return {
      version: 1,
      trips: data.trips || [],
      settings: data.settings && typeof data.settings === "object" ? data.settings : {},
      crewRoster: mergeRoster([], data.crewRoster || []),
      craManualTrips: normalizeCraManualTrips(data.craManualTrips || []),
      craOverrides: normalizeCraOverrides(data.craOverrides || {}),
      savedAt: new Date().toISOString()
    };
  }

  /**
   * Read a saved Time Book or a backup wrapper. Missing crew / roster (older
   * saves) come back empty, and names already on trips are picked up so the
   * quick-pick list still works after an update.
   */
  function unpackBook(raw) {
    var obj = raw;
    if (typeof raw === "string") obj = JSON.parse(raw);
    if (!obj || typeof obj !== "object") throw new Error("Could not read saved Time Book");
    if (obj.data && typeof obj.data === "object" && Array.isArray(obj.data.trips)) obj = obj.data;
    var trips = (obj.trips || []).map(function (t) { return normalizeTrip(t); });
    var savedRoster = Array.isArray(obj.crewRoster) ? obj.crewRoster : [];
    var rawSettings = obj.settings && typeof obj.settings === "object" ? obj.settings : {};
    var hadBook = Array.isArray(obj.trips);
    return {
      trips: trips,
      settings: migrateSettings(rawSettings, { legacyBook: hadBook && !rawSettings.distanceUnit }),
      crewRoster: mergeRoster(crewNamesFromTrips(trips), savedRoster),
      craManualTrips: normalizeCraManualTrips(obj.craManualTrips || []),
      craOverrides: normalizeCraOverrides(obj.craOverrides || {})
    };
  }

  function makeBackup(data) {
    return JSON.stringify({ app: "RailRestCrew", version: 1, exportedAt: new Date().toISOString(), data: data }, null, 2);
  }

  function readBackup(text) {
    var obj = JSON.parse(text);
    var data = obj && obj.data ? obj.data : obj;
    if (!data || !Array.isArray(data.trips)) throw new Error("This file is not a RailRestCrew backup.");
    data.trips.forEach(function (t) {
      if (!t || typeof t !== "object") throw new Error("A trip entry is invalid.");
    });
    var unpacked = unpackBook(data);
    unpacked.trips.forEach(function (n) {
      if (!n.onDuty) throw new Error("A trip is missing its date or on-duty time.");
    });
    return unpacked;
  }

  function groupKey(trip, mode) {
    var d = trip.date || (trip.onDuty || "").slice(0, 10);
    var y = d.slice(0, 4), m = d.slice(5, 7), day = Number(d.slice(8, 10));
    if (mode === "half") return y + "-" + m + "-" + (day <= 15 ? "A" : "B");
    return y + "-" + m;
  }
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  function groupLabel(key) {
    var p = key.split("-");
    var base = MONTHS[Number(p[1]) - 1] + " " + p[0];
    if (p[2] === "A") return base + " · 1–15";
    if (p[2] === "B") return base + " · 16–end";
    return base;
  }

  // ---------- CRA TL2 simplified method (T4044 / IC73-21R9) ----------
  // Current T4044 (2025 guide, still the latest as of Dec 2026): $23 CAD per meal
  // including sales tax; one meal every 4 hours from departure; max 3 meals per
  // 24-hour period that begins at departure; 50% deduction for railway / standard
  // transport employees. Long-haul truck 80% does not apply to railway crews.
  var CRA_DEFAULTS = {
    mealRate: 23,
    deductionPct: 50,
    hoursPerMeal: 4,
    maxMealsPerDay: 3,
    dayHours: 24
  };

  function craRates(settings) {
    settings = settings || {};
    var rate = Number(settings.craMealRate);
    var pct = Number(settings.craDeductionPct);
    if (!isFinite(rate) || rate < 0) rate = CRA_DEFAULTS.mealRate;
    if (!isFinite(pct) || pct < 0) pct = CRA_DEFAULTS.deductionPct;
    if (pct > 100) pct = 100;
    var reimb = Number(settings.craReimbursement);
    if (!isFinite(reimb) || reimb < 0) reimb = 0;
    return { mealRate: rate, deductionPct: pct, reimbursement: reimb };
  }

  function craMealsVisible(settings) {
    settings = settings || {};
    if (settings.craMealsVisible === "on") return true;
    if (settings.craMealsVisible === "off") return false;
    return (settings.ruleset || "ca") === "ca";
  }

  /**
   * Eligible meals from hours away.
   * One meal after every 4 hours from departure, max 3 meals in each 24-hour
   * period that begins at the home-terminal departure time.
   */
  function craMealsFromHours(hoursAway) {
    var hours = Number(hoursAway);
    if (!isFinite(hours) || hours < CRA_DEFAULTS.hoursPerMeal) return 0;
    var meals = 0;
    var remaining = hours;
    while (remaining >= CRA_DEFAULTS.hoursPerMeal - 1e-9) {
      var dayHours = Math.min(remaining, CRA_DEFAULTS.dayHours);
      meals += Math.min(CRA_DEFAULTS.maxMealsPerDay, Math.floor((dayHours + 1e-9) / CRA_DEFAULTS.hoursPerMeal));
      remaining -= CRA_DEFAULTS.dayHours;
    }
    return meals;
  }

  function craClaimAmounts(meals, settings) {
    var rates = craRates(settings);
    var n = Math.max(0, Number(meals) || 0);
    var gross = Math.round(n * rates.mealRate * 100) / 100;
    var deductible = Math.round(gross * (rates.deductionPct / 100) * 100) / 100;
    return { meals: n, gross: gross, deductible: deductible, mealRate: rates.mealRate, deductionPct: rates.deductionPct };
  }

  function placeKey(s) { return String(s == null ? "" : s).trim().toLowerCase(); }

  function craHomeName(settings) {
    return String((settings && settings.homeTerminal) || "").trim();
  }

  function isHomePlace(name, settings) {
    var home = placeKey(craHomeName(settings));
    if (!home) return false;
    return placeKey(name) === home;
  }

  function isHomeTieUp(trip) {
    return trip && (trip.terminalType === "home" || trip.terminalType === "home-remote");
  }

  function craAfhtName(members, settings) {
    var home = placeKey(craHomeName(settings));
    var i, t, cand;
    for (i = 0; i < (members || []).length; i++) {
      t = members[i];
      cand = t.destination || t.tieUpStation || "";
      if (cand && placeKey(cand) !== home) return String(cand).trim();
    }
    for (i = 0; i < (members || []).length; i++) {
      t = members[i];
      cand = t.origin || t.tieUpStation || "";
      if (cand && placeKey(cand) !== home) return String(cand).trim();
    }
    return "AFHT";
  }

  function wallParts(iso) {
    iso = String(iso || "");
    return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
  }

  function combineWall(date, time) {
    if (!date || !time) return "";
    var d = combine(date, time);
    return d ? R.toLocalInput(d) : "";
  }

  function hoursBetweenIso(a, b) {
    var da = R.parseLocal(a), db = R.parseLocal(b);
    if (!da || !db) return null;
    return (db.getTime() - da.getTime()) / HOUR;
  }

  function overnightFlag(onIso, offIso) {
    return !!(onIso && offIso && onIso.slice(0, 10) !== offIso.slice(0, 10));
  }

  function normalizeCraManualTrip(e) {
    e = e || {};
    var onDate = e.onDate || e.date || "";
    var onTime = e.onTime || "";
    var offDate = e.offDate || "";
    var offTime = e.offTime || "";
    var onDuty = combineWall(onDate, onTime);
    var offDuty = "";
    if (onDuty && offTime) {
      var off;
      if (offDate) off = combine(offDate, offTime);
      else {
        off = combine(onDate, offTime);
        if (off && (off.getTime() < R.parseLocal(onDuty).getTime() || e.nextDay)) off = addDaysWall(off, 1);
      }
      if (off) {
        offDuty = R.toLocalInput(off);
        offDate = ymd(off);
      }
    }
    var meals = e.mealsOverride;
    if (meals === "" || meals == null) meals = null;
    else {
      meals = Number(meals);
      if (!isFinite(meals) || meals < 0) meals = null;
      else meals = Math.round(meals);
    }
    return {
      id: e.id || uid(),
      manual: true,
      date: onDate,
      onDate: onDate,
      onTime: onTime,
      offDate: offDate,
      offTime: offTime,
      nextDay: !!e.nextDay,
      onDuty: onDuty,
      offDuty: offDuty,
      afht: String(e.afht || e.destination || "").trim(),
      mealsOverride: meals,
      notes: String(e.notes || "").trim(),
      exclude: !!e.exclude
    };
  }

  function normalizeCraManualTrips(list) {
    if (!Array.isArray(list)) return [];
    return list.map(normalizeCraManualTrip).filter(function (t) { return t.onDate && t.onTime; });
  }

  function normalizeCraOverride(e) {
    e = e || {};
    var meals = e.meals;
    if (meals === "" || meals == null) meals = null;
    else {
      meals = Number(meals);
      if (!isFinite(meals) || meals < 0) meals = null;
      else meals = Math.round(meals);
    }
    return {
      onDate: e.onDate || "",
      onTime: e.onTime || "",
      offDate: e.offDate || "",
      offTime: e.offTime || "",
      afht: String(e.afht || "").trim(),
      meals: meals,
      notes: String(e.notes || "").trim(),
      exclude: !!e.exclude
    };
  }

  function normalizeCraOverrides(obj) {
    var out = {};
    if (!obj || typeof obj !== "object") return out;
    Object.keys(obj).forEach(function (k) {
      if (!k) return;
      out[k] = normalizeCraOverride(obj[k]);
    });
    return out;
  }

  function applyCraOverride(row, ov) {
    if (!ov) return row;
    if (ov.onDate && ov.onTime) {
      row.onDate = ov.onDate;
      row.onTime = ov.onTime;
      row.onDuty = combineWall(ov.onDate, ov.onTime) || row.onDuty;
    }
    if (ov.offTime) {
      row.offTime = ov.offTime;
      row.offDate = ov.offDate || row.offDate || row.onDate;
      var off = combine(row.offDate, ov.offTime);
      var on = R.parseLocal(row.onDuty);
      if (off && on && off.getTime() < on.getTime() && !ov.offDate) off = addDaysWall(off, 1);
      if (off) {
        row.offDuty = R.toLocalInput(off);
        row.offDate = ymd(off);
        row.offTime = ov.offTime;
      }
    }
    if (ov.afht) row.afht = ov.afht;
    if (ov.meals != null) row.mealsOverride = ov.meals;
    if (ov.notes) row.notes = ov.notes;
    if (ov.exclude) row.exclude = true;
    row.overridden = !!(ov.onDate || ov.onTime || ov.offTime || ov.afht || ov.meals != null || ov.notes || ov.exclude);
    return row;
  }

  function finishCraRow(row, settings) {
    row.hoursAway = hoursBetweenIso(row.onDuty, row.offDuty);
    if (row.hoursAway != null && row.hoursAway < 0) row.hoursAway = null;
    row.overnight = overnightFlag(row.onDuty, row.offDuty);
    row.year = (row.onDuty || row.date || "").slice(0, 4);
    var autoMeals = !row.open && row.offDuty && row.hoursAway != null ? craMealsFromHours(row.hoursAway) : 0;
    row.autoMeals = autoMeals;
    row.meals = row.mealsOverride != null && !row.open ? row.mealsOverride : autoMeals;
    var claim = craClaimAmounts(row.exclude || row.open || !row.offDuty ? 0 : row.meals, settings);
    row.gross = claim.gross;
    row.deductible = claim.deductible;
    row.eligible = !row.exclude && !row.open && !!row.offDuty && row.hoursAway != null && row.hoursAway >= CRA_DEFAULTS.hoursPerMeal && row.meals > 0;
    row.shortHours = !row.offDuty ? false : (row.hoursAway != null && row.hoursAway < CRA_DEFAULTS.hoursPerMeal);
    return row;
  }

  function makeCraAbsence(members, settings, overrides, kind) {
    members = members || [];
    var first = members[0] || {};
    var last = members[members.length - 1] || first;
    var onParts = wallParts(first.onDuty);
    var offParts = wallParts(last.offDuty);
    var id = "auto:" + (first.id || "x") + ":" + (last.id || first.id || "x");
    var row = {
      id: id,
      kind: kind || "paired",
      manual: false,
      demo: members.some(function (t) { return t.demo; }),
      tripIds: members.map(function (t) { return t.id; }),
      date: first.date || onParts.date,
      onDate: onParts.date,
      onTime: first.onTime || onParts.time,
      offDate: last.offDuty ? (last.offDate || offParts.date) : "",
      offTime: last.offDuty ? (last.offTime || offParts.time) : "",
      onDuty: first.onDuty || "",
      offDuty: last.offDuty || "",
      afht: craAfhtName(members, settings),
      mealsOverride: null,
      notes: "",
      exclude: false,
      open: kind === "open" || !last.offDuty,
      unpaired: kind === "unpaired"
    };
    applyCraOverride(row, overrides && overrides[id]);
    return finishCraRow(row, settings);
  }

  function makeCraManualAbsence(trip, settings) {
    var t = normalizeCraManualTrip(trip);
    var row = {
      id: "man:" + t.id,
      kind: "manual",
      manual: true,
      demo: false,
      tripIds: [],
      manualId: t.id,
      date: t.onDate,
      onDate: t.onDate,
      onTime: t.onTime,
      offDate: t.offDate,
      offTime: t.offTime,
      onDuty: t.onDuty,
      offDuty: t.offDuty,
      afht: t.afht || "AFHT",
      mealsOverride: t.mealsOverride,
      notes: t.notes,
      exclude: t.exclude,
      open: !t.offDuty,
      unpaired: false
    };
    return finishCraRow(row, settings);
  }

  /**
   * Build home-terminal round trips from the Time Book.
   * A CRA absence starts at on-duty of the trip that leaves home and ends at
   * off-duty of the trip that ties up back at the home terminal. Rest at the
   * AFHT counts as time away. Same-duty turns that leave and return home in
   * one logged trip are included when the destination is not the home terminal.
   */
  function craAbsencesFromBook(trips, settings, extras) {
    settings = settings || {};
    extras = extras || {};
    var overrides = normalizeCraOverrides(extras.overrides || extras.craOverrides || {});
    var manuals = normalizeCraManualTrips(extras.manualTrips || extras.craManualTrips || []);
    var sorted = sortTrips(trips || []);
    var out = [];
    var i = 0;
    var prevHome = true;
    var home = craHomeName(settings);

    while (i < sorted.length) {
      var t = sorted[i];
      if (!t || !t.onDuty) { i++; continue; }

      var destAway = t.destination && (home ? !isHomePlace(t.destination, settings) : placeKey(t.destination) !== placeKey(t.origin));
      var originHome = !home || !t.origin || isHomePlace(t.origin, settings) || prevHome;
      var originAway = home ? (t.origin && !isHomePlace(t.origin, settings)) : (t.origin && t.destination && placeKey(t.origin) !== placeKey(t.destination) && isHomeTieUp(t));

      if (isHomeTieUp(t) && t.offDuty && destAway && originHome) {
        out.push(makeCraAbsence([t], settings, overrides, "round"));
        prevHome = true;
        i++;
        continue;
      }

      if (t.terminalType === "away" || (!t.offDuty && prevHome && (destAway || t.terminalType === "away"))) {
        var members = [t];
        var j = i + 1;
        var closed = !!t.offDuty && isHomeTieUp(t);
        if (t.offDuty && t.terminalType === "away") {
          closed = false;
          while (j < sorted.length) {
            var n = sorted[j];
            members.push(n);
            j++;
            if (!n.offDuty) break;
            if (isHomeTieUp(n)) { closed = true; break; }
          }
        }
        out.push(makeCraAbsence(members, settings, overrides, closed ? "paired" : "open"));
        prevHome = closed;
        i = closed || !t.offDuty ? j : j;
        if (!closed && t.offDuty) {
          // consumed following trips until book end or open trip
        }
        continue;
      }

      if (isHomeTieUp(t) && t.offDuty && originAway && prevHome) {
        out.push(makeCraAbsence([t], settings, overrides, "unpaired"));
        prevHome = true;
        i++;
        continue;
      }

      if (t.offDuty) prevHome = isHomeTieUp(t);
      i++;
    }

    manuals.forEach(function (m) { out.push(makeCraManualAbsence(m, settings)); });
    return out.sort(function (a, b) { return String(a.onDuty).localeCompare(String(b.onDuty)); });
  }

  function craYears(rows) {
    var years = {};
    (rows || []).forEach(function (r) { if (r.year) years[r.year] = true; });
    return Object.keys(years).sort().reverse();
  }

  function craFilterYear(rows, year) {
    if (!year || year === "all") return (rows || []).slice();
    return (rows || []).filter(function (r) { return String(r.year) === String(year); });
  }

  function craSummary(rows, year, settings) {
    var list = craFilterYear(rows, year);
    var counted = list.filter(function (r) { return !r.exclude && r.offDuty && r.hoursAway != null; });
    var eligible = counted.filter(function (r) { return r.meals > 0; });
    var hours = 0, meals = 0, gross = 0;
    eligible.forEach(function (r) {
      hours += r.hoursAway || 0;
      meals += r.meals || 0;
    });
    counted.forEach(function (r) {
      if (r.meals > 0) gross += r.gross || 0;
    });
    var rates = craRates(settings);
    var afterReimb = Math.max(0, gross - rates.reimbursement);
    var deductible = Math.round(afterReimb * (rates.deductionPct / 100) * 100) / 100;
    var byAfht = {};
    eligible.forEach(function (r) {
      var key = r.afht || "AFHT";
      if (!byAfht[key]) byAfht[key] = { afht: key, trips: 0, hoursAway: 0, meals: 0, gross: 0, deductible: 0, rows: [] };
      byAfht[key].trips += 1;
      byAfht[key].hoursAway += r.hoursAway || 0;
      byAfht[key].meals += r.meals || 0;
      byAfht[key].gross += r.gross || 0;
      byAfht[key].rows.push(r);
    });
    var destinations = Object.keys(byAfht).sort(function (a, b) { return a.localeCompare(b); }).map(function (k) {
      var g = byAfht[k];
      g.hoursAway = Math.round(g.hoursAway * 100) / 100;
      g.gross = Math.round(g.gross * 100) / 100;
      g.deductible = Math.round(g.gross * (rates.deductionPct / 100) * 100) / 100;
      return g;
    });
    return {
      year: year || "all",
      trips: eligible.length,
      countedTrips: counted.length,
      hoursAway: Math.round(hours * 100) / 100,
      meals: meals,
      gross: Math.round(gross * 100) / 100,
      reimbursement: rates.reimbursement,
      afterReimbursement: Math.round(afterReimb * 100) / 100,
      deductible: deductible,
      mealRate: rates.mealRate,
      deductionPct: rates.deductionPct,
      destinations: destinations,
      rows: list,
      openRows: list.filter(function (r) { return r.open || r.unpaired; })
    };
  }

  function craToCSV(rows, year, settings) {
    var sum = craSummary(rows, year, settings);
    var lines = [];
    lines.push(csvCell("RailRestCrew CRA TL2 simplified method log"));
    lines.push(csvCell("Year") + "," + csvCell(sum.year === "all" ? "All years" : sum.year));
    lines.push(csvCell("Meal rate (CAD)") + "," + csvCell(sum.mealRate.toFixed(2)));
    lines.push(csvCell("Deduction percent") + "," + csvCell(String(sum.deductionPct)));
    lines.push("");
    lines.push(["Date", "Home on-duty", "AFHT / Destination", "Return date", "Home return off-duty", "Hours away", "Eligible meals", "Gross claim (CAD)", "Estimated deduction (CAD)", "Notes"].map(csvCell).join(","));
    craFilterYear(rows, year).filter(function (r) { return r.offDuty && !r.exclude; }).forEach(function (r) {
      lines.push([
        r.onDate, r.onTime, r.afht, r.offDate, r.offTime,
        r.hoursAway == null ? "" : r.hoursAway.toFixed(2),
        String(r.meals),
        r.gross.toFixed(2),
        r.deductible.toFixed(2),
        [r.notes, r.manual ? "Manual" : "", r.mealsOverride != null ? "Meals override" : "", r.overridden ? "Edited" : ""].filter(Boolean).join(" · ")
      ].map(csvCell).join(","));
    });
    lines.push("");
    lines.push(["AFHT / Destination", "Trips", "Hours away", "Eligible meals", "Gross claim (CAD)", "Estimated deduction (CAD)"].map(csvCell).join(","));
    sum.destinations.forEach(function (d) {
      lines.push([d.afht, String(d.trips), d.hoursAway.toFixed(2), String(d.meals), d.gross.toFixed(2), d.deductible.toFixed(2)].map(csvCell).join(","));
    });
    lines.push("");
    lines.push(["Totals", String(sum.trips), sum.hoursAway.toFixed(2), String(sum.meals), sum.gross.toFixed(2), sum.deductible.toFixed(2)].map(csvCell).join(","));
    if (sum.reimbursement) {
      lines.push(csvCell("Non-taxable reimbursement") + "," + csvCell(sum.reimbursement.toFixed(2)));
      lines.push(csvCell("Gross after reimbursement") + "," + csvCell(sum.afterReimbursement.toFixed(2)));
      lines.push(csvCell("Estimated deductible claim") + "," + csvCell(sum.deductible.toFixed(2)));
    }
    lines.push("");
    lines.push(csvCell("Estimator based on CRA Simplified Method (Form TL2) guidelines for convenience — verify with your tax preparer or CRA before filing."));
    return "\uFEFF" + lines.join("\r\n") + "\r\n";
  }

  return {
    LIMITS: LIMITS,
    R: R,
    uid: uid,
    normalizeTrip: normalizeTrip,
    sortTrips: sortTrips,
    dutyHours: dutyHours,
    hoursWorked: hoursWorked,
    ratesFrom: ratesFrom,
    ratesFromStub: ratesFromStub,
    normalizeClaims: normalizeClaims,
    claimsTotals: claimsTotals,
    claimsText: claimsText,
    splitHours: splitHours,
    joinHours: joinHours,
    formatHours: formatHours,
    CREW_ROLES: CREW_ROLES,
    normalizeCrew: normalizeCrew,
    crewText: crewText,
    mergeRoster: mergeRoster,
    suggestCrew: suggestCrew,
    crewNamesFromTrips: crewNamesFromTrips,
    packBook: packBook,
    unpackBook: unpackBook,
    tripRest: tripRest,
    computeTrip: computeTrip,
    rollingAt: rollingAt,
    windowEnding: windowEnding,
    yearTotal: yearTotal,
    status: status,
    resetStatus: resetStatus,
    tripPay: tripPay,
    toCSV: toCSV,
    csvCell: csvCell,
    makeBackup: makeBackup,
    readBackup: readBackup,
    groupKey: groupKey,
    groupLabel: groupLabel,
    CRA_DEFAULTS: CRA_DEFAULTS,
    craRates: craRates,
    craMealsVisible: craMealsVisible,
    craMealsFromHours: craMealsFromHours,
    craClaimAmounts: craClaimAmounts,
    normalizeCraManualTrip: normalizeCraManualTrip,
    normalizeCraManualTrips: normalizeCraManualTrips,
    normalizeCraOverrides: normalizeCraOverrides,
    craAbsencesFromBook: craAbsencesFromBook,
    craYears: craYears,
    craFilterYear: craFilterYear,
    craSummary: craSummary,
    craToCSV: craToCSV,
    RULESETS: RULESETS,
    RULESET_IDS: RULESET_IDS,
    resolveRules: resolveRules,
    listRulesets: listRulesets,
    autoDistanceUnit: autoDistanceUnit,
    resolveDistanceUnit: resolveDistanceUnit,
    distanceLabel: distanceLabel,
    migrateSettings: migrateSettings,
    setRules: setRules,
    getRules: getRules,
    finalRelease: finalRelease,
    consecutiveDaysStatus: consecutiveDaysStatus,
    consecutiveTurnsStatus: consecutiveTurnsStatus,
    turnsInWindow: turnsInWindow,
    serviceHoursBetween: serviceHoursBetween,
    monthBounds: monthBounds,
    TZ: TZ
  };
});
