/* RailRestCrew UI. All data stays in this browser (localStorage). */
(function () {
  "use strict";
  var E = window.RRC, R = window.CrewRules, TZ = window.RRCTZ, I = window.RRCInstall;
  var KEY = "railrestcrew.v1";
  var DEFAULT_SETTINGS = {
    homeTerminal: "", payMode: "hourly", hourlyRate: "", mileRate: "", tripRate: "", basicDayRate: "",
    otAfter8: false, shiftDiff: false, shiftDiffAfternoon: "", shiftDiffNight: "",
    resetHours: 32, callLeadMinutes: "", groupMode: "month", clock24: true, accepted: false,
    ruleset: "ca", timeZone: "", railroad: "", customCountry: "",
    customMaxDuty: "", customRestHome: "", customRestAway: "", customCap7: "", customCap28: "", customCapMode: "rolling", customResetHours: "",
    auMaxDuty: "", auRestHome: "", auRestAway: "", nzMaxDuty: "", nzRestHome: "", nzRestAway: "",
    distanceUnit: "auto",
    craMealsVisible: "auto", craMealRate: 23, craDeductionPct: 50, craReimbursement: ""
  };
  var RAILROAD_OPTIONS = ["CPKC", "CN", "VIA Rail", "BNSF", "Union Pacific (UP)", "CSX", "Norfolk Southern (NS)", "Amtrak", "Network Rail", "Aurizon", "Pacific National", "KiwiRail"];
  var RULESET_OPTIONS = [
    ["ca", "Canada — Transport Canada Duty & Rest Period Rules"],
    ["us", "United States — FRA Hours of Service (49 CFR Part 228)"],
    ["uk", "United Kingdom — ORR / Hidden Fatigue Limits"],
    ["au", "Australia — Rail Safety National Law / ONRSR baseline"],
    ["nz", "New Zealand — Railways Act 2005 / NZTA baseline"],
    ["custom", "Custom / Worldwide — set your own limits"]
  ];

  var state = { trips: [], settings: Object.assign({}, DEFAULT_SETTINGS), crewRoster: [], craManualTrips: [], craOverrides: {} };
  var deferredInstall = null;
  var view = "now";
  var editingId = null;
  var filters = { q: "", shortOnly: false };
  var draft = null;
  var craUi = { year: "", expanded: {}, editId: null, adding: false, draft: null };

  // ---------- storage ----------
  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (!raw) return;
      var obj = E.unpackBook(raw);
      state.trips = obj.trips;
      state.settings = Object.assign({}, DEFAULT_SETTINGS, E.migrateSettings(obj.settings || {}, { legacyBook: !(obj.settings && obj.settings.distanceUnit) }));
      state.settings.clock24 = true;
      if (!E.RULESETS[state.settings.ruleset]) state.settings.ruleset = "ca";
      state.crewRoster = obj.crewRoster || [];
      state.craManualTrips = obj.craManualTrips || [];
      state.craOverrides = obj.craOverrides || {};
    } catch (e) { console.warn("Could not read saved Time Book", e); }
  }
  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(E.packBook({
        trips: state.trips, settings: state.settings, crewRoster: state.crewRoster,
        craManualTrips: state.craManualTrips, craOverrides: state.craOverrides
      })));
      return true;
    } catch (e) { toast("Could not save — storage may be full or blocked."); return false; }
  }

  // ---------- helpers ----------
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function $(sel, root) { return (root || document).querySelector(sel); }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function autoColon(el, ev) {
    var v = el.value;
    if (ev && ev.inputType && ev.inputType.indexOf("delete") === 0) return;
    var digits = v.replace(/\D/g, "");
    if (/^\d{3,4}$/.test(v) && digits.length >= 3) {
      var d = digits.length === 3 ? "0" + digits : digits;
      el.value = d.slice(0, 2) + ":" + d.slice(2);
    } else if (/^\d{2}$/.test(v) && Number(v) <= 23) {
      el.value = v + ":";
    }
  }

  function dur(h) { return R.formatDuration(h); }

  // ---------- 24-hour military time text inputs ----------
  /** "1430" -> "14:30", "930" -> "09:30", "14.30" -> "14:30", "9" -> "09:00"; "" stays "". */
  function normalizeTime(v) {
    v = String(v == null ? "" : v).trim();
    if (!v) return "";
    var m;
    if ((m = v.match(/^(\d{1,2})[:.\s]?(\d{2})$/))) {
      var h = Number(m[1]), mi = Number(m[2]);
      if (h > 23 || mi > 59) return v;
      return String(h).padStart(2, "0") + ":" + m[2];
    }
    if ((m = v.match(/^(\d{3,4})$/))) {
      var d = m[1].padStart(4, "0");
      if (Number(d.slice(0, 2)) > 23 || Number(d.slice(2)) > 59) return v;
      return d.slice(0, 2) + ":" + d.slice(2);
    }
    if ((m = v.match(/^(\d{1,2})$/)) && Number(m[1]) <= 23) return m[1].padStart(2, "0") + ":00";
    return v;
  }
  function validTime(v) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(v || ""); }
  function timeInput(id, val, ph) {
    return '<input type="text" class="time24" id="' + id + '" name="' + id + '" value="' + val + '" placeholder="' + ph +
      '" inputmode="numeric" pattern="[0-9:. ]*" maxlength="5" autocomplete="off" enterkeyhint="next" aria-label="24-hour time HH:MM">';
  }
  function tripHoursText(h) {
    if (h == null || isNaN(h)) return "—";
    return E.formatHours(h, { withDecimal: true });
  }
  function hoursWorkedCard(compact) {
    var w = E.hoursWorked(state.trips, nowZ());
    function cell(label, h, n) {
      return '<div class="hw-cell"><div class="k">' + label + '</div><div class="v mono">' + dur(h) + '</div><div class="s">' + h.toFixed(2) + ' hrs · ' + n + ' trip' + (n === 1 ? "" : "s") + '</div></div>';
    }
    return '<div class="card hours-worked' + (compact ? " compact" : "") + '" id="hours-worked"><h2>Total hours worked</h2><div class="hw-grid">' +
      cell("All-time", w.allTime, w.trips) + cell("Last 7 days", w.last7, w.trips7) + cell("Last 30 days", w.last30, w.trips30) +
      '</div><p class="small muted" style="margin:8px 0 0">' + w.trips + ' trip' + (w.trips === 1 ? "" : "s") + ' logged in total' +
      (w.open ? " · includes the trip you're on now, so far" : "") + '.</p></div>';
  }
  function zoneAbbr(d) { return TZ ? TZ.abbr(d || undefined) : ""; }
  // Always 24-hour military time (HH:MM), never AM/PM.
  function clock(d) { return d ? R.formatClock(d, false) + (TZ ? " " + zoneAbbr(d) : "") : "—"; }
  function rules() { return E.resolveRules(state.settings); }
  function distUnit() { return E.resolveDistanceUnit(state.settings); }
  function distWord(short) { return E.distanceLabel(distUnit(), { short: !!short }); }
  function rulesetOptionsHtml(selected) {
    return RULESET_OPTIONS.map(function (o) {
      return '<option value="' + o[0] + '"' + (selected === o[0] ? " selected" : "") + '>' + o[1] + '</option>';
    }).join("");
  }
  function applyZone() {
    if (!TZ) return;
    var tz = state.settings.timeZone;
    TZ.setZone(tz && TZ.isValidZone(tz) ? tz : TZ.deviceZone());
  }
  function nowZ() { return TZ ? TZ.now() : new Date(); }
  function rulesetBadge() {
    var rs = rules();
    var name = rs.short || "Canada DRPR";
    if (rs.id === "custom" && state.settings.customCountry) name += " · " + state.settings.customCountry;
    var rr = (state.settings.railroad || "").trim();
    return (rr ? esc(rr) + " · " : "") + esc(name) + " · " + esc(zoneAbbr());
  }
  function pad(n) { return String(n).padStart(2, "0"); }
  function todayStr(d) { d = d ? (TZ ? TZ.toZone(d) : d) : nowZ(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); }
  function timeStr(d) { d = TZ ? TZ.toZone(d) : d; return pad(d.getHours()) + ":" + pad(d.getMinutes()); }
  function basicDayValue(s) {
    if (s.basicDayRate !== "" && s.basicDayRate != null) return s.basicDayRate;
    var m = Number(s.mileRate);
    if (s.mileRate !== "" && s.mileRate != null && isFinite(m)) return (m * 100).toFixed(2);
    var h = Number(s.hourlyRate);
    if (s.hourlyRate !== "" && s.hourlyRate != null && isFinite(h)) return (h * 8).toFixed(2);
    return "";
  }
  function setRateFields(r) {
    var set = function (id, val) { var el = document.getElementById(id); if (el) el.value = val; };
    if (!r) { return; }
    set("hourlyRate", r.hourly.toFixed(2));
    set("basicDayRate", r.day.toFixed(2));
    set("mileRate", r.mile.toFixed(4));
  }
  function syncRatesFrom(el) {
    var kind = el.dataset.rate;
    if (!kind) return;
    if (String(el.value).trim() === "") return; // clearing one field leaves the others alone
    var r = E.ratesFrom(kind, el.value);
    if (!r) return;
    ["hourlyRate", "basicDayRate", "mileRate"].forEach(function (id) {
      var o = document.getElementById(id);
      if (!o || o === el) return;
      o.value = id === "mileRate" ? r.mile.toFixed(4) : (id === "hourlyRate" ? r.hourly.toFixed(2) : r.day.toFixed(2));
    });
  }
  function money(n) { return "$" + Number(n).toFixed(2); }
  function termLabel(t) {
    if (t === "away") return rules().id === "ca" ? "AFHT" : "Away terminal";
    if (t === "home-remote") return "Remote home";
    return "Home terminal";
  }
  function toast(msg) {
    var el = $("#toast"); el.textContent = msg; el.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(function () { el.hidden = true; }, 2600);
  }
  function download(name, text, type) {
    var blob = new Blob([text], { type: type || "text/plain" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 500);
  }
  function openTrip() {
    var now = new Date();
    return E.sortTrips(state.trips).filter(function (t) { return !t.offDuty && R.parseLocal(t.onDuty) <= now; }).pop() || null;
  }

  // ---------- Status ----------
  function bar(label, used, cap, level, note) {
    var pct = Math.max(0, Math.min(100, used / cap * 100));
    return '<div><div class="bar-head"><span>' + label + '</span><b>' + used.toFixed(1) + ' / ' + cap + ' h</b></div>' +
      '<div class="bar ' + level + '"><i style="width:' + pct.toFixed(1) + '%"></i></div>' +
      '<div class="bar-note">' + note + '</div></div>';
  }

  function leftNote(used, cap) { var l = cap - used; return l >= 0 ? dur(l) + " left" : dur(-l) + " over"; }

  function rulebookPicker() {
    var rs = rules();
    return '<div class="card rulebook-card"><label class="lbl" for="ruleset-quick">Country / rest rulebook</label>' +
      '<select id="ruleset-quick" aria-label="Country or rest rulebook">' + rulesetOptionsHtml(rs.id) + '</select>' +
      '<p class="hint" style="margin:6px 0 0">Active: <b>' + esc(rs.label || rs.short) + '</b>. Rest, alerts and totals follow this rulebook. Canada stays the default. Logged trips stay the same. Always check your local agreement and regulator.</p></div>';
  }

  function limitsCards(st, rs) {
    var h = "";
    if (rs.id === "us") {
      var mn = ["January","February","March","April","May","June","July","August","September","October","November","December"][st.monthStart.getMonth()];
      h += '<div class="card"><h2>Hours of service limits</h2><div class="bars">' +
        bar(mn + " (calendar month, limit 276 h)", st.monthHours, 276, st.levelMonth, leftNote(st.monthHours, 276) + " · on-duty + limbo time") +
        bar("Last 7 days (reference)", st.h7, 60, "ok", "Reference only under FRA") +
        '</div></div>';
      var c = st.consecutive;
      h += '<div class="card"><h2>Consecutive days <span class="pill ' + (c.level || "none") + '">' + c.streak + ' day' + (c.streak === 1 ? "" : "s") + '</span></h2>' +
        '<p style="margin:0">' + esc(c.text) + '</p>' +
        '<p class="small muted" style="margin-bottom:0">As per FRA rest rules: starting work 6 days in a row means 48 h off at your home terminal; 7 days in a row means 72 h off. The count starts over after 48 h or more off.</p></div>';
      return h;
    }
    if (rs.id === "ca") {
      h += '<div class="card"><h2>Rolling duty limits</h2><div class="bars">' +
        bar("Last 7 days (limit 60 h)", st.h7, 60, st.level7, leftNote(st.h7, 60) + " · the last 7 days, counting back from now") +
        bar("Last 28 days (limit 192 h)", st.h28, 192, st.level28, leftNote(st.h28, 192) + " · the last 28 days, counting back from now") +
        bar("14 days (reference 112 h)", st.h14, 112, "ok", "For reference only — not a hard limit.") +
        bar(st.year + " year to date (2,500 h reference)", st.yearHours, 2500, st.levelYear === "ok" ? "ok" : st.levelYear, dur(Math.max(0, st.yearLeft)) + " to 2,500 h") +
        '</div>';
      if (st.state === "onDuty") {
        h += '<p class="small muted" style="margin:10px 0 0">This duty so far counts toward: ' + dur(st.duty7) + ' in the DRPR 7-day window, ' + dur(st.duty28) + ' in the 28-day window (the days before + this trip).</p>';
      }
      h += '</div>';
    } else if (rs.id === "custom" && rs.monthly) {
      h += '<div class="card"><h2>Duty limits</h2><div class="bars">' +
        bar("Last 7 days (limit " + rs.cap7 + " h)", st.h7, rs.cap7, st.level7, leftNote(st.h7, rs.cap7) + " · the last 7 days, counting back from now") +
        bar("This calendar month (limit " + rs.cap28 + " h)", st.monthHours, rs.cap28, st.levelMonth, leftNote(st.monthHours, rs.cap28)) +
        '</div></div>';
    } else if (rs.id === "uk") {
      h += '<div class="card"><h2>Hidden-limit duty totals</h2><div class="bars">' +
        bar("Last 7 days (limit 72 h)", st.h7, 72, st.level7, leftNote(st.h7, 72) + " · Hidden limits weekly cap") +
        bar("Turns in 14 days (limit 13)", st.turns14 || 0, 13, (st.turns14 || 0) > 13 ? "over" : (st.turns14 || 0) >= 12 ? "warn" : "ok", ((st.turns14 || 0) + " / 13 turns")) +
        '</div></div>';
    } else if (rs.id === "au" || rs.id === "nz") {
      h += '<div class="card"><h2>Duty totals <span class="muted small">· reference</span></h2><div class="bars">' +
        bar("Last 7 days", st.h7, Math.max(st.h7, 72), "ok", "Shown for awareness. This baseline has no single national weekly hour cap.") +
        (rs.turnsIn14 ? bar("Shifts in 14 days (NSW/QLD outer limit 12)", st.turns14 || 0, 12, (st.turns14 || 0) > 12 ? "over" : "ok", (st.turns14 || 0) + " / 12") : "") +
        '</div><p class="small muted" style="margin:10px 0 0">Operators and enterprise agreements often set tighter limits. Adjust the baseline in Settings if your agreement differs.</p></div>';
    } else {
      h += '<div class="card"><h2>Duty limits</h2><div class="bars">' +
        bar("Last 7 days (limit " + rs.cap7 + " h)", st.h7, rs.cap7, st.level7, leftNote(st.h7, rs.cap7) + " · the last 7 days, counting back from now") +
        bar("Last 28 days (limit " + rs.cap28 + " h)", st.h28, rs.cap28, st.level28, leftNote(st.h28, rs.cap28) + " · the last 28 days, counting back from now") +
        '</div></div>';
    }
    if (rs.maxConsecutiveTurns && st.consecutive) {
      var ct = st.consecutive;
      h += '<div class="card"><h2>Consecutive turns <span class="pill ' + (ct.level || "none") + '">' + ct.streak + '</span></h2>' +
        '<p style="margin:0">' + esc(ct.text) + '</p></div>';
    }
    var rb = st.reset;
    if (!rb) return h;
    if (rs.id === "custom" && !rb.minHours) return h;
    if (rs.id !== "ca" && rs.id !== "custom") return h;
    h += '<div class="card"><h2>Reset break <span class="pill ' + (rb.level || "none") + '">' + (rb.level === "ok" ? "On track" : rb.level === "warn" ? "Check" : rb.level === "block" ? "Overdue" : "—") + '</span></h2>' +
      '<p style="margin:0">' + esc(rb.text) + '</p>' +
      (rb.current && !rb.current.qualified ? '<p class="small muted">Off since ' + clock(rb.current.start) + ' (' + dur(rb.current.offHours) + '). A reset break would be complete at ' + clock(rb.current.qualifiesAt) + ' if you stay off.</p>' : '') +
      (rs.id === "ca" ? '<p class="small muted" style="margin-bottom:0">A reset break is at least ' + rb.minHours + ' hours off in a row, including two full nights of sleep (10 p.m. to 8 a.m.), as per DRPR. You need one within any 7 days. Change 32 / 36 h in Settings.</p>' :
        '<p class="small muted" style="margin-bottom:0">Your reset break is any break of ' + rb.minHours + ' h or more.</p>') + '</div>';
    return h;
  }

  var FLAG_LABELS = { "time-error": "Check times", "admin-ext": "Paperwork time past 12 h", "admin-over": "Too long past 12 h",
    "deadhead-over": "Over 12 h (deadhead)", "emergency": "Over 12 h (emergency)", "emergency-over": "Too long past 12 h",
    "over-12": "Over 12 h", "over-max": "Over max duty time", "limbo-ext": "Extra rest for limbo", "long-night": "Long night trip" };
  function flagLabel(f) { return FLAG_LABELS[f.code] || "Check"; }

  function renderNow() {
    var now = nowZ();
    var st = E.status(state.trips, now, state.settings);
    var rs = st.rules || rules();
    var h = "";
    var heroCls = "hero";
    if (st.state === "onDuty") {
      heroCls += st.level === "over" ? " over" : st.level === "warn" ? " warn" : "";
      h += '<section class="' + heroCls + '"><div class="label">On duty now' + (st.openTrip.train ? " · " + esc(st.openTrip.train) : "") + '</div>' +
        '<div class="big">' + dur(st.elapsed) + '</div>' +
        '<div class="sub">' + (st.dutyLeft >= 0 ? dur(st.dutyLeft) + " left before the " + rs.maxDuty + "-hour maximum" : dur(-st.dutyLeft) + " past the " + rs.maxDuty + "-hour maximum") + '</div>' +
        '<div class="hero-grid"><div><div class="k">On duty</div><div class="v">' + clock(st.onDutyAt) + '</div></div>' +
        '<div><div class="k">' + rs.maxDuty + '-hour limit</div><div class="v">' + clock(st.dutyLimitAt) + '</div></div></div>' +
        '<div class="actions"><button class="btn amber" data-action="tieup">Tie up now</button></div></section>';
    } else if (st.state === "limbo") {
      h += '<section class="hero resting"><div class="label">Limbo time · waiting for final release</div>' +
        '<div class="big">Final release ' + clock(st.finalReleaseAt) + '</div>' +
        '<div class="sub">Rest starts at final release. Rested up at ' + clock(st.restUp) + '.</div>' +
        '<div class="hero-grid"><div><div class="k">Rest up at</div><div class="v">' + clock(st.restUp) + '</div></div>' +
        '<div><div class="k">Available</div><div class="v">' + clock(st.available) + '</div></div></div></section>';
    } else if (st.state === "resting") {
      heroCls += " resting";
      var phase = st.restPhase === "mandatory" ? "Mandatory rest" : "Booked rest";
      h += '<section class="' + heroCls + '"><div class="label">' + phase + ' · ' + termLabel(st.lastTrip.terminalType) + ' terminal</div>' +
        '<div class="big">' + dur(st.restLeft) + ' left</div>' +
        '<div class="sub">' + (st.restPhase === "mandatory" ? "Rested up at " : "Booked rest ends ") + clock(st.restPhase === "mandatory" ? st.restUp : st.available) + '</div>' +
        '<div class="hero-grid"><div><div class="k">Rest up at</div><div class="v">' + clock(st.restUp) + '</div></div>' +
        '<div><div class="k">Available</div><div class="v">' + clock(st.available) + '</div></div>' +
        (st.callLeadMinutes ? '<div><div class="k">Earliest call</div><div class="v">' + clock(st.earliestCall) + '</div></div>' : '') +
        '<div><div class="k">Tied up</div><div class="v">' + clock(st.offDutyAt) + '</div></div></div></section>';
    } else if (st.state === "available") {
      h += '<section class="hero"><div class="label">Status</div><div class="big">Available</div>' +
        '<div class="sub">' + (st.rest ? "Rest complete since " + clock(st.available) + ". " : "") + 'Ready for your next call.</div>' +
        '<div class="actions"><button class="btn amber" data-action="onduty">On duty now</button></div></section>';
    } else {
      h += '<section class="hero"><div class="label">Welcome to RailRestCrew</div><div class="big">Your Time Book is empty</div>' +
        '<div class="sub">For rail crews worldwide. Log your first trip and rest, call time and duty totals follow the rulebook you pick. Canada is the default.</div>' +
        '<div class="actions"><button class="btn amber" data-action="onduty">On duty now</button><button class="btn secondary" style="color:#f4efe3;border-color:#f4efe3" data-view="log">Log a past trip</button>' +
        '<button class="btn secondary" style="color:#f4efe3;border-color:#f4efe3" data-action="demo">Try example trips</button></div></section>';
    }

    st.warnings.forEach(function (w) {
      var lvl = /Over|past|More than/.test(w) ? "block" : "";
      h += '<div class="notice ' + lvl + '">' + esc(w) + '</div>';
    });

    if (state.trips.length) h += hoursWorkedCard(true);

    h += rulebookPicker();
    h += limitsCards(st, rs);

    // Last few trips
    var recent = E.sortTrips(state.trips).slice(-3).reverse();
    if (recent.length) {
      h += '<div class="card recent"><h2>Recent trips</h2>' + recent.map(function (t) { return tripCard(t, true); }).join("") +
        '<div class="actions"><button class="btn secondary small" data-view="book">Open Time Book</button></div>' + removeExamplesBtn() + '</div>';
    }
    if (E.craMealsVisible(state.settings) && state.trips.length) {
      var craRows = craBookRows();
      var craYear = String(now.getFullYear());
      var craSum = E.craSummary(craRows, craYear, state.settings);
      h += '<div class="card"><h2>CRA meals (TL2)</h2>' +
        '<p class="small" style="margin-top:0">' + craYear + ': <b>' + craSum.trips + '</b> eligible trip' + (craSum.trips === 1 ? "" : "s") +
        ' · <b>' + craSum.meals + '</b> meal' + (craSum.meals === 1 ? "" : "s") +
        ' · gross ' + money(craSum.gross) + ' · est. deductible ' + money(craSum.deductible) + '.</p>' +
        '<div class="actions" style="margin-top:8px"><button class="btn secondary small" data-view="cra">Open CRA Meals</button></div></div>';
    }

    h += privacyNote();
    return h;
  }

  // ---------- Claims (v1.7.2) ----------
  function claimsLine(t) {
    return t.claims && t.claims.length ? '<div class="r2 claims-line"><span>Claims: ' + esc(E.claimsText(t.claims)) + '</span></div>' : "";
  }
  function claimRowsFor(d) {
    var rows = Array.isArray(d.claims) ? d.claims.map(function (c) {
      c = c || {};
      return { type: c.type == null ? "" : String(c.type), hours: c.hours == null ? "" : String(c.hours), amount: c.amount == null ? "" : String(c.amount) };
    }) : [];
    if (!rows.length) rows.push({ type: "", hours: "", amount: "" });
    return rows;
  }
  function readClaims(form) {
    return $all(".claim-row", form).map(function (row) {
      var g = function (k) { var el = row.querySelector('[data-claim="' + k + '"]'); return el ? el.value : ""; };
      return { type: g("type"), hours: g("hours"), amount: g("amount") };
    });
  }
  function claimsSubtotalText(rows) {
    var tot = E.claimsTotals(E.normalizeClaims(rows));
    if (!tot.anyHours && !tot.anyAmount) return "";
    var bits = [];
    if (tot.anyHours) bits.push(E.formatHours(tot.hours, { withDecimal: true }));
    if (tot.anyAmount) bits.push("$" + tot.amount.toFixed(2));
    return "Claims total: " + bits.join(" · ");
  }
  function claimRowHtml(c, i) {
    return '<div class="claim-row" data-claim-index="' + i + '">' +
      '<div class="claim-no">Claim ' + (i + 1) + '</div>' +
      '<div class="claim-fields">' +
        '<div class="field"><label>Claim type</label><input type="text" data-claim="type" value="' + esc(c.type) + '" placeholder="e.g. TT" autocomplete="off"></div>' +
        '<div class="field"><label>Hours</label>' + hmInput("claim" + i, c.hours, { claim: true, compact: true, label: "Claim " + (i + 1) + " hours" }) + '</div>' +
        '<div class="field"><label>Amount ($)</label><input type="number" data-claim="amount" step="0.01" min="0" inputmode="decimal" value="' + esc(c.amount) + '" placeholder="e.g. 50.00"></div>' +
      '</div>' +
      '<button type="button" class="claim-remove" data-action="claim-remove" data-claim-remove="' + i + '" aria-label="Remove claim ' + (i + 1) + '" title="Remove claim">×</button>' +
      '</div>';
  }
  function claimsSection(d) {
    var rows = claimRowsFor(d);
    var sub = claimsSubtotalText(rows);
    return '<div class="claims-section" id="claims-section"><h3>Claims</h3>' +
      '<div id="claim-rows">' + rows.map(claimRowHtml).join("") + '</div>' +
      '<div class="claims-sub" id="claims-sub"' + (sub ? "" : " hidden") + '>' + esc(sub) + '</div>' +
      '<div class="actions" style="margin-top:8px"><button type="button" class="btn secondary small" data-action="claim-add">+ Add claim</button></div>' +
      '</div>';
  }
  function refreshClaimsSubtotal() {
    var form = $("#trip-form"); var box = $("#claims-sub");
    if (!form || !box) return;
    var sub = claimsSubtotalText(readClaims(form));
    box.textContent = sub; box.hidden = !sub;
  }

  function crewLine(t) {
    var text = E.crewText(t && t.crew);
    return text ? '<div class="r2 crew-line"><span>Crew: ' + esc(text) + '</span></div>' : "";
  }

  function tripCard(t, compact) {
    E.setRules(rules());
    var c = E.computeTrip(t, state.trips);
    var route = [t.origin, t.destination].filter(Boolean).join(" → ");
    var pay = E.tripPay(t, state.settings);
    return '<div class="tcard ' + (t.shortClaim ? "short" : "") + (t.offDuty ? "" : " open") + '" data-edit="' + esc(t.id) + '">' +
      '<div class="r1"><span>' + esc(t.date) + (t.train ? " · " + esc(t.train) : "") + (t.shortClaim ? ' <span class="tag">SHORT</span>' : "") + demoTag(t) + '</span>' +
      '<span class="mono">' + (c.dutyHours != null ? dur(c.dutyHours) : "on duty") + '</span></div>' +
      '<div class="r2"><span class="mono">' + esc(t.onTime) + ' → ' + (t.offTime ? esc(t.offTime) + (t.overnight ? " (+1)" : "") : "…") + '</span>' +
      (route ? '<span>' + esc(route) + '</span>' : '') + '<span class="muted">Tied up: ' + termLabel(t.terminalType) + '</span>' +
      (t.tieUpStation ? '<span>Tie-up station: <b>' + esc(t.tieUpStation) + '</b></span>' : '') + '</div>' +
      claimsLine(t) + crewLine(t) +
      (c.rest ? '<div class="r3"><span>Rest up <span class="mono">' + clock(c.rest.restUp) + '</span></span>' +
        (c.rest.bookedApplied ? '<span>Available <span class="mono">' + clock(c.rest.available) + '</span></span>' : '') +
        (c.h7 != null && !compact ? '<span>7d ' + c.h7.toFixed(1) + 'h · 28d ' + c.h28.toFixed(1) + 'h</span>' : '') +
        (pay ? '<span>Est. ' + money(pay.amount) + '</span>' : '') + '</div>' : '') +
      cardActions(t) +
      '</div>';
  }

  var pendingDelete = null; // { id, where: "card" | "form" }
  var crewFocus = null;
  function cardActions(t) {
    var id = esc(t.id);
    if (pendingDelete && pendingDelete.where === "card" && pendingDelete.id === t.id) {
      return '<div class="card-actions confirm-row" role="group" aria-label="Confirm delete">' +
        '<span class="confirm-q">Delete this trip?</span>' +
        '<button type="button" class="btn small danger solid" data-del-confirm="' + id + '">Confirm delete</button>' +
        '<button type="button" class="btn small secondary" data-del-cancel="1">Cancel</button></div>';
    }
    return '<div class="card-actions">' +
      '<button type="button" class="btn small secondary" data-edit-btn="' + id + '">✎ Edit</button>' +
      '<button type="button" class="btn small danger" data-del-btn="' + id + '">🗑 Delete</button></div>';
  }
  function rowActions(t) {
    var id = esc(t.id);
    if (pendingDelete && pendingDelete.where === "card" && pendingDelete.id === t.id) {
      return '<div class="card-actions confirm-row"><span class="confirm-q">Delete?</span>' +
        '<button type="button" class="btn small danger solid" data-del-confirm="' + id + '">Confirm delete</button>' +
        '<button type="button" class="btn small secondary" data-del-cancel="1">Cancel</button></div>';
    }
    return '<div class="card-actions"><button type="button" class="btn small secondary" data-edit-btn="' + id + '">✎ Edit</button>' +
      '<button type="button" class="btn small danger" data-del-btn="' + id + '">🗑 Delete</button></div>';
  }
  function demoTag(t) { return t.demo ? ' <span class="tag example">EXAMPLE</span>' : ""; }
  function hasDemo() { return state.trips.some(function (t) { return t.demo; }); }
  function removeExamplesBtn() {
    return hasDemo() ? '<div class="example-bar no-print"><span>Example trips are loaded for demo.</span>' +
      '<button type="button" class="btn small secondary" data-action="demo-clear">Remove example trips</button></div>' : "";
  }

  // ---------- Log form ----------
  function blankDraft() {
    var now = new Date();
    return { date: todayStr(now), train: "", subdivision: "", origin: state.settings.homeTerminal || "", destination: "", terminalType: "home",
      onTime: "", offTime: "", nextDay: false, endReason: "released", roomReadyTime: "", bookedRest: "", deadhead: false,
      heldAway: "", miles: "", wageClaim: "", payAmount: "", shortClaim: false, notes: "", claims: [], crew: [] };
  }

  function hmInput(name, decimal, opts) {
    opts = opts || {};
    var p = E.splitHours(decimal);
    var hVal = p.hours === "" ? "" : String(p.hours);
    var mVal = p.minutes === "" ? "" : String(p.minutes);
    var stored = (p.hours === "" && p.minutes === "") ? "" : String(Number(decimal));
    if (stored === "NaN") stored = "";
    var equiv = stored === "" ? "" : E.formatHours(Number(stored), { withDecimal: true });
    var label = opts.label || "Duration";
    var hidden = opts.claim
      ? '<input type="hidden" data-claim="hours" value="' + esc(stored) + '">'
      : '<input type="hidden" name="' + name + '" id="' + name + '" value="' + esc(stored) + '">';
    return '<div class="hm' + (opts.compact ? " hm-compact" : "") + '" data-hm="' + esc(name) + '" role="group" aria-label="' + esc(label) + '">' +
      '<div class="hm-row">' +
        '<label class="hm-part"><span class="hm-tag">Hrs</span>' +
          '<input type="text" inputmode="decimal" autocomplete="off" enterkeyhint="next" data-hm-part="h" id="' + name + 'H" aria-label="' + esc(label) + ' hours" value="' + esc(hVal) + '" placeholder="0">' +
        '</label>' +
        '<label class="hm-part"><span class="hm-tag">Min</span>' +
          '<input type="text" inputmode="numeric" autocomplete="off" enterkeyhint="next" data-hm-part="m" id="' + name + 'M" aria-label="' + esc(label) + ' minutes" value="' + esc(mVal) + '" placeholder="0">' +
        '</label>' +
      '</div>' + hidden +
      '<span class="hm-equiv" data-hm-equiv>' + esc(equiv) + '</span></div>';
  }
  function hmField(name, label, decimal, hint, opts) {
    opts = opts || {};
    return '<div class="field' + (opts.full ? " full" : "") + '"><label for="' + name + 'H">' + label + '</label>' +
      hmInput(name, decimal, { label: label }) + (hint ? '<span class="hint">' + hint + '</span>' : '') + '</div>';
  }
  function syncHm(box) {
    if (!box) return null;
    var h = box.querySelector('[data-hm-part="h"]');
    var m = box.querySelector('[data-hm-part="m"]');
    var hid = box.querySelector('input[type="hidden"]');
    var eq = box.querySelector("[data-hm-equiv]");
    if (!h || !m || !hid) return null;
    var val = E.joinHours(h.value, m.value);
    var typed = !!(String(h.value).trim() || String(m.value).trim());
    hid.value = val == null ? "" : String(val);
    if (eq) eq.textContent = val == null ? (typed ? "Use numbers, like 8 hrs and 45 min" : "") : E.formatHours(val, { withDecimal: true });
    return val;
  }
  function commitHm(box) {
    var val = syncHm(box);
    if (val == null || !box) return;
    var h = box.querySelector('[data-hm-part="h"]');
    var m = box.querySelector('[data-hm-part="m"]');
    if (!h || !m) return;
    var hs = String(h.value).trim().replace(",", ".");
    var ms = String(m.value).trim().replace(",", ".");
    var hNum = hs === "" ? 0 : Number(hs);
    var mNum = ms === "" ? 0 : Number(ms);
    var decimalHours = hs !== "" && isFinite(hNum) && Math.abs(hNum - Math.floor(hNum + 1e-9)) > 1e-6;
    var overflowMin = ms !== "" && isFinite(mNum) && mNum >= 60;
    if (!decimalHours && !overflowMin) return;
    var p = E.splitHours(val);
    h.value = String(p.hours);
    m.value = String(p.minutes);
  }
  function syncAllHm(root) { $all("[data-hm]", root || document).forEach(syncHm); }

  function crewRowsFor(d) {
    var rows = Array.isArray(d.crew) ? d.crew.map(function (c) {
      c = c || {};
      return { role: c.role == null ? "" : String(c.role), name: c.name == null ? "" : String(c.name) };
    }) : [];
    if (!rows.length) {
      return [
        { role: "Engineer", name: "" },
        { role: "Conductor", name: "" },
        { role: "Trainee/Brakeman", name: "" }
      ];
    }
    return rows;
  }
  function crewRoleOptions(role) {
    var known = E.CREW_ROLES;
    var other = !!(role && known.indexOf(role) < 0);
    return '<option value="">Role</option>' + known.map(function (r) {
      return '<option value="' + esc(r) + '"' + (!other && role === r ? " selected" : "") + '>' + esc(r) + '</option>';
    }).join("") + '<option value="__other"' + (other ? " selected" : "") + '>Other…</option>';
  }
  function crewRowHtml(c, i) {
    var other = !!(c.role && E.CREW_ROLES.indexOf(c.role) < 0);
    return '<div class="crew-row">' +
      '<div class="field"><label for="crew-role-' + i + '">Role</label><select id="crew-role-' + i + '" data-crew="role">' + crewRoleOptions(c.role) + '</select>' +
      '<input type="text" data-crew="roleCustom" value="' + esc(other ? c.role : "") + '" placeholder="Custom role" aria-label="Custom role"' + (other ? "" : " hidden") + '></div>' +
      '<div class="field"><label for="crew-name-' + i + '">Name</label><input type="text" id="crew-name-' + i + '" data-crew="name" value="' + esc(c.name) + '" placeholder="Name" autocomplete="off" list="crew-names" enterkeyhint="next"></div>' +
      '<button type="button" class="crew-remove" data-action="crew-remove" data-crew-remove="' + i + '" aria-label="Remove crew member ' + (i + 1) + '" title="Remove">×</button></div>';
  }
  function crewSection(d) {
    var rows = crewRowsFor(d);
    var list = (state.crewRoster || []).map(function (n) { return '<option value="' + esc(n) + '"></option>'; }).join("");
    return '<div class="crew-section"><h3>Crew members <span class="muted">· optional</span></h3>' +
      '<p class="hint" style="margin:0">Who you were called with. Names stay on this phone and show up as quick picks next time.</p>' +
      '<div id="crew-rows">' + rows.map(crewRowHtml).join("") + '</div>' +
      '<div class="crew-suggest" id="crew-suggest" hidden></div>' +
      '<div class="actions" style="margin-top:8px"><button type="button" class="btn secondary small" data-action="crew-add">+ Add crew member</button></div>' +
      '<datalist id="crew-names">' + list + '</datalist></div>';
  }
  function readCrew(form) {
    return $all(".crew-row", form).map(function (row) {
      var sel = row.querySelector('[data-crew="role"]');
      var custom = row.querySelector('[data-crew="roleCustom"]');
      var name = row.querySelector('[data-crew="name"]');
      var role = sel ? sel.value : "";
      if (role === "__other") role = custom ? custom.value.trim() : "";
      return { role: role, name: name ? name.value : "" };
    });
  }
  function paintCrewSuggest() {
    var box = document.getElementById("crew-suggest");
    if (!box) return;
    var ae = document.activeElement;
    var q = ae && ae.getAttribute && ae.getAttribute("data-crew") === "name" ? ae.value : "";
    var used = {};
    $all('#crew-rows [data-crew="name"]').forEach(function (el) {
      if (el === ae) return;
      var v = el.value.trim().toLowerCase();
      if (v) used[v] = true;
    });
    var names = E.suggestCrew(state.crewRoster, q).filter(function (n) { return !used[String(n).toLowerCase()]; });
    if (!names.length) { box.hidden = true; box.innerHTML = ""; return; }
    box.hidden = false;
    box.innerHTML = '<span class="hint">Tap a name:</span>' + names.map(function (n) {
      return '<button type="button" class="crew-chip" data-action="crew-fill" data-name="' + esc(n) + '">' + esc(n) + '</button>';
    }).join("");
  }

  function renderLog() {
    var d = draft || blankDraft();
    var editing = !!editingId;
    var rset = rules();
    function v(k) { return esc(d[k] == null ? "" : d[k]); }
    var h = '<form id="trip-form" class="card" novalidate autocomplete="off"><h2>' + (editing ? "Edit trip" : "Log a trip") + '</h2>' +
      '<p class="small muted" style="margin:-4px 0 10px">Enter times in ' + esc(TZ ? TZ.getZone().replace(/_/g, " ") : "local time") + ' (' + esc(zoneAbbr()) + '). Durations are hours and minutes — the decimal is worked out for you.</p>' +
      '<div class="grid">' +
      field("date", "Date (on duty)", '<input type="date" id="date" name="date" value="' + v("date") + '" required>') +
      field("train", "Train ID / symbol", '<input type="text" id="train" name="train" value="' + v("train") + '" placeholder="e.g. 101-18">') +
      field("subdivision", "Subdivision", '<input type="text" id="subdivision" name="subdivision" value="' + v("subdivision") + '" placeholder="e.g. Subdivision name">') +
      field("tieUpStation", "Tie-up station", '<input type="text" id="tieUpStation" name="tieUpStation" value="' + v("tieUpStation") + '" placeholder="e.g. home terminal or crew hotel">') +
      field("origin", "Origin", '<input type="text" id="origin" name="origin" value="' + v("origin") + '">') +
      field("destination", "Destination", '<input type="text" id="destination" name="destination" value="' + v("destination") + '">') +
      crewSection(d) +
      '<div class="field full"><span class="lbl">Rest location</span><div class="seg" id="term-seg">' +
        [["home", "Home terminal"], ["away", rset.id === "ca" ? "AFHT (Away-from-home terminal)" : "Away terminal"], ["home-remote", "Remote home"]].map(function (o) {
          return '<button type="button" data-term="' + o[0] + '" class="' + (d.terminalType === o[0] ? "on" : "") + '">' + o[1] + '</button>';
        }).join("") + '</div><input type="hidden" name="terminalType" id="terminalType" value="' + v("terminalType") + '"></div>' +
      field("onTime", "On-duty time", timeInput("onTime", v("onTime"), "14:30")) +
      field("offTime", "Off-duty time (tie-up)", timeInput("offTime", v("offTime"), "02:15"), "Leave blank if still on duty. Earlier than on-duty = next day.") +
      '<div class="checks"><label class="check"><input type="checkbox" name="nextDay" ' + (d.nextDay ? "checked" : "") + '> Tied up the next day</label>' +
      '<label class="check"><input type="checkbox" name="deadhead" ' + (d.deadhead ? "checked" : "") + '> Deadhead</label>' +
      '<label class="check"><input type="checkbox" name="shortClaim" ' + (d.shortClaim ? "checked" : "") + '> Short claim / grievance</label></div>' +
      (rset.id === "ca" ? '<div class="field full"><label for="endReason">How the duty ended (for trips over 12 h)</label><select id="endReason" name="endReason">' +
        [["released", "Released normally"], ["admin", "Paperwork / briefing next crew (up to +45 min)"], ["deadhead", "Deadhead / re-crew / wait for a ride"], ["emergency", "Emergency (up to +4 h)"]].map(function (o) {
          return '<option value="' + o[0] + '"' + (d.endReason === o[0] ? " selected" : "") + '>' + o[1] + '</option>';
        }).join("") + '</select></div>' : '') +
      (rset.id === "us" ? hmField("limboHours", "Limbo time", d.limboHours, "Waiting for / in deadhead to final release after off duty. Rest starts at final release.") : '') +
      '<div class="field away-only" ' + (d.terminalType === "away" ? "" : "hidden") + '><label for="roomReadyTime">Room ready at away rest (optional)</label>' + timeInput("roomReadyTime", v("roomReadyTime"), "02:15") + '<span class="hint">' + (rset.id === "uk" ? "UK Hidden limits count rest from booking off." : "Away rest starts when the room is available.") + '</span></div>' +
      hmField("bookedRest", "Rest booked", d.bookedRest, "Optional. For example 24 hrs 0 min at home. Booked rest can make you available later, never earlier.") +
      hmField("heldAway", "Held away", d.heldAway, "Time held away from home, in hours and minutes.") +
      field("miles", distWord(), '<input type="number" id="miles" name="miles" step="0.1" min="0" inputmode="decimal" value="' + v("miles") + '">') +
      field("payAmount", "Wage claim amount ($)", '<input type="number" id="payAmount" name="payAmount" step="0.01" min="0" inputmode="decimal" value="' + v("payAmount") + '" placeholder="optional">') +
      field("wageClaim", "Wage claim / timeslip note", '<input type="text" id="wageClaim" name="wageClaim" value="' + v("wageClaim") + '" placeholder="claim #, arbitrary, etc.">', null, true) +
      '<div class="field full"><label for="notes">Notes</label><textarea id="notes" name="notes" placeholder="Delays, crew, anything to remember">' + v("notes") + '</textarea></div>' +
      '</div>' +
      claimsSection(d) +
      '<div class="preview" id="preview"></div><div class="error" id="form-error" hidden></div>' +
      '<div class="actions"><button type="submit" class="btn">' + (editing ? "Save changes" : "Save trip") + '</button>' +
      '<button type="button" class="btn secondary" data-action="cancel-form">Cancel</button>' +
      (editing ? (pendingDelete && pendingDelete.where === "form" && pendingDelete.id === editingId
          ? '<span class="confirm-q">Delete this trip?</span><button type="button" class="btn danger solid" data-action="delete-trip-confirm">Confirm delete</button><button type="button" class="btn secondary" data-action="delete-trip-cancel">Cancel</button>'
          : '<button type="button" class="btn danger" data-action="delete-trip">Delete</button>') : '') + '</div></form>';
    return h;
  }
  function field(id, label, input, hint, full) {
    return '<div class="field' + (full ? " full" : "") + '"><label for="' + id + '">' + label + '</label>' + input + (hint ? '<span class="hint">' + hint + '</span>' : '') + '</div>';
  }

  function readForm(form) {
    syncAllHm(form);
    var f = new FormData(form);
    var o = {};
    ["date", "train", "subdivision", "origin", "destination", "tieUpStation", "terminalType", "onTime", "offTime", "endReason", "roomReadyTime", "bookedRest", "heldAway", "limboHours", "miles", "wageClaim", "payAmount", "notes"].forEach(function (k) { o[k] = f.get(k) || ""; });
    ["nextDay", "deadhead", "shortClaim"].forEach(function (k) { o[k] = f.get(k) === "on"; });
    ["onTime", "offTime", "roomReadyTime"].forEach(function (k) { if (o[k]) o[k] = normalizeTime(o[k]) || o[k]; });
    o.claims = readClaims(form);
    o.crew = readCrew(form);
    return o;
  }

  function updatePreview() {
    var form = $("#trip-form"); if (!form) return;
    E.setRules(rules());
    var o = readForm(form);
    var box = $("#preview");
    var badT = ["onTime", "offTime", "roomReadyTime"].filter(function (k) { return o[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(o[k]); });
    if (badT.length) { box.innerHTML = '<span class="error">Enter times in 24-hour military time, like 14:30 or 02:15.</span>'; return; }
    if (!o.date || !o.onTime) { box.innerHTML = '<span class="muted">Enter the date and on-duty time to see duty and rest.</span>'; return; }
    var t = E.normalizeTrip(o);
    if (!t.offDuty) { box.innerHTML = '<b>On duty</b> from ' + clock(R.parseLocal(t.onDuty)) + '. ' + rules().maxDuty + '-hour limit at ' + clock(new Date(R.parseLocal(t.onDuty).getTime() + rules().maxDuty * 3600000)) + '.'; return; }
    var list = state.trips.filter(function (x) { return x.id !== editingId; }).concat([t]);
    var c = E.computeTrip(t, list);
    if (c.error) { box.innerHTML = '<span class="error">' + esc(c.error) + '</span>'; return; }
    var pay = E.tripPay(t, state.settings);
    var rows = [
      ["Trip hours", tripHoursText(c.dutyHours) + (t.overnight ? " (overnight, tied up " + t.offDate + ")" : "")],
      ["Rest start", clock(c.rest.start) + " · " + termLabel(t.terminalType) + " " + dur(c.rest.baseHours) + (c.rest.extension.applied ? " + " + dur(c.rest.extension.hours) + " extension" : "") + (t.limboHours && rules().id === "us" ? " (after " + dur(t.limboHours) + " limbo)" : "")],
      ["Rest up at", clock(c.rest.restUp)],
      ["Available", clock(c.rest.available) + (c.rest.bookedApplied ? " (booked " + dur(t.bookedRest) + ")" : "")],
      ["Undisturbed 8 h", clock(c.rest.undisturbed.start) + " – " + clock(c.rest.undisturbed.end)],
    ];
    var rr = rules();
    rows.unshift(["Rulebook", rr.short || rr.label]);
    if (rr.id === "us") {
      var stu = E.status(list, c.rest.start, state.settings);
      rows.push(["Month total at release", stu.monthHours.toFixed(1) + " / 276 h"]);
      rows.push(["Consecutive start days", String(stu.consecutive.streak)]);
    } else if (rr.id === "uk") {
      rows.push(["7-day total at tie-up", c.h7.toFixed(1) + " / 72 h"]);
    } else if (rr.cap7 || rr.id === "ca" || rr.id === "custom") {
      rows.push(["7-day total at tie-up", c.h7.toFixed(1) + " / " + (rr.id === "ca" ? 60 : rr.cap7) + " h"]);
      if (rr.id === "ca" || rr.cap28) rows.push(["28-day total at tie-up", c.h28.toFixed(1) + " / " + (rr.id === "ca" ? 192 : rr.cap28) + " h"]);
    } else {
      rows.push(["7-day total at tie-up", c.h7.toFixed(1) + " h"]);
    }
    if (pay) rows.push(["Est. pay", money(pay.amount)]);
    var crewPretty = E.crewText(t.crew);
    if (crewPretty) rows.push(["Crew", crewPretty]);
    var cap7 = rr.id === "ca" ? 60 : rr.cap7;
    box.innerHTML = '<dl>' + rows.map(function (r) { return '<dt>' + r[0] + '</dt><dd>' + esc(r[1]) + '</dd>'; }).join("") + '</dl>' +
      c.flags.map(function (f) { return '<div class="notice ' + (f.level === "block" ? "block" : f.level === "info" ? "info" : "") + '" style="margin:8px 0 0">' + esc(f.text) + '</div>'; }).join("") +
      (cap7 && rr.id !== "us" && c.h7 > cap7 ? '<div class="notice block" style="margin:8px 0 0">7-day total is over ' + cap7 + ' h.</div>' : '') +
      (rr.id === "ca" && c.h28 > 192 ? '<div class="notice block" style="margin:8px 0 0">28-day total is over 192 h.</div>' : '');
  }

  function saveForm(form) {
    var o = readForm(form);
    var err = $("#form-error");
    function fail(m) { err.textContent = m; err.hidden = false; }
    if (!o.date) return fail("Enter the date.");
    if (!o.onTime) return fail("Enter the on-duty time.");
    var badSave = ["onTime", "offTime", "roomReadyTime"].filter(function (k) { return o[k] && !/^([01]\d|2[0-3]):[0-5]\d$/.test(o[k]); });
    if (badSave.length) return fail("Enter times in 24-hour military time, like 14:30 or 02:15.");
    var t = E.normalizeTrip(o);
    if (editingId) {
      var old = state.trips.filter(function (x) { return x.id === editingId; })[0];
      t.id = editingId; t.createdAt = old ? old.createdAt : t.createdAt; t.demo = !!(old && old.demo); t.updatedAt = new Date().toISOString();
      if (old && old.offDate && old.offTime === t.offTime && o.nextDay === !!old.nextDay && !o.offDate) { /* keep */ }
    }
    var d = R.dutyInterval(t);
    if (d && d.error) return fail(d.error);
    if (d && d.hours != null && d.hours > 30 && !confirm("This trip is " + dur(d.hours) + " long. Save it anyway?")) return;
    // overlap warning
    var overlap = state.trips.some(function (x) {
      if (x.id === t.id || !x.offDuty) return false;
      var a = R.parseLocal(x.onDuty), b = R.parseLocal(x.offDuty);
      var c = R.parseLocal(t.onDuty), e = t.offDuty ? R.parseLocal(t.offDuty) : new Date();
      return c < b && a < e;
    });
    if (overlap && !confirm("This trip overlaps another trip in your Time Book. Save it anyway?")) return;
    if (editingId) state.trips = state.trips.map(function (x) { return x.id === editingId ? t : x; });
    else state.trips.push(t);
    if (!t.demo && t.crew && t.crew.length) {
      state.crewRoster = E.mergeRoster(state.crewRoster, t.crew.map(function (c) { return c.name; }));
    }
    save();
    toast(editingId ? "Trip updated" : "Trip saved to your Time Book");
    editingId = null; draft = null;
    go("book");
  }

  // ---------- Time Book ----------
  function matches(t) {
    if (filters.shortOnly && !t.shortClaim) return false;
    var q = filters.q.trim().toLowerCase();
    if (!q) return true;
    return [t.date, t.train, t.subdivision, t.origin, t.destination, t.tieUpStation, t.notes, t.wageClaim, termLabel(t.terminalType), E.crewText(t.crew)].concat((t.claims || []).map(function (c) { return c.type; })).concat((t.crew || []).map(function (c) { return (c.role || "") + " " + (c.name || ""); })).join(" ").toLowerCase().indexOf(q) >= 0;
  }

  function renderBook() {
    var all = E.sortTrips(state.trips);
    var list = all.filter(matches);
    var mode = state.settings.groupMode || "month";
    var rrName = (state.settings.railroad || "").trim();
    var h = '<div class="print-head">RailRestCrew Time Book' + (rrName ? " · " + esc(rrName) : "") + " · " + (rrName ? rulesetBadge().replace(/^.*? · /, "") : rulesetBadge()) + '</div>' +
      '<div class="card"><h2>Time Book' + (rrName ? ' <span class="muted small">· ' + esc(rrName) + '</span>' : "") + '</h2>' +
      '<div class="toolbar"><input type="search" id="search" placeholder="Search train, place, crew, notes…" value="' + esc(filters.q) + '" aria-label="Search trips">' +
      '<select id="groupMode" aria-label="Group by"><option value="month"' + (mode === "month" ? " selected" : "") + '>By month</option><option value="half"' + (mode === "half" ? " selected" : "") + '>Semi-monthly (1–15 / 16–end)</option></select>' +
      '<label class="check"><input type="checkbox" id="shortOnly"' + (filters.shortOnly ? " checked" : "") + '> Short claims</label></div>' +
      '<div class="actions no-print" style="margin-top:0"><button class="btn small" data-view="log">＋ Log trip</button>' +
      '<button class="btn secondary small" data-action="csv"' + (all.length ? "" : " disabled") + '>Export CSV</button>' +
      '<button class="btn secondary small" data-action="print">Print</button>' +
      (E.craMealsVisible(state.settings) ? '<button class="btn secondary small" data-view="cra">CRA Meals</button>' : '') +
      '</div>' + removeExamplesBtn() + '</div>';
    h += hoursWorkedCard(false);
    if (!all.length) return h + '<div class="card empty">No trips yet. Tap <b>Log trip</b> to start your Time Book.</div>' + disclaimer();
    if (!list.length) return h + '<div class="card empty">No trips match.</div>';

    var groups = {};
    list.forEach(function (t) { var k = E.groupKey(t, mode); (groups[k] = groups[k] || []).push(t); });
    var showPay = all.some(function (t) { return E.tripPay(t, state.settings); });
    Object.keys(groups).sort().reverse().forEach(function (k) {
      var g = groups[k];
      var totH = 0, miles = 0, pay = 0, shorts = 0;
      g.forEach(function (t) { var dh = E.dutyHours(t); if (dh != null) totH += dh; if (t.miles) miles += t.miles; var p = E.tripPay(t, state.settings); if (p) pay += p.amount; if (t.shortClaim) shorts++; });
      h += '<section class="ledger-group"><div class="ledger-head"><h3>' + esc(E.groupLabel(k)) + '</h3><div class="tot">' + g.length + ' trip' + (g.length === 1 ? "" : "s") + ' · ' + dur(totH) +
        (miles ? " · " + miles.toFixed(1) + " " + distWord(true) : "") + (showPay ? " · est. " + money(pay) : "") + (shorts ? " · " + shorts + " short" : "") + '</div></div>';
      h += '<div class="table-wrap"><table class="ledger"><thead><tr><th>Date</th><th>Train</th><th>From → To</th><th>Tied up</th><th class="n">On</th><th class="n">Off</th><th class="n">Duty</th><th>Rest up</th><th>Available</th><th class="n">Booked</th><th class="n">7d</th><th class="n">28d</th><th class="n">' + distWord(true) + '</th>' + (showPay ? '<th class="n">Est. pay</th>' : '') + '<th>Notes</th><th class="no-print">Actions</th></tr></thead><tbody>';
      g.forEach(function (t) {
        var c = E.computeTrip(t, all);
        var p = E.tripPay(t, state.settings);
        var notes = [t.deadhead ? "DH" : "", t.heldAway != null ? "HA " + dur(t.heldAway) : "", t.wageClaim, t.notes].filter(Boolean).join(" · ");
        h += '<tr class="' + (t.shortClaim ? "short" : "") + (t.offDuty ? "" : " open") + '" data-edit="' + esc(t.id) + '">' +
          '<td class="mono">' + esc(t.date.slice(5)) + (t.shortClaim ? ' <span class="tag">SHORT</span>' : '') + demoTag(t) + '</td>' +
          '<td>' + esc(t.train) + (t.subdivision ? '<div class="flags">' + esc(t.subdivision) + '</div>' : '') + '</td>' +
          '<td>' + esc([t.origin, t.destination].filter(Boolean).join(" → ")) + '</td>' +
          '<td>' + termLabel(t.terminalType) + (t.tieUpStation ? '<div class="flags">Tie-up station: ' + esc(t.tieUpStation) + '</div>' : '') + '</td>' +
          '<td class="n">' + esc(t.onTime) + '</td>' +
          '<td class="n">' + (t.offTime ? esc(t.offTime) + (t.overnight ? "<sup>+1</sup>" : "") : "…") + '</td>' +
          '<td class="n">' + (c.dutyHours != null ? dur(c.dutyHours) : "open") + '</td>' +
          '<td class="mono">' + (c.rest ? clock(c.rest.restUp) : "—") + (c.rest && c.rest.extension.applied ? ' <span class="flags">ext.</span>' : '') + '</td>' +
          '<td class="mono">' + (c.rest ? clock(c.rest.available) : "—") + '</td>' +
          '<td class="n"' + (t.bookedRest != null ? ' title="' + esc(E.formatHours(t.bookedRest, { withDecimal: true })) + '"' : "") + '>' + (t.bookedRest != null ? dur(t.bookedRest) : "") + '</td>' +
          '<td class="n"' + ((rules().cap7 || rules().id === "ca") && c.h7 > (rules().id === "ca" ? 60 : rules().cap7) ? ' style="color:#b23a2e;font-weight:700"' : '') + '>' + (c.h7 != null ? c.h7.toFixed(1) : "") + '</td>' +
          '<td class="n"' + (rules().id === "ca" && c.h28 > 192 ? ' style="color:#b23a2e;font-weight:700"' : '') + '>' + (c.h28 != null ? c.h28.toFixed(1) : "") + '</td>' +
          '<td class="n">' + (t.miles != null ? t.miles : "") + '</td>' +
          (showPay ? '<td class="n">' + (p ? money(p.amount) : "") + '</td>' : '') +
          '<td>' + esc(notes) + (t.crew && t.crew.length ? '<div class="flags">Crew: ' + esc(E.crewText(t.crew)) + '</div>' : '') + (t.claims && t.claims.length ? '<div class="flags claims-cell">Claims: ' + esc(E.claimsText(t.claims)) + '</div>' : '') + (c.flags.length ? '<div class="flags">' + esc(c.flags.map(flagLabel).join(", ")) + '</div>' : '') + '</td>' + '<td class="row-actions no-print">' + rowActions(t) + '</td></tr>';
      });
      h += '</tbody></table></div>';
      h += '<div class="ledger-cards">' + g.slice().reverse().map(function (t) { return tripCard(t); }).join("") + '</div></section>';
    });
    h += '<p class="small muted">Tap a trip to edit it. <span class="swipe-hint">Swipe the table sideways to see all columns. </span><sup>+1</sup> = tied up the next day. Short claims are highlighted.</p>' + disclaimer();
    return h;
  }

  // ---------- Rules ----------
  function renderRules() {
    var rid = rules().id;
    var pick = rulebookPicker();
    if (rid === "us") return pick + renderRulesUS();
    if (rid === "uk") return pick + renderRulesUK();
    if (rid === "au") return pick + renderRulesAU();
    if (rid === "nz") return pick + renderRulesNZ();
    if (rid === "custom") return pick + renderRulesCustom();
    return pick + renderRulesCA();
  }
  function renderRulesUK() {
    return '<div class="card rules"><h2>Duty &amp; rest rules used — UK Hidden limits</h2>' +
      '<p class="small muted">Reference preset based on the post-Clapham “Hidden limits” still widely cited in UK rail: 12 h max turn, 12 h rest between turns, 72 h working week, and no more than 13 turns in 14 days. ORR now expects a risk-based fatigue plan; company standards and agreements can be tighter. Always verify locally.</p><dl>' +
      '<dt>Maximum shift — 12 hours</dt><dd>No more than 12 hours per turn of duty.</dd>' +
      '<dt>Rest between turns — 12 hours</dt><dd>Minimum rest from booking off to the next booking on, at home or away.</dd>' +
      '<dt>Weekly cap — 72 hours</dt><dd>Shown as a rolling 7-day total against 72 h.</dd>' +
      '<dt>Consecutive turns — 13</dt><dd>No more than 13 turns in any 14-day period, and no more than 13 consecutive turns.</dd>' +
      '</dl>' + privacyNote() + '</div>';
  }
  function renderRulesAU() {
    var c = rules();
    return '<div class="card rules"><h2>Duty &amp; rest rules used — Australia ONRSR baseline</h2>' +
      '<p class="small muted">Rail Safety National Law requires a fatigue risk management program. NSW and Queensland also have Schedule 2 outer limits for some train drivers. This preset is a practical 12 h shift / 11–12 h rest baseline you can customise for your operator or enterprise agreement. Always verify locally.</p><dl>' +
      '<dt>Maximum shift</dt><dd>' + c.maxDuty + ' h</dd>' +
      '<dt>Rest at home depot</dt><dd>' + c.restHome + ' h</dd>' +
      '<dt>Rest away</dt><dd>' + c.restAway + ' h</dd>' +
      '<dt>NSW / QLD reference</dt><dd>Some prescribed driver work is limited to 12 shifts in 14 days. Shown as a reference count.</dd>' +
      '</dl>' + privacyNote() + '</div>';
  }
  function renderRulesNZ() {
    var c = rules();
    return '<div class="card rules"><h2>Duty &amp; rest rules used — New Zealand baseline</h2>' +
      '<p class="small muted">The Railways Act 2005 requires each operator’s safety case to keep rail personnel fit for duty and not impaired by fatigue. It does not set a single national hour cap. This preset uses a 12 h shift and 10–12 h rest baseline, matching common collective-agreement figures, and is customisable. Always verify against your operator and agreement.</p><dl>' +
      '<dt>Maximum shift</dt><dd>' + c.maxDuty + ' h</dd>' +
      '<dt>Rest at home</dt><dd>' + c.restHome + ' h</dd>' +
      '<dt>Rest away</dt><dd>' + c.restAway + ' h</dd>' +
      '<dt>Consecutive work periods</dt><dd>Reference limit of 12 consecutive turns, matching a common absolute figure in NZ rail agreements.</dd>' +
      '</dl>' + privacyNote() + '</div>';
  }
  function renderRulesUS() {
    return '<div class="card rules"><h2>Duty &amp; rest rules used — US FRA</h2>' +
      '<p class="small muted">Paraphrased from 49 USC 21103 (freight train employees; hours of service recordkeeping in 49 CFR Part 228). Passenger/commuter crews have different rules (49 CFR 228 Subpart F). Agreements can add requirements.</p><dl>' +
      '<dt>Maximum on duty — 12 consecutive hours (21103(a)(2))</dt><dd>Time waiting for deadhead, or in deadhead from a duty assignment to the place of final release, after 12 h on duty is limbo time: neither on duty nor off duty.</dd>' +
      '<dt>Off-duty rest — 10 consecutive hours (21103(a)(3))</dt><dd>Applies at home and away terminals. Rest starts at final release.</dd>' +
      '<dt>Limbo / additional rest (21103(c)(4))</dt><dd>If on-duty time plus limbo time exceeds 12 h, required rest is 10 h plus the excess. Enter limbo hours on the trip.</dd>' +
      '<dt>Monthly limit — 276 hours (21103(a)(1))</dt><dd>On duty + waiting for / in deadhead to final release + other mandatory service, per calendar month.</dd>' +
      '<dt>Consecutive days (21103(a)(4))</dt><dd>Starts on 6 consecutive days → at least 48 consecutive hours off at the home terminal. A 7th consecutive day is allowed only to return home from an away terminal; after 7 consecutive days → 72 consecutive hours off at the home terminal.</dd>' +
      '<dt>Communication during rest (21103(e))</dt><dd>The railroad may not contact you during the minimum 10 h rest or additional rest in a way that could disrupt rest.</dd>' +
      '</dl>' + privacyNote() + '</div>';
  }
  function renderRulesCustom() {
    var c = rules();
    return '<div class="card rules"><h2>Duty &amp; rest rules used — Custom</h2><dl>' +
      '<dt>Maximum duty</dt><dd>' + c.maxDuty + ' h</dd>' +
      '<dt>Rest at home terminal</dt><dd>' + c.restHome + ' h</dd>' +
      '<dt>Rest away from home / remote home</dt><dd>' + c.restAway + ' h</dd>' +
      '<dt>Rolling 7-day cap</dt><dd>' + c.cap7 + ' h</dd>' +
      '<dt>' + (c.monthly ? "Calendar month cap" : "Rolling 28-day cap") + '</dt><dd>' + c.cap28 + ' h</dd>' +
      '<dt>Reset break</dt><dd>' + (c.resetHours ? c.resetHours + " h continuous off" : "not set") + '</dd>' +
      '</dl><p class="small">These are the values entered in Settings. Custom rules do not apply Canada or US extensions. Always check your own railway\'s rules, collective agreement and regulator.</p>' + privacyNote() + '</div>';
  }
  function renderRulesCA() {
    return '<div class="card rules"><h2>Duty &amp; rest rules used — Canada DRPR</h2>' +
      '<p class="small muted">Paraphrased from the public Transport Canada <a href="https://tc.canada.ca/en/rail-transportation/operating-federal-railway/railway-employee-work-rest-rules-medical-rules/duty-rest-period-rules-railway-operating-employees" target="_blank" rel="noopener">Duty and Rest Period Rules for Railway Operating Employees</a> (freight rules in force 25 May 2023) and its application document. Your agreement or company fatigue plan may be stricter.</p><dl>' +
      '<dt>Maximum duty — 12 h (s. 7.1)</dt><dd>Up to +45 min for admin duties and briefing the next crew only (s. 7.6). Deadhead, re-crew or waiting at the end may go past 12 h (s. 7.7); emergency up to +4 h (s. 7.8).</dd>' +
      '<dt>Rest extension after long duty (ss. 7.7, 7.8)</dt><dd>Rest is extended by the time over 12 h, or until 08:00, whichever extension is shorter. For deadhead/re-crew this applies only when duty is more than 4 h over 12 (over 16 h).</dd>' +
      '<dt>Rest at home terminal — 12 h (s. 8.1)</dt><dd>From release from duty.</dd>' +
      '<dt>Rest away from home or remote home — 10 h (ss. 8.2, 8.3)</dt><dd>Away rest starts when you reach the rest facility or when the room is available.</dd>' +
      '<dt>Undisturbed rest — 8 h in each rest period (s. 8.4)</dt><dd>Shown as the middle 8 h of the rest, as in the application-document example.</dd>' +
      '<dt>Booked rest</dt><dd>If you book extra rest (for example up to 24 h at the home terminal under agreement practice), enter the total hours booked. Booked rest can make you available later, never earlier.</dd>' +
      '<dt>Cumulative limits (ss. 9.1, 9.2)</dt><dd>60 h in 7 consecutive days and 192 h in 28 consecutive days, rolling. A reset break does not zero these totals. 112 h / 14 days is shown as a reference only.</dd>' +
      '<dt>2,500 h per year</dt><dd>Shown as a reference total for the calendar year.</dd>' +
      '<dt>Reset break (s. 10.1)</dt><dd>Freight: at least 32 continuous hours off, including two 8-hour undisturbed periods between 22:00 and 08:00, beginning within any consecutive 7 days. A 36 h option is available in Settings.</dd>' +
      '<dt>Long night trips (ss. 7.2, 7.3)</dt><dd>Flagged when duty is over 10 h and ends between 00:01 and 06:00.</dd>' +
      '<dt>Call time</dt><dd>Rest ends when you report for duty, not when the phone rings. An optional call-lead time in Settings shows an "earliest call" before your available time.</dd>' +
      '</dl>' +
      '<h3>Please confirm</h3><p class="small">The "until 08:00" extension reading, the reset-break start-to-start count, and reset detection (the app cannot tell where a long break off was spent) are interpretations to check against how your terminal applies them.</p>' +
      privacyNote() + '</div>';
  }

  // ---------- Settings ----------
  function renderSettings() {
    var s = state.settings;
    function v(k) { return esc(s[k] == null ? "" : s[k]); }
    var dev = TZ ? TZ.deviceZone() : "";
    var tzSel = state.settings.timeZone || "";
    var zoneOpts = '<option value=""' + (tzSel ? "" : " selected") + '>Device time zone (' + esc(dev.replace(/_/g, " ")) + ')</option>' +
      TZ.ZONES.map(function (z) { return '<option value="' + z[0] + '"' + (tzSel === z[0] ? " selected" : "") + '>' + esc(z[1]) + ' (' + esc(TZ.abbr(null, z[0])) + ')</option>'; }).join("") +
      (tzSel && !TZ.ZONES.some(function (z) { return z[0] === tzSel; }) ? '<option value="' + esc(tzSel) + '" selected>' + esc(tzSel) + '</option>' : '');
    var rsid = rules().id;
    var rrSaved = (state.settings.railroad || "").trim();
    var rrChoice = !rrSaved ? "" : (RAILROAD_OPTIONS.indexOf(rrSaved) >= 0 ? rrSaved : "__other");
    var distSel = state.settings.distanceUnit || "auto";
    var countryBlock = '<div class="card"><h2>Country, rest rulebook &amp; time zone</h2><form id="rules-form" autocomplete="off"><div class="grid">' +
      '<div class="field full"><label for="ruleset">Country / rest rulebook</label><select id="ruleset" name="ruleset">' +
        rulesetOptionsHtml(rsid) + '</select><span class="hint">Changes how rest, limits and alerts are calculated. Your logged trips stay the same. Presets are references — always check your local agreement and regulator.</span></div>' +
      '<div class="field full"><label for="distanceUnit">Distance unit</label><select id="distanceUnit" name="distanceUnit">' +
        '<option value="auto"' + (distSel === "auto" ? " selected" : "") + '>Auto (miles for US/UK, km otherwise)</option>' +
        '<option value="mi"' + (distSel === "mi" ? " selected" : "") + '>Miles</option>' +
        '<option value="km"' + (distSel === "km" ? " selected" : "") + '>Kilometres</option>' +
        '</select><span class="hint">Labels only. Saved trip numbers are not converted, so older logs stay intact. Active unit: ' + distWord() + '.</span></div>' +
      '<div class="field full"><label for="railroadSel">Railroad / employer (optional)</label><select id="railroadSel" name="railroadSel">' +
        [["", "None / Not set"]].concat(RAILROAD_OPTIONS.map(function (x) { return [x, x]; })).concat([["__other", "Other / Custom…"]]).map(function (o) {
          return '<option value="' + esc(o[0]) + '"' + (rrChoice === o[0] ? " selected" : "") + '>' + esc(o[1]) + '</option>';
        }).join("") + '</select></div>' +
      '<div class="field full" id="railroad-custom-wrap"' + (rrChoice === "__other" ? "" : " hidden") + '><label for="railroadCustom">Custom railroad name</label><input type="text" id="railroadCustom" name="railroadCustom" value="' + esc(rrChoice === "__other" ? rrSaved : "") + '" placeholder="Type your railroad name" autocomplete="off" autocapitalize="characters"></div>' +
      '<div class="field full"><span class="hint">Saved automatically. Shown in the header and on printed / exported Time Book pages. <span class="saved-ind" id="saved-rules" role="status" aria-live="polite"></span></span></div>' +
      '<div class="field full"><label for="timeZone">Time zone</label><select id="timeZone" name="timeZone">' + zoneOpts + '</select></div>' +
      '<div class="field full"><label for="timeZoneCustom">Or type any IANA time zone</label><input type="text" id="timeZoneCustom" name="timeZoneCustom" placeholder="e.g. Europe/London, Australia/Perth"><span class="hint" id="tz-hint">Active: ' + esc(TZ.getZone()) + ' (' + esc(zoneAbbr()) + '). All times you enter and see are in this zone.</span></div>' +
      '<div class="custom-only field full" id="custom-fields"' + (rsid === "custom" ? "" : " hidden") + '><div class="grid">' +
        field("customCountry", "Country / railroad label", '<input type="text" id="customCountry" name="customCountry" value="' + v("customCountry") + '" placeholder="e.g. South Africa">') +
        hmField("customMaxDuty", "Max duty", s.customMaxDuty, "Blank uses 12 hours.") +
        hmField("customRestHome", "Minimum home rest", s.customRestHome, "Blank uses 12 hours.") +
        hmField("customRestAway", "Minimum away rest", s.customRestAway, "Blank uses 10 hours.") +
        hmField("customCap7", "Optional weekly / 7-day cap", s.customCap7, "Blank uses 60 hours.") +
        '<div class="field"><label for="customCapMode">Second cap type</label><select id="customCapMode" name="customCapMode"><option value="rolling"' + (s.customCapMode !== "month" ? " selected" : "") + '>Rolling 28 days</option><option value="month"' + (s.customCapMode === "month" ? " selected" : "") + '>Calendar month</option></select></div>' +
        hmField("customCap28", "Optional 28-day / monthly cap", s.customCap28, "Blank uses 192 hours.") +
        hmField("customResetHours", "Reset break (optional)", s.customResetHours, "Blank means no custom reset break. For example 32 hrs.") +
      '</div><p class="hint">Blank fields use the placeholder values. Any rail crew can set these to match a local agreement.</p></div>' +
      '<div class="preset-only field full" id="au-fields"' + (rsid === "au" ? "" : " hidden") + '><div class="grid">' +
        hmField("auMaxDuty", "Max shift (optional)", s.auMaxDuty, "Blank uses the 12-hour baseline.") +
        hmField("auRestHome", "Home rest (optional)", s.auRestHome, "Blank uses 12 hours.") +
        hmField("auRestAway", "Away rest (optional)", s.auRestAway, "Blank uses 11 hours.") +
      '</div><p class="hint">Customise the Australia baseline to match your operator or enterprise agreement.</p></div>' +
      '<div class="preset-only field full" id="nz-fields"' + (rsid === "nz" ? "" : " hidden") + '><div class="grid">' +
        hmField("nzMaxDuty", "Max shift (optional)", s.nzMaxDuty, "Blank uses the 12-hour baseline.") +
        hmField("nzRestHome", "Home rest (optional)", s.nzRestHome, "Blank uses 12 hours.") +
        hmField("nzRestAway", "Away rest (optional)", s.nzRestAway, "Blank uses 12 hours. Common absolute minimum is 10 hours.") +
      '</div><p class="hint">Customise the New Zealand baseline to match your operator or collective agreement.</p></div>' +
      '</div><div class="actions"><button class="btn" type="submit">Save country &amp; time zone</button></div></form></div>';
    return countryBlock + '<form id="settings-form" class="card" autocomplete="off"><h2>Settings</h2><div class="grid">' +
      field("homeTerminal", "Home terminal (optional)", '<input type="text" id="homeTerminal" name="homeTerminal" value="' + v("homeTerminal") + '">', "Used as the default origin.", true) +
      '<div class="field full"><label for="payMode">Pay estimate method</label><select id="payMode" name="payMode">' +
        '<option value="hourly"' + (s.payMode === "hourly" ? " selected" : "") + '>Yard / Hourly</option>' +
        '<option value="mileage"' + (s.payMode === "mileage" ? " selected" : "") + '>Road / Mileage (per 100 miles)</option>' +
        '<option value="trip"' + ((s.payMode === "trip" || s.payMode === "flat") ? " selected" : "") + '>Flat rate per trip</option>' +
        '<option value="none"' + (s.payMode === "none" ? " selected" : "") + '>Claims / manual only</option></select><span class="hint">Leave rates blank to hide pay estimates. A wage-claim amount entered on a trip always wins.</span></div>' +
      field("hourlyRate", "Hourly rate ($/hr)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="hourlyRate" name="hourlyRate" data-rate="hourly" value="' + v("hourlyRate") + '" placeholder="blank">') +
      field("basicDayRate", "8-hr basic day / per 100 mi ($)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="basicDayRate" name="basicDayRate" data-rate="day" value="' + esc(basicDayValue(s)) + '" placeholder="blank">') +
      field("mileRate", "Rate per mile ($/mi)", '<input type="number" step="0.0001" min="0" inputmode="decimal" id="mileRate" name="mileRate" data-rate="mile" value="' + v("mileRate") + '" placeholder="blank">') +
      field("tripRate", "Flat rate per trip ($)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="tripRate" name="tripRate" value="' + v("tripRate") + '" placeholder="blank">') +
      '<div class="field full"><span class="hint">12.5 mph basis: 100 miles = 8 hours. Type any one rate and the other two fill in. All rates start blank.</span></div>' +
      '<div class="field full pay-extras"><label class="check"><input type="checkbox" name="otAfter8" ' + (s.otAfter8 ? "checked" : "") + '> 1.5× overtime after 8 hours (Hourly)</label>' +
      '<label class="check"><input type="checkbox" name="shiftDiff" ' + (s.shiftDiff ? "checked" : "") + '> Shift differential (Hourly)</label>' +
      '<div class="grid" style="margin-top:6px">' +
      field("shiftDiffAfternoon", "Afternoon start 14:00–21:59 (+$/hr)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="shiftDiffAfternoon" name="shiftDiffAfternoon" value="' + v("shiftDiffAfternoon") + '" placeholder="1.50">') +
      field("shiftDiffNight", "Night start 22:00–05:59 (+$/hr)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="shiftDiffNight" name="shiftDiffNight" value="' + v("shiftDiffNight") + '" placeholder="2.00">') +
      '</div></div>' +
      '<div class="field full"><details class="stub-helper"><summary>Calculate from a pay stub</summary>' +
      '<div class="grid" style="margin-top:8px">' +
      field("stubGross", "Regular gross pay ($)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="stubGross" placeholder="e.g. 1500.00">') +
      hmField("stubHours", "Hours worked", "", "Hours and minutes from the stub. For example 40 hrs.") +
      field("stubMiles", "Miles paid", '<input type="number" step="1" min="0" inputmode="decimal" id="stubMiles" placeholder="e.g. 1500">') +
      '</div><div class="actions" style="margin-top:8px"><button type="button" class="btn secondary small" data-action="stub-fill">Fill my rates</button></div>' +
      '<p class="small muted" id="stub-msg" style="margin:6px 0 0">Enter gross pay and either hours or miles. Uses the 12.5 mph basis.</p></details></div>' +
      (rsid === "ca" ? '<div class="field"><label for="resetHours">Reset break minimum</label><select id="resetHours" name="resetHours"><option value="32"' + (Number(s.resetHours) !== 36 ? " selected" : "") + '>32 h (DRPR freight)</option><option value="36"' + (Number(s.resetHours) === 36 ? " selected" : "") + '>36 h</option></select></div>' : '') +
      field("callLeadMinutes", "Call lead (minutes, optional)", '<input type="number" step="5" min="0" max="720" inputmode="numeric" id="callLeadMinutes" name="callLeadMinutes" value="' + v("callLeadMinutes") + '" placeholder="e.g. 120">', "Optional. Shows earliest call = available − lead.") +
      '</div>' + craSettingsFields(s) +
      '<div class="actions"><button class="btn" type="submit">Save settings</button></div></form>' +

      '<div class="card"><h2>Backup &amp; restore</h2><p class="small muted">Your Time Book is saved automatically in this browser on this device. Nothing is uploaded. Clearing browser data removes it, so download a backup now and then.</p>' +
      '<div class="actions"><button class="btn secondary" data-action="backup">Download JSON backup</button>' +
      '<label class="btn secondary">Restore backup<input type="file" id="restore" accept="application/json,.json" hidden></label>' +
      '<button class="btn secondary" data-action="csv">Export CSV</button></div>' +
      '<p class="small muted">' + state.trips.length + ' trip' + (state.trips.length === 1 ? "" : "s") + ' saved.</p></div>' +

      '<div class="card"><h2>Example trips &amp; data</h2><div class="actions">' +
      '<button class="btn secondary" data-action="demo">Load example trips</button>' +
      (state.trips.some(function (t) { return t.demo; }) ? '<button class="btn secondary" data-action="demo-clear">Remove example trips</button>' : '') +
      '<button class="btn danger" data-action="wipe">Delete all trips</button></div>' +
      '<p class="small muted">Example trips are fictional and labelled; remove them any time.</p></div>' +
      '<div class="card" id="support-card"><h2>Support RailRestCrew</h2>' +
      '<p class="small" style="margin-top:0">RailRestCrew is <b>100% free</b>, with no paywalls and no locked features. If it helps you, an optional tip helps MoneyMakerAI build more free tools for crews.</p>' +
      '<div class="actions"><a class="btn amber" id="tip-link" href="https://donate.stripe.com/bJefZi4IG90W1w39c08AE00" target="_blank" rel="noopener noreferrer">Leave an optional tip ♥</a></div>' +
      '<p class="small muted" style="margin-bottom:0">Opens Stripe in a new tab. Tips are pay-what-you-want in CAD. Tipping is never required.</p></div>' +
      '<div class="card" id="disclaimer-privacy"><h2>Disclaimer &amp; Privacy</h2>' +
      '<p class="small" style="margin-top:0">Published by MoneyMakerAI. Reference tool only — always verify with your railroad\'s official rules, bulletins, and collective agreement. Privacy: all trip logs and settings stay privately on your device; nothing is sent to any server.</p>' +
      '<p class="small" style="margin-bottom:0"><a href="privacy.html" target="_blank" rel="noopener">Read the full Privacy Policy</a></p></div>' +
      '<div class="card" id="install-card"></div>' +
      disclaimer();
  }

  function privacyNote() {
    return '<p class="disclaimer privacy-note">Published by MoneyMakerAI. Reference tool only — always verify with your railroad\'s official rules, bulletins, and collective agreement. Privacy: all trip logs and settings stay privately on your device; nothing is sent to any server. © 2026 MoneyMakerAI. All rights reserved.</p>';
  }

  function disclaimer() {
    return '<p class="disclaimer">RailRestCrew is an unofficial personal notebook and estimator for rail crews worldwide. It is not affiliated with or endorsed by any railway, regulator or union, and it is not an official timeslip, crew system or clearance to work. Rulebooks are reference presets — always check the official rules, your collective agreement and company system.</p>';
  }

  // ---------- demo ----------
  function demoTrips() {
    var base = nowZ();
    function day(off) {
      if (TZ) return TZ.wallString(TZ.fromParts(base.getFullYear(), base.getMonth(), base.getDate() + off, 12, 0)).slice(0, 10);
      var d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + off); return todayStr(d);
    }
    var rows = [
      { o: -9, train: "EX-101", origin: "Home", destination: "Away", on: "06:30", off: "15:10", term: "away", miles: 140 },
      { o: -8, train: "EX-102", origin: "Away", destination: "Home", on: "04:00", off: "13:20", term: "home", miles: 140, booked: 24 },
      { o: -6, train: "EX-205", origin: "Home", destination: "Away", on: "21:00", off: "06:40", term: "away", miles: 150 },
      { o: -5, train: "EX-206", origin: "Away", destination: "Home", on: "19:30", off: "05:15", term: "home", miles: 150, short: true, claim: "Short 1 h claimed" },
      { o: -3, train: "EX-310", origin: "Home", destination: "Away", on: "14:00", off: "23:45", term: "away", miles: 135 },
      { o: -2, train: "EX-311", origin: "Away", destination: "Home", on: "12:30", off: "22:10", term: "home", miles: 135, booked: 18 },
      { o: -1, train: "EX-420", origin: "Home", destination: "Away", on: "17:00", off: "02:30", term: "away", miles: 120, dh: false }
    ];
    // Only include the last trip if it has tied up by now
    return rows.map(function (r) {
      var t = E.normalizeTrip({ date: day(r.o), train: r.train, origin: r.origin, destination: r.destination, onTime: r.on, offTime: r.off, terminalType: r.term, miles: r.miles, bookedRest: r.booked, shortClaim: r.short, wageClaim: r.claim, notes: "Example trip" });
      t.demo = true; return t;
    }).filter(function (t) { return R.parseLocal(t.offDuty) <= new Date(); });
  }

  // ---------- CRA Meals (TL2) ----------
  function craBookRows() {
    return E.craAbsencesFromBook(state.trips, state.settings, {
      craManualTrips: state.craManualTrips,
      craOverrides: state.craOverrides
    });
  }
  function craDisclaimer() {
    return '<p class="cra-disclaimer">Estimator based on CRA Simplified Method (Form TL2) guidelines for convenience — verify with your tax preparer or CRA before filing.</p>';
  }
  function craSettingsFields(s) {
    var vis = s.craMealsVisible || "auto";
    return '<h3>CRA meals (TL2)</h3><div class="grid">' +
      '<div class="field full"><label for="craMealsVisible">Show CRA Meals (TL2)</label><select id="craMealsVisible" name="craMealsVisible">' +
        '<option value="auto"' + (vis === "auto" ? " selected" : "") + '>Auto (on for Canada)</option>' +
        '<option value="on"' + (vis === "on" ? " selected" : "") + '>Always show</option>' +
        '<option value="off"' + (vis === "off" ? " selected" : "") + '>Hide</option></select>' +
        '<span class="hint">Canadian crews see this by default. Anyone can turn it on or hide it. Meal claims stay on this device.</span></div>' +
      field("craMealRate", "Simplified meal rate ($ CAD)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="craMealRate" name="craMealRate" value="' + esc(s.craMealRate == null ? 23 : s.craMealRate) + '">', "CRA T4044 simplified method. Default $23 per meal, including sales tax.") +
      field("craDeductionPct", "Deduction percent", '<input type="number" step="1" min="0" max="100" inputmode="decimal" id="craDeductionPct" name="craDeductionPct" value="' + esc(s.craDeductionPct == null ? 50 : s.craDeductionPct) + '">', "Railway and standard transport employees: 50%. Change this if CRA updates the rate.") +
      field("craReimbursement", "Non-taxable meal allowance / reimbursement ($)", '<input type="number" step="0.01" min="0" inputmode="decimal" id="craReimbursement" name="craReimbursement" value="' + esc(s.craReimbursement == null ? "" : s.craReimbursement) + '" placeholder="0.00">', "Optional. Subtracted from the yearly gross claim before the deduction percent.", true) +
      '</div>';
  }
  function craYearOptions(rows, selected) {
    var years = E.craYears(rows);
    var nowY = String(nowZ().getFullYear());
    if (years.indexOf(nowY) < 0) years.unshift(nowY);
    var html = '<option value="all"' + (selected === "all" ? " selected" : "") + '>All years</option>';
    years.forEach(function (y) {
      html += '<option value="' + esc(y) + '"' + (selected === y ? " selected" : "") + '>' + esc(y) + '</option>';
    });
    return html;
  }
  function craHoursText(h) {
    if (h == null || isNaN(h)) return "—";
    return E.formatHours(h, { withDecimal: true });
  }
  function craBlankDraft() {
    return { onDate: todayStr(), onTime: "", offDate: "", offTime: "", afht: "", mealsOverride: "", notes: "" };
  }
  function craReturnText(row) {
    if (!row.offTime) return "…";
    if (row.offDate && row.onDate && row.offDate !== row.onDate) return row.offDate.slice(5) + " " + row.offTime;
    return row.offTime;
  }
  function craEditForm(row) {
    var d = craUi.draft || row;
    return '<form id="cra-edit-form" class="cra-edit" autocomplete="off" data-cra-id="' + esc(row.id) + '">' +
      '<div class="grid">' +
      field("craOnDate", "Home on-duty date", '<input type="date" id="craOnDate" name="onDate" value="' + esc(d.onDate || "") + '">') +
      field("craOnTime", "Home on-duty time", timeInput("craOnTime", d.onTime || "", "06:00")) +
      field("craOffDate", "Home return date", '<input type="date" id="craOffDate" name="offDate" value="' + esc(d.offDate || "") + '">') +
      field("craOffTime", "Home return off-duty", timeInput("craOffTime", d.offTime || "", "16:00")) +
      field("craAfht", "AFHT / destination", '<input type="text" id="craAfht" name="afht" value="' + esc(d.afht || "") + '">', "", true) +
      field("craMeals", "Meals override (optional)", '<input type="number" min="0" step="1" inputmode="numeric" id="craMeals" name="meals" value="' + esc(d.mealsOverride == null ? "" : d.mealsOverride) + '" placeholder="Auto">') +
      field("craNotes", "Notes", '<input type="text" id="craNotes" name="notes" value="' + esc(d.notes || "") + '">', "", true) +
      '<div class="field full"><label class="check"><input type="checkbox" name="exclude"' + (d.exclude ? " checked" : "") + '> Exclude from claim</label></div>' +
      '</div><div class="actions"><button class="btn small" type="submit">Save trip claim</button>' +
      '<button class="btn secondary small" type="button" data-action="cra-edit-cancel">Cancel</button>' +
      (row.manual ? '<button class="btn danger small" type="button" data-action="cra-manual-delete" data-id="' + esc(row.manualId) + '">Delete manual trip</button>' :
        '<button class="btn secondary small" type="button" data-action="cra-override-clear" data-id="' + esc(row.id) + '">Reset to Time Book</button>') +
      '</div></form>';
  }
  function craTripCard(row) {
    var flags = [];
    if (row.demo) flags.push("Example");
    if (row.manual) flags.push("Manual");
    if (row.open) flags.push("Still away / not returned");
    if (row.unpaired) flags.push("Return logged without outbound");
    if (row.overridden) flags.push("Edited");
    if (row.mealsOverride != null) flags.push("Meals override");
    if (row.exclude) flags.push("Excluded");
    var h = '<div class="cra-trip' + (row.open ? " open" : "") + (row.exclude ? " excluded" : "") + '">' +
      '<div class="r1"><span>' + esc(row.onDate) + ' · ' + esc(row.afht) + '</span><span class="mono">' + (row.open ? "open" : row.meals + " meal" + (row.meals === 1 ? "" : "s")) + '</span></div>' +
      '<div class="r2"><span>Home on-duty <span class="mono">' + esc(row.onTime) + '</span></span>' +
      '<span>Return off-duty <span class="mono">' + esc(craReturnText(row)) + '</span></span>' +
      '<span>' + craHoursText(row.hoursAway) + '</span>' +
      (row.open ? "" : '<span>Gross ' + money(row.gross) + '</span><span>Est. ' + money(row.deductible) + '</span>') +
      '</div>' +
      (flags.length ? '<div class="flags">' + esc(flags.join(" · ")) + '</div>' : '') +
      (row.notes ? '<div class="small muted">' + esc(row.notes) + '</div>' : '') +
      '<div class="card-actions no-print"><button type="button" class="btn small secondary" data-action="cra-edit" data-id="' + esc(row.id) + '">Edit claim</button></div>' +
      '</div>';
    return h;
  }
  function renderCra() {
    if (!E.craMealsVisible(state.settings)) {
      return '<div class="card empty">CRA Meals (TL2) is hidden. Turn it on in Settings → CRA meals.</div>' + disclaimer();
    }
    var rows = craBookRows();
    var years = E.craYears(rows);
    var thisYear = String(nowZ().getFullYear());
    if (!craUi.year) craUi.year = years.indexOf(thisYear) >= 0 || !years.length ? thisYear : years[0];
    var sum = E.craSummary(rows, craUi.year, state.settings);
    var yearRows = E.craFilterYear(rows, craUi.year);
    var rrName = (state.settings.railroad || "").trim();
    var h = '<div class="print-head">RailRestCrew CRA TL2 Simplified Method · ' + (craUi.year === "all" ? "All years" : craUi.year) +
      (rrName ? " · " + esc(rrName) : "") + (state.settings.homeTerminal ? " · Home terminal " + esc(state.settings.homeTerminal) : "") + '</div>';
    h += '<div class="card"><h2>CRA Meals (TL2)</h2>' +
      '<p class="small muted" style="margin-top:0">Simplified method for railway and transport crews: $' + Number(sum.mealRate).toFixed(2) +
      ' per meal, 1 meal after every 4 hours away, max 3 meals per 24 hours from home-terminal on-duty. Estimated deduction ' +
      sum.deductionPct + '%.</p>' +
      '<div class="toolbar no-print"><label class="lbl" for="craYear">Tax year</label><select id="craYear" aria-label="Tax year">' +
      craYearOptions(rows, craUi.year) + '</select></div>' +
      '<div class="cra-kpis">' +
        '<div class="hw-cell"><div class="k">Eligible trips</div><div class="v mono">' + sum.trips + '</div></div>' +
        '<div class="hw-cell"><div class="k">Hours away</div><div class="v mono">' + (sum.hoursAway ? sum.hoursAway.toFixed(1) : "0") + '</div></div>' +
        '<div class="hw-cell"><div class="k">Eligible meals</div><div class="v mono">' + sum.meals + '</div></div>' +
        '<div class="hw-cell"><div class="k">Gross claim</div><div class="v mono">' + money(sum.gross) + '</div></div>' +
        '<div class="hw-cell"><div class="k">Est. deductible</div><div class="v mono">' + money(sum.deductible) + '</div><div class="s">' + sum.deductionPct + '% of claim</div></div>' +
      '</div>' +
      (sum.reimbursement ? '<p class="cra-note">Non-taxable reimbursement ' + money(sum.reimbursement) + ' subtracted before the deduction percent.</p>' : '') +
      '<p class="cra-note">Hours away run from on-duty at the home terminal to off-duty when you get back. Rest at the AFHT counts as time away. Round trips are built from your Time Book so you do not enter them twice.</p>' +
      '<div class="actions no-print" style="margin-top:10px">' +
        '<button class="btn secondary small" data-action="cra-csv"' + (sum.trips ? "" : " disabled") + '>Export CSV</button>' +
        '<button class="btn secondary small" data-action="print">Print TL2 summary</button>' +
        '<button class="btn small" data-action="cra-add">＋ Manual trip</button>' +
      '</div></div>';

    if (craUi.adding) {
      var d = craUi.draft || craBlankDraft();
      h += '<form id="cra-manual-form" class="card" autocomplete="off"><h2>Add manual round trip</h2>' +
        '<p class="small muted">Punch home on-duty, home return off-duty, and the AFHT. Use this if a trip is missing from the Time Book.</p><div class="grid">' +
        field("craManOnDate", "Home on-duty date", '<input type="date" id="craManOnDate" name="onDate" value="' + esc(d.onDate) + '">') +
        field("craManOnTime", "Home on-duty time", timeInput("craManOnTime", d.onTime, "06:00")) +
        field("craManOffDate", "Home return date", '<input type="date" id="craManOffDate" name="offDate" value="' + esc(d.offDate) + '">') +
        field("craManOffTime", "Home return off-duty", timeInput("craManOffTime", d.offTime, "16:00")) +
        field("craManAfht", "AFHT / destination", '<input type="text" id="craManAfht" name="afht" value="' + esc(d.afht) + '" placeholder="e.g. away terminal">', "", true) +
        field("craManMeals", "Meals override (optional)", '<input type="number" min="0" step="1" id="craManMeals" name="meals" value="' + esc(d.mealsOverride) + '" placeholder="Auto">') +
        field("craManNotes", "Notes", '<input type="text" id="craManNotes" name="notes" value="' + esc(d.notes) + '">', "", true) +
        '</div><div class="actions"><button class="btn" type="submit">Save manual trip</button>' +
        '<button class="btn secondary" type="button" data-action="cra-add-cancel">Cancel</button></div></form>';
    }

    h += '<div class="card"><h2>Annual summary by AFHT</h2>';
    if (!sum.destinations.length) {
      h += '<p class="empty" style="padding:12px 0">No eligible round trips for this year yet. Log an outbound trip that ties up at an AFHT and the return that ties up at home, or add a manual trip.</p>';
    } else {
      h += '<div class="cra-table-wrap table-wrap"><table class="cra-table"><thead><tr><th>AFHT / Destination</th><th class="n">Trips</th><th class="n">Hours away</th><th class="n">Meals</th><th class="n">Gross</th><th class="n">Est. deduction</th></tr></thead><tbody>';
      sum.destinations.forEach(function (g) {
        h += '<tr data-action="cra-expand" data-afht="' + esc(g.afht) + '"><td>' + esc(g.afht) + '</td><td class="n">' + g.trips + '</td><td class="n">' + g.hoursAway.toFixed(2) +
          '</td><td class="n">' + g.meals + '</td><td class="n">' + money(g.gross) + '</td><td class="n">' + money(g.deductible) + '</td></tr>';
      });
      h += '<tr><td><b>Total</b></td><td class="n"><b>' + sum.trips + '</b></td><td class="n"><b>' + sum.hoursAway.toFixed(2) + '</b></td><td class="n"><b>' + sum.meals +
        '</b></td><td class="n"><b>' + money(sum.gross) + '</b></td><td class="n"><b>' + money(sum.deductible) + '</b></td></tr></tbody></table></div>';
      sum.destinations.forEach(function (g) {
        var open = !!craUi.expanded[g.afht];
        h += '<div class="cra-afht"><div class="cra-afht-head" data-action="cra-expand" data-afht="' + esc(g.afht) + '"><div><h3>' + esc(g.afht) + '</h3>' +
          '<div class="small muted">' + g.trips + ' trip' + (g.trips === 1 ? "" : "s") + ' · ' + g.meals + ' meals</div></div>' +
          '<div class="tot">' + money(g.gross) + '<br>' + money(g.deductible) + ' deductible<br><span class="no-print">' + (open ? "Hide trips" : "Show trips") + '</span></div></div>';
        if (open) h += '<div class="cra-cards">' + g.rows.map(craTripCard).join("") + '</div>' +
          '<div class="cra-table-wrap"><table class="cra-table"><thead><tr><th>Date</th><th>On duty</th><th>Return off</th><th class="n">Hours</th><th class="n">Meals</th><th class="n">Claim</th><th>Notes</th></tr></thead><tbody>' +
          g.rows.map(function (r) {
            return '<tr><td class="mono">' + esc(r.onDate) + '</td><td class="mono">' + esc(r.onTime) + '</td><td class="mono">' + esc(r.offDate + " " + r.offTime) +
              '</td><td class="n">' + (r.hoursAway == null ? "" : r.hoursAway.toFixed(2)) + '</td><td class="n">' + r.meals + '</td><td class="n">' + money(r.gross) +
              '</td><td>' + esc(r.notes || "") + '</td></tr>';
          }).join("") + '</tbody></table></div>';
        h += '</div>';
      });
    }
    h += '</div>';

    if (craUi.editId) {
      var editing = yearRows.filter(function (r) { return r.id === craUi.editId; })[0] || rows.filter(function (r) { return r.id === craUi.editId; })[0];
      if (editing) h += '<div class="card no-print"><h2>Edit trip claim</h2><p class="small muted" style="margin-top:0">' + esc(editing.onDate) + ' · ' + esc(editing.afht) + '</p>' + craEditForm(editing) + '</div>';
    }

    h += '<div class="card"><h2>Per-trip breakdown</h2>';
    if (!yearRows.length) h += '<p class="empty" style="padding:12px 0">No CRA trips in this year.</p>';
    else {
      h += '<div class="cra-table-wrap table-wrap"><table class="cra-table"><thead><tr><th>Date</th><th>AFHT</th><th>Home on-duty</th><th>Home return</th><th class="n">Elapsed</th><th class="n">Meals</th><th class="n">Claim</th><th>Notes</th><th class="no-print">Edit</th></tr></thead><tbody>';
      yearRows.forEach(function (r) {
        h += '<tr class="' + (r.open ? "open" : "") + '"><td class="mono">' + esc(r.onDate) + '</td><td>' + esc(r.afht) + '</td><td class="mono">' + esc(r.onTime) +
          '</td><td class="mono">' + (r.offDuty ? esc((r.offDate || "") + " " + r.offTime) : "still away") + '</td><td class="n">' + (r.hoursAway == null ? "" : r.hoursAway.toFixed(2)) +
          '</td><td class="n">' + (r.open ? "—" : r.meals) + '</td><td class="n">' + (r.open ? "—" : money(r.gross)) + '</td><td>' + esc([r.notes, r.manual ? "Manual" : "", r.overridden ? "Edited" : "", r.mealsOverride != null ? "Meals override" : "", r.exclude ? "Excluded" : ""].filter(Boolean).join(" · ")) +
          '</td><td class="no-print"><button type="button" class="btn small secondary" data-action="cra-edit" data-id="' + esc(r.id) + '">Edit</button></td></tr>';
      });
      h += '</tbody></table></div><div class="cra-cards">' + yearRows.map(craTripCard).join("") + '</div>';
    }
    h += '</div>' + craDisclaimer() + disclaimer();
    return h;
  }
  function paintCraNav() {
    var btn = document.getElementById("nav-cra");
    var nav = document.querySelector(".bottomnav");
    var show = E.craMealsVisible(state.settings);
    if (btn) btn.hidden = !show;
    if (nav) nav.classList.toggle("nav-6", !!show);
    if (!show && view === "cra") view = "settings";
  }
  function craFormValue(form, ids) {
    for (var i = 0; i < ids.length; i++) {
      var el = form.querySelector("#" + ids[i]) || form.querySelector('[name="' + ids[i] + '"]');
      if (el) return el.value;
    }
    return "";
  }
  function readCraForm(form) {
    var onTime = craFormValue(form, ["craOnTime", "craManOnTime", "onTime"]);
    var offTime = craFormValue(form, ["craOffTime", "craManOffTime", "offTime"]);
    var meals = craFormValue(form, ["craMeals", "craManMeals", "meals"]);
    var excludeEl = form.querySelector('[name="exclude"]');
    var o = {
      onDate: craFormValue(form, ["craOnDate", "craManOnDate", "onDate"]),
      onTime: normalizeTime(onTime) || onTime,
      offDate: craFormValue(form, ["craOffDate", "craManOffDate", "offDate"]),
      offTime: normalizeTime(offTime) || offTime,
      afht: String(craFormValue(form, ["craAfht", "craManAfht", "afht"]) || "").trim(),
      mealsOverride: meals,
      notes: String(craFormValue(form, ["craNotes", "craManNotes", "notes"]) || "").trim(),
      exclude: !!(excludeEl && excludeEl.checked)
    };
    if (o.mealsOverride === "" || o.mealsOverride == null) o.mealsOverride = null;
    return o;
  }

  // ---------- routing ----------
  function go(v) {
    view = v;
    if (v !== "log") { /* keep draft? */ }
    render();
    var sc = document.getElementById("app"); if (sc) sc.scrollTop = 0;
  }

  function render() {
    var app = $("#app");
    var banner = $("#install-banner");
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
    applyZone();
    E.setRules(rules());
    paintCraNav();
    var html = view === "now" ? renderNow() : view === "log" ? renderLog() : view === "book" ? renderBook() : view === "cra" ? renderCra() : view === "rules" ? renderRules() : renderSettings();
    app.innerHTML = html;
    if (banner) app.insertBefore(banner, app.firstChild);
    $all(".bottomnav button").forEach(function (b) { b.classList.toggle("active", b.dataset.view === view); });
    if (view === "log") { updatePreview(); paintCrewSuggest(); }
    paintInstall();
    tickClock();
  }

  function tickClock() {
    var d = nowZ();
    var badge = $("#rules-badge");
    if (badge) badge.innerHTML = rulesetBadge();
    var days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    $("#clock").innerHTML = days[d.getDay()] + " " + d.getDate() + "<br>" + timeStr(d) + " " + esc(zoneAbbr(d));
  }

  // ---------- events ----------
  document.addEventListener("click", function (ev) {
    if (ev.target.id === "install-modal") { closeInstallModal(); return; }
    var nav = ev.target.closest("[data-view]");
    if (nav) {
      var v = nav.dataset.view;
      if (v === "log" && view !== "log") {
        var op = openTrip();
        if (op && !editingId) { editingId = op.id; draft = Object.assign({}, op); toast("Finishing your open trip — add the tie-up time"); }
        else if (!editingId) draft = null;
      }
      go(v); return;
    }
    var term = ev.target.closest("[data-term]");
    if (term) {
      $("#terminalType").value = term.dataset.term;
      $all("#term-seg button").forEach(function (b) { b.classList.toggle("on", b === term); });
      $all(".away-only").forEach(function (el) { el.hidden = term.dataset.term !== "away"; });
      draft = readForm($("#trip-form"));
      updatePreview(); return;
    }
    var eb = ev.target.closest("[data-edit-btn]");
    if (eb) {
      ev.stopPropagation();
      var te = state.trips.filter(function (x) { return x.id === eb.dataset.editBtn; })[0];
      pendingDelete = null;
      if (te) { editingId = te.id; draft = Object.assign({}, te, { nextDay: te.overnight && te.offTime >= te.onTime }); go("log"); }
      return;
    }
    var db = ev.target.closest("[data-del-btn]");
    if (db) { ev.stopPropagation(); pendingDelete = { id: db.dataset.delBtn, where: "card" }; render(); return; }
    var dc = ev.target.closest("[data-del-confirm]");
    if (dc) {
      ev.stopPropagation();
      var did = dc.dataset.delConfirm;
      state.trips = state.trips.filter(function (x) { return x.id !== did; });
      if (editingId === did) { editingId = null; draft = null; }
      pendingDelete = null;
      save(); toast("Trip deleted"); render(); return;
    }
    if (ev.target.closest("[data-del-cancel]")) { ev.stopPropagation(); pendingDelete = null; render(); return; }
    var edit = ev.target.closest("[data-edit]");
    if (edit) {
      var t = state.trips.filter(function (x) { return x.id === edit.dataset.edit; })[0];
      if (t) { editingId = t.id; draft = Object.assign({}, t, { nextDay: t.overnight && t.offTime >= t.onTime }); go("log"); }
      return;
    }
    var act = ev.target.closest("[data-action]");
    if (!act) return;
    var a = act.dataset.action;
    if (a === "install-dismiss") {
      try { localStorage.setItem(I.DISMISS_KEY, "1"); } catch (e) {}
      paintInstall();
      return;
    }
    if (a === "install-open") { openInstallModal(); return; }
    if (a === "install-close") { closeInstallModal(); return; }
    if (a === "install-go") { runInstallPrompt(); return; }
    if (a === "stub-fill") {
      syncAllHm(document);
      var g = (document.getElementById("stubGross") || {}).value;
      var hh = (document.getElementById("stubHours") || {}).value;
      var mm = (document.getElementById("stubMiles") || {}).value;
      var rr = E.ratesFromStub(g, hh, mm);
      var msg = document.getElementById("stub-msg");
      if (!rr) { if (msg) msg.textContent = "Enter gross pay and either hours worked or miles paid."; return; }
      setRateFields(rr);
      if (msg) msg.textContent = "Rates filled: $" + rr.hourly.toFixed(2) + "/hr · $" + rr.day.toFixed(2) + " per 100 mi · $" + rr.mile.toFixed(4) + "/mi. Tap Save settings to keep them.";
      return;
    }
    if (a === "crew-add" || a === "crew-remove") {
      var cform = $("#trip-form"); if (!cform) return;
      draft = readForm(cform);
      var crows = (draft.crew || []).slice();
      if (a === "crew-add") crows.push({ role: "", name: "" });
      else {
        crows.splice(Number(act.dataset.crewRemove), 1);
        if (!crows.length) crows = [{ role: "", name: "" }];
      }
      draft.crew = crows;
      var crewTop = document.getElementById("app").scrollTop;
      render();
      document.getElementById("app").scrollTop = crewTop;
      return;
    }
    if (a === "crew-fill") {
      var name = act.getAttribute("data-name") || "";
      var inputs = $all('#crew-rows [data-crew="name"]');
      var target = crewFocus && crewFocus.isConnected && !crewFocus.value.trim() ? crewFocus : null;
      if (!target) target = inputs.filter(function (el) { return !el.value.trim(); })[0];
      if (target) {
        target.value = name;
        draft = readForm($("#trip-form"));
        paintCrewSuggest();
        try { target.focus(); } catch (e) {}
        return;
      }
      var fillForm = $("#trip-form");
      if (!fillForm) return;
      draft = readForm(fillForm);
      draft.crew = (draft.crew || []).concat([{ role: "", name: name }]);
      render();
      return;
    }
    if (a === "claim-add" || a === "claim-remove") {
      var form = $("#trip-form"); if (!form) return;
      draft = readForm(form);
      var rows = claimRowsFor(draft);
      if (a === "claim-add") rows.push({ type: "", hours: "", amount: "" });
      else {
        var idx = Number(act.dataset.claimRemove);
        if (rows.length <= 1) rows = [{ type: "", hours: "", amount: "" }];
        else rows.splice(idx, 1);
      }
      draft.claims = rows;
      var keepTop = document.getElementById("app").scrollTop;
      render();
      document.getElementById("app").scrollTop = keepTop;
      var newRows = $all("#claim-rows .claim-row");
      var focusRow = newRows[a === "claim-add" ? newRows.length - 1 : Math.min(Number(act.dataset.claimRemove) || 0, newRows.length - 1)];
      if (focusRow && a === "claim-add") { var fi = focusRow.querySelector('[data-claim="type"]'); if (fi) { try { fi.focus({ preventScroll: true }); } catch (e) { fi.focus(); } } }
      return;
    }
    if (a === "onduty") {
      var now = new Date();
      draft = Object.assign(blankDraft(), { onTime: timeStr(now) });
      editingId = null; go("log");
    } else if (a === "tieup") {
      var op = openTrip();
      if (op) { editingId = op.id; draft = Object.assign({}, op, { offTime: timeStr(new Date()) }); go("log"); }
    } else if (a === "cancel-form") {
      editingId = null; draft = null; go("now");
    } else if (a === "delete-trip") {
      if (editingId) { pendingDelete = { id: editingId, where: "form" }; render(); }
    } else if (a === "delete-trip-confirm") {
      if (editingId) {
        state.trips = state.trips.filter(function (x) { return x.id !== editingId; });
        save(); editingId = null; draft = null; pendingDelete = null; toast("Trip deleted"); go("book");
      }
    } else if (a === "delete-trip-cancel") {
      pendingDelete = null; render();
    } else if (a === "csv") {
      download("RailRestCrew-TimeBook-" + todayStr() + ".csv", E.toCSV(state.trips, state.settings), "text/csv;charset=utf-8");
      toast("CSV downloaded");
    } else if (a === "backup") {
      download("RailRestCrew-backup-" + todayStr() + ".json", E.makeBackup({
        trips: state.trips, settings: state.settings, crewRoster: state.crewRoster,
        craManualTrips: state.craManualTrips, craOverrides: state.craOverrides
      }), "application/json");
      toast("Backup downloaded");
    } else if (a === "cra-csv") {
      download("RailRestCrew-CRA-TL2-" + (craUi.year || todayStr()) + ".csv", E.craToCSV(craBookRows(), craUi.year || "all", state.settings), "text/csv;charset=utf-8");
      toast("CRA TL2 CSV downloaded");
    } else if (a === "cra-add") {
      craUi.adding = true; craUi.editId = null; craUi.draft = craBlankDraft(); render();
    } else if (a === "cra-add-cancel") {
      craUi.adding = false; craUi.draft = null; render();
    } else if (a === "cra-edit") {
      var er = craBookRows().filter(function (x) { return x.id === act.dataset.id; })[0];
      craUi.editId = act.dataset.id; craUi.adding = false;
      craUi.draft = er ? { onDate: er.onDate, onTime: er.onTime, offDate: er.offDate, offTime: er.offTime, afht: er.afht, mealsOverride: er.mealsOverride, notes: er.notes, exclude: er.exclude } : null;
      render();
      var editForm = document.getElementById("cra-edit-form");
      if (editForm) { try { editForm.scrollIntoView({ block: "start" }); } catch (e) { editForm.scrollIntoView(true); } }
    } else if (a === "cra-edit-cancel") {
      craUi.editId = null; craUi.draft = null; render();
    } else if (a === "cra-expand") {
      var af = act.dataset.afht;
      craUi.expanded[af] = !craUi.expanded[af];
      render();
    } else if (a === "cra-override-clear") {
      delete state.craOverrides[act.dataset.id];
      craUi.editId = null; craUi.draft = null;
      save(); toast("Claim reset to Time Book times"); render();
    } else if (a === "cra-manual-delete") {
      state.craManualTrips = state.craManualTrips.filter(function (t) { return t.id !== act.dataset.id; });
      craUi.editId = null; craUi.draft = null;
      save(); toast("Manual trip deleted"); render();
    } else if (a === "print") {
      window.print();
    } else if (a === "demo") {
      var ex = demoTrips();
      state.trips = state.trips.filter(function (t) { return !t.demo; }).concat(ex);
      save(); toast(ex.length + " example trips loaded"); go("now");
    } else if (a === "demo-clear") {
      state.trips = state.trips.filter(function (t) { return !t.demo; });
      save(); toast("Example trips removed"); render();
    } else if (a === "wipe") {
      if (confirm("Delete ALL trips from this device? Download a backup first if you want to keep them.")) {
        state.trips = []; state.craManualTrips = []; state.craOverrides = {};
        save(); toast("All trips deleted"); render();
      }
    }
  });

  document.addEventListener("input", function (ev) {
    if (ev.target.classList && ev.target.classList.contains("time24")) autoColon(ev.target, ev);
    if (ev.target.getAttribute && ev.target.getAttribute("data-hm-part")) syncHm(ev.target.closest("[data-hm]"));
    if (ev.target.closest("#trip-form")) { draft = readForm($("#trip-form")); updatePreview(); }
    if (ev.target.getAttribute && ev.target.getAttribute("data-crew") === "name") paintCrewSuggest();
    if (ev.target.dataset && ev.target.dataset.rate) syncRatesFrom(ev.target);
    if (ev.target.closest && ev.target.closest(".claim-row")) refreshClaimsSubtotal();
    if (ev.target.id === "search") {
      filters.q = ev.target.value;
      var pos = ev.target.selectionStart;
      render();
      var s = $("#search"); if (s) { s.focus(); try { s.setSelectionRange(pos, pos); } catch (e) {} }
    }
  });
  document.addEventListener("change", function (ev) {
    if (ev.target.id === "shortOnly") { filters.shortOnly = ev.target.checked; render(); }
    if (ev.target.id === "groupMode") { state.settings.groupMode = ev.target.value; save(); render(); }
    if (ev.target.id === "craYear") { craUi.year = ev.target.value; render(); }
    if (ev.target.id === "restore") {
      var file = ev.target.files && ev.target.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var data = E.readBackup(String(reader.result));
          var merge = state.trips.length && confirm("OK = merge with your current trips. Cancel = replace your current trips.");
          if (merge) {
            var ids = {}; state.trips.forEach(function (t) { ids[t.id] = true; });
            state.trips = state.trips.concat(data.trips.filter(function (t) { return !ids[t.id]; }));
          } else {
            if (state.trips.length && !confirm("Replace your current " + state.trips.length + " trips with the backup?")) return;
            state.trips = data.trips;
          }
          state.settings = Object.assign({}, DEFAULT_SETTINGS, state.settings, E.migrateSettings(data.settings || {}, { legacyBook: !(data.settings && data.settings.distanceUnit) }));
          if (!E.RULESETS[state.settings.ruleset]) state.settings.ruleset = "ca";
          if (merge) state.crewRoster = E.mergeRoster(data.crewRoster || [], state.crewRoster);
          else state.crewRoster = (data.crewRoster || []).slice();
          if (merge) {
            var manIds = {};
            state.craManualTrips.forEach(function (t) { manIds[t.id] = true; });
            state.craManualTrips = state.craManualTrips.concat((data.craManualTrips || []).filter(function (t) { return !manIds[t.id]; }));
            state.craOverrides = Object.assign({}, data.craOverrides || {}, state.craOverrides);
          } else {
            state.craManualTrips = (data.craManualTrips || []).slice();
            state.craOverrides = Object.assign({}, data.craOverrides || {});
          }
          save(); toast("Restored " + data.trips.length + " trips"); go("book");
        } catch (e) { alert("Could not restore: " + e.message); }
      };
      reader.readAsText(file);
    }
  });
  document.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (ev.target.id === "trip-form") saveForm(ev.target);
    if (ev.target.id === "settings-form") {
      var f = new FormData(ev.target);
      var s = state.settings;
      ["homeTerminal", "payMode", "hourlyRate", "mileRate", "tripRate", "basicDayRate", "shiftDiffAfternoon", "shiftDiffNight", "callLeadMinutes"].forEach(function (k) { s[k] = (f.get(k) || "").trim(); });
      s.otAfter8 = f.get("otAfter8") === "on";
      s.shiftDiff = f.get("shiftDiff") === "on";
      s.resetHours = Number(f.get("resetHours")) === 36 ? 36 : 32;
      s.clock24 = true;
      s.craMealsVisible = ["auto", "on", "off"].indexOf(f.get("craMealsVisible")) >= 0 ? f.get("craMealsVisible") : "auto";
      s.craMealRate = (f.get("craMealRate") || "").trim();
      s.craDeductionPct = (f.get("craDeductionPct") || "").trim();
      s.craReimbursement = (f.get("craReimbursement") || "").trim();
      state.settings = E.migrateSettings(s);
      save(); toast("Settings saved"); render();
    }
    if (ev.target.id === "cra-manual-form") {
      var man = readCraForm(ev.target);
      if (!man.onDate || !validTime(man.onTime) || !validTime(man.offTime) || !man.afht) {
        toast("Enter home on-duty, return off-duty, and AFHT.");
        return;
      }
      man.id = E.uid();
      var manNorm = E.normalizeCraManualTrip(man);
      if (!manNorm.offDuty || manNorm.offDuty <= manNorm.onDuty) {
        toast("Home return must be after on-duty at the home terminal.");
        return;
      }
      state.craManualTrips.push(manNorm);
      craUi.adding = false; craUi.draft = null;
      save(); toast("Manual CRA trip saved"); render();
      return;
    }
    if (ev.target.id === "cra-edit-form") {
      var edit = readCraForm(ev.target);
      var cid = ev.target.getAttribute("data-cra-id") || "";
      if (!edit.onDate || !validTime(edit.onTime)) { toast("Enter the home on-duty date and time."); return; }
      if (edit.offTime && !validTime(edit.offTime)) { toast("Enter a valid return off-duty time."); return; }
      if (edit.offTime) {
        var probe = E.normalizeCraManualTrip(edit);
        if (!probe.offDuty || probe.offDuty <= probe.onDuty) { toast("Home return must be after on-duty at the home terminal."); return; }
      }
      if (cid.indexOf("man:") === 0) {
        var mid = cid.slice(4);
        state.craManualTrips = state.craManualTrips.map(function (t) {
          if (t.id !== mid) return t;
          return E.normalizeCraManualTrip(Object.assign({}, t, edit, { id: mid, mealsOverride: edit.mealsOverride }));
        });
      } else {
        state.craOverrides[cid] = {
          onDate: edit.onDate, onTime: edit.onTime, offDate: edit.offDate, offTime: edit.offTime,
          afht: edit.afht, meals: edit.mealsOverride, notes: edit.notes, exclude: edit.exclude
        };
      }
      craUi.editId = null; craUi.draft = null;
      save(); toast("CRA trip claim updated"); render();
      return;
    }
    if (ev.target.id === "rules-form") {
      syncAllHm(ev.target);
      var g = new FormData(ev.target);
      var st = state.settings;
      st.ruleset = E.RULESET_IDS.indexOf(g.get("ruleset")) >= 0 ? g.get("ruleset") : "ca";
      st.distanceUnit = ["auto", "mi", "km"].indexOf(g.get("distanceUnit")) >= 0 ? g.get("distanceUnit") : "auto";
      st.railroad = railroadFromForm(g);
      var typed = (g.get("timeZoneCustom") || "").trim();
      if (typed) {
        if (!TZ.isValidZone(typed)) { alert("\"" + typed + "\" is not a valid IANA time zone. Example: Europe/London"); return; }
        st.timeZone = typed;
      } else {
        st.timeZone = g.get("timeZone") || "";
      }
      ["customCountry", "customMaxDuty", "customRestHome", "customRestAway", "customCap7", "customCap28", "customCapMode", "customResetHours", "auMaxDuty", "auRestHome", "auRestAway", "nzMaxDuty", "nzRestHome", "nzRestAway"].forEach(function (k) { st[k] = (g.get(k) || "").trim(); });
      applyZone();
      save(); toast("Saved · " + rulesetBadge().replace(/<[^>]*>/g, "").replace(/&amp;/g, "&")); render();
    }
  });
  document.addEventListener("change", function (ev) {
    if (ev.target.id === "ruleset") {
      var cf = $("#custom-fields"); if (cf) cf.hidden = ev.target.value !== "custom";
      var auf = $("#au-fields"); if (auf) auf.hidden = ev.target.value !== "au";
      var nzf = $("#nz-fields"); if (nzf) nzf.hidden = ev.target.value !== "nz";
    }
    if (ev.target.id === "ruleset-quick") {
      state.settings.ruleset = E.RULESET_IDS.indexOf(ev.target.value) >= 0 ? ev.target.value : "ca";
      save(); E.setRules(rules()); toast("Rulebook · " + rules().short); render();
    }
    if (ev.target.getAttribute && ev.target.getAttribute("data-crew") === "role") {
      var row = ev.target.closest(".crew-row");
      var custom = row && row.querySelector('[data-crew="roleCustom"]');
      if (custom) {
        custom.hidden = ev.target.value !== "__other";
        if (ev.target.value === "__other") { try { custom.focus(); } catch (e) {} }
      }
    }
  });

  function railroadFromForm(g) {
    var sel = g.get("railroadSel") || "";
    if (sel === "__other") return (g.get("railroadCustom") || "").trim();
    return sel;
  }

  var savedTimer = null;
  function showSaved(id, msg) {
    var el = document.getElementById(id || "saved-rules");
    if (!el) return;
    el.textContent = msg || "✓ Saved";
    el.classList.add("show");
    clearTimeout(savedTimer);
    savedTimer = setTimeout(function () { el.classList.remove("show"); }, 2200);
  }

  function updateBadge() {
    var badge = $("#rules-badge");
    if (badge) badge.innerHTML = rulesetBadge();
  }

  /** Auto-save the country / railroad / time zone card without re-rendering (keeps focus & typed text). */
  function autosaveRules(ev) {
    var form = $("#rules-form");
    if (!form) return;
    var t = ev.target;
    var st = state.settings;
    if (t.id === "railroadSel") {
      var wrap = $("#railroad-custom-wrap");
      if (wrap) wrap.hidden = t.value !== "__other";
      if (t.value === "__other") {
        var ci = $("#railroadCustom");
        st.railroad = ci ? ci.value.trim() : "";
        if (ci && ev.type === "change") setTimeout(function () { ci.focus(); }, 50);
      } else {
        st.railroad = t.value;
      }
    } else if (t.id === "railroadCustom") {
      st.railroad = t.value.trim();
    } else if (t.id === "ruleset") {
      st.ruleset = E.RULESET_IDS.indexOf(t.value) >= 0 ? t.value : "ca";
      var cf = $("#custom-fields"); if (cf) cf.hidden = st.ruleset !== "custom";
      var auf = $("#au-fields"); if (auf) auf.hidden = st.ruleset !== "au";
      var nzf = $("#nz-fields"); if (nzf) nzf.hidden = st.ruleset !== "nz";
      if (ev.type === "change") { save(); E.setRules(rules()); updateBadge(); showSaved(); render(); return; }
    } else if (t.id === "distanceUnit") {
      st.distanceUnit = ["auto", "mi", "km"].indexOf(t.value) >= 0 ? t.value : "auto";
    } else if (t.id === "timeZone") {
      st.timeZone = t.value || "";
      var tc = $("#timeZoneCustom"); if (tc) tc.value = "";
    } else if (t.id === "timeZoneCustom") {
      var typed = t.value.trim();
      if (typed && !TZ.isValidZone(typed)) { if (ev.type === "change") showSaved("saved-rules", "Not a valid zone yet"); return; }
      if (typed) st.timeZone = typed;
      else { var zs = $("#timeZone"); st.timeZone = zs ? zs.value || "" : ""; }
    } else if (t.closest && t.closest("[data-hm]")) {
      var box = t.closest("[data-hm]");
      syncHm(box);
      var hid = box.querySelector('input[type="hidden"]');
      if (!hid || !hid.name) return;
      st[hid.name] = hid.value.trim();
    } else if (/^(custom|au|nz)/.test(t.id)) {
      st[t.id] = (t.value || "").trim();
    } else {
      return;
    }
    applyZone();
    E.setRules(rules());
    save();
    updateBadge();
    tickClock();
    showSaved();
    // Custom rule numbers change the Status/Rules screens, which re-render on next visit.
  }

  document.addEventListener("input", function (ev) {
    if (ev.target.closest && ev.target.closest("#rules-form") && ev.target.tagName !== "SELECT") autosaveRules(ev);
  });
  document.addEventListener("change", function (ev) {
    if (ev.target.closest && ev.target.closest("#rules-form")) autosaveRules(ev);
  });

  // ---------- Mobile keyboard: keep the focused field visible ----------
  var kbActive = false;
  function isField(el) {
    if (!el || !el.matches) return false;
    if (el.matches("textarea, select")) return true;
    if (!el.matches("input")) return false;
    return ["checkbox", "radio", "file", "button", "submit", "hidden"].indexOf((el.type || "").toLowerCase()) < 0;
  }
  function scrollFieldIntoView(el) {
    if (!el || document.activeElement !== el) return;
    try { el.scrollIntoView({ behavior: "smooth", block: "center", inline: "nearest" }); }
    catch (e) { el.scrollIntoView(false); }
    // If still hidden behind the bottom nav or outside the visible viewport, nudge again.
    setTimeout(function () {
      if (document.activeElement !== el) return;
      var r = el.getBoundingClientRect();
      var vh = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      var nav = document.querySelector(".bottomnav");
      var navH = nav && getComputedStyle(nav).display !== "none" ? nav.getBoundingClientRect().height : 0;
      if (r.bottom > vh - navH - 8 || r.top < 8) {
        try { el.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) { el.scrollIntoView(false); }
      }
    }, 300);
  }
  function keyboardOpen(on) {
    kbActive = on;
    document.body.classList.toggle("kb-open", on);
  }
  document.addEventListener("focusin", function (ev) {
    var el = ev.target;
    if (el && el.getAttribute && el.getAttribute("data-crew") === "name") crewFocus = el;
    if (!isField(el)) return;
    keyboardOpen(true);
    setTimeout(function () { scrollFieldIntoView(el); }, 250);
  });
  document.addEventListener("focusout", function (ev) {
    var el = ev.target;
    if (el && el.getAttribute && el.getAttribute("data-hm-part")) {
      commitHm(el.closest("[data-hm]"));
      if (el.closest("#trip-form")) { draft = readForm($("#trip-form")); updatePreview(); }
    }
    if (el && el.classList && el.classList.contains("time24")) {
      el.value = normalizeTime(el.value);
      el.classList.toggle("bad-time", !!el.value && !validTime(el.value));
      if (el.closest("#trip-form")) { draft = readForm($("#trip-form")); updatePreview(); }
    }
    setTimeout(function () {
      if (!isField(document.activeElement)) keyboardOpen(false);
    }, 150);
  });
  if (window.visualViewport) {
    var lastVH = window.visualViewport.height;
    window.visualViewport.addEventListener("resize", function () {
      var vh = window.visualViewport.height;
      var shrunk = vh < window.innerHeight - 120;
      if (isField(document.activeElement)) {
        keyboardOpen(true);
        if (vh < lastVH) scrollFieldIntoView(document.activeElement);
      } else if (!shrunk) {
        keyboardOpen(false);
      }
      lastVH = vh;
    });
  }

  // ---------- Install / Add to Home Screen ----------
  function shareIcon() {
    return '<svg class="share-ico" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M12 4v10M8.5 7.5L12 4l3.5 3.5M6 12v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6"/></svg>';
  }
  function stepItems(info) {
    return info.steps.map(function (s) {
      var html = esc(s);
      if (s.indexOf("Share icon") >= 0) html = html.replace("Share icon", "Share icon " + shareIcon());
      return "<li>" + html + "</li>";
    }).join("");
  }
  function stepsHtml(mode) {
    var info = I.instructions(mode);
    return "<h3>" + esc(info.title) + "</h3><p>" + esc(info.lead) + '</p><ol class="install-steps">' + stepItems(info) + "</ol>";
  }
  function currentInstallEnv() {
    var display = "browser";
    try {
      if (window.matchMedia("(display-mode: standalone)").matches) display = "standalone";
      else if (window.matchMedia("(display-mode: fullscreen)").matches) display = "fullscreen";
      else if (window.matchMedia("(display-mode: minimal-ui)").matches) display = "minimal-ui";
    } catch (e) {}
    var dismissed = false;
    try { dismissed = localStorage.getItem(I.DISMISS_KEY) === "1"; } catch (e2) {}
    return {
      ua: navigator.userAgent || "",
      touchPoints: navigator.maxTouchPoints || 0,
      displayMode: display,
      navigatorStandalone: navigator.standalone === true,
      dismissed: dismissed,
      hasPrompt: !!deferredInstall
    };
  }
  function bannerHtml(st) {
    var info = I.instructions(st.mode);
    var body = st.canNative
      ? "<p>" + esc(info.lead) + "</p>"
      : "<p>" + esc(info.lead) + '</p><ol class="install-steps">' + stepItems(info) + "</ol>";
    var btn = st.canNative ? '<button type="button" class="btn amber small" data-action="install-go">Install App</button>' : "";
    var title = st.canNative && st.platform === "desktop" ? "Install RailRestCrew" : info.title;
    return '<div class="install-copy"><strong>' + esc(title) + "</strong>" + body + "</div>" +
      '<div class="install-actions">' + btn +
      '<button type="button" class="install-x" data-action="install-dismiss" aria-label="Dismiss install tip">×</button></div>';
  }
  function installCardInner(st) {
    if (!st || st.installed) {
      return '<h2>Install on your phone</h2><p class="small" style="margin:0">RailRestCrew is installed on this device. Open it from your home screen. It works offline, and your trips stay on this phone.</p>';
    }
    return '<h2>Install on your phone</h2>' +
      '<p class="small" style="margin-top:0">There is no app-store download. Add it to your home screen and it opens like an app, offline. Your trips stay on this device.</p>' +
      (st.canNative ? '<div class="actions" style="margin-top:0"><button type="button" class="btn amber" data-action="install-go">Install App</button></div>' : "") +
      stepsHtml("ios") + stepsHtml("android-manual") + stepsHtml("desktop");
  }
  function paintInstall() {
    if (!I) return;
    var st = I.installState(currentInstallEnv());
    var menu = $("#install-menu");
    if (menu) menu.hidden = !st.showMenu;
    var banner = $("#install-banner");
    if (banner) {
      if (!st.showBanner) { banner.hidden = true; banner.innerHTML = ""; }
      else { banner.innerHTML = bannerHtml(st); banner.hidden = false; }
    }
    var card = $("#install-card");
    if (card) card.innerHTML = installCardInner(st);
  }
  function closeInstallModal() {
    var modal = $("#install-modal");
    if (!modal) return;
    modal.hidden = true;
    modal.innerHTML = "";
    var menu = $("#install-menu");
    if (menu && !menu.hidden) { try { menu.focus(); } catch (e) {} }
  }
  function openInstallModal() {
    if (!I) return;
    var st = I.installState(currentInstallEnv());
    var modal = $("#install-modal");
    if (!modal) return;
    modal.hidden = false;
    modal.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="install-title"><h2 id="install-title">Install / Add to Home Screen</h2>' +
      (st.canNative ? '<div class="actions" style="margin-top:0"><button type="button" class="btn amber" data-action="install-go">Install App</button></div>' : "") +
      (st.installed ? "<p>RailRestCrew is already installed on this device.</p>" : stepsHtml("ios") + stepsHtml("android-manual") + stepsHtml("desktop")) +
      '<div class="actions"><button type="button" class="btn" data-action="install-close">Close</button></div></div>';
    var closeBtn = modal.querySelector("[data-action='install-close']");
    if (closeBtn) { try { closeBtn.focus(); } catch (e) {} }
  }
  function runInstallPrompt() {
    if (!deferredInstall) { openInstallModal(); return; }
    var promptEv = deferredInstall;
    var done = promptEv.prompt();
    var choice = promptEv.userChoice || done;
    Promise.resolve(choice).then(function (result) {
      deferredInstall = null;
      if (result && result.outcome === "accepted") {
        try { localStorage.setItem(I.DISMISS_KEY, "1"); } catch (e) {}
        closeInstallModal();
        toast("Installing RailRestCrew");
      }
      paintInstall();
    }).catch(function () { paintInstall(); });
  }
  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferredInstall = e;
    paintInstall();
  });
  window.addEventListener("appinstalled", function () {
    deferredInstall = null;
    try { localStorage.setItem(I.DISMISS_KEY, "1"); } catch (e) {}
    closeInstallModal();
    paintInstall();
    toast("RailRestCrew added to your home screen");
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") {
      var modal = $("#install-modal");
      if (modal && !modal.hidden) closeInstallModal();
    }
  });

  // ---------- start ----------
  load();
  applyZone();
  if (location.hash === "#book") view = "book";
  if (location.hash === "#cra" || location.hash === "#meals") view = "cra";
  render();
  setInterval(function () { tickClock(); if (view === "now") render(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden && view === "now") render(); });

  if ("serviceWorker" in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener("load", function () { navigator.serviceWorker.register("./sw.js").catch(function () {}); });
  }

  // Debug/testing hook (read-only helpers)
  window.RailRestCrew = { state: state, go: go, render: render };
})();
