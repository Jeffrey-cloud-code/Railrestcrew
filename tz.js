/*
 * RailRestCrew time-zone layer.
 *
 * Trip times are stored as wall-clock strings ("YYYY-MM-DDTHH:MM") in the
 * app's selected time zone. The calculation engines read calendar fields with
 * Date#getHours()/getDate()/... (device-local), so this layer makes those
 * getters return the wall clock of the SELECTED zone instead:
 *   - dates created from stored strings are "zone dates" whose getters show
 *     the selected zone's wall clock;
 *   - "now" is converted to a zone date for the selected zone.
 * Durations are differences of getTime(), so they stay true elapsed hours
 * across daylight-saving changes. When the selected zone is the device zone,
 * every result is identical to plain local time.
 */
(function (root) {
  "use strict";
  var NativeDate = Date;
  var fmtCache = {};

  function deviceZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"; } catch (e) { return "UTC"; }
  }
  function isValidZone(tz) {
    if (!tz || typeof tz !== "string") return false;
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch (e) { return false; }
  }
  var current = deviceZone();

  function fmt(tz) {
    if (!fmtCache[tz]) {
      fmtCache[tz] = new Intl.DateTimeFormat("en-US", {
        timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit"
      });
    }
    return fmtCache[tz];
  }

  /** Wall-clock parts of an instant in tz. */
  function partsAt(ms, tz) {
    var o = {};
    fmt(tz).formatToParts(new NativeDate(ms)).forEach(function (p) { o[p.type] = p.value; });
    var h = Number(o.hour); if (h === 24) h = 0;
    return { y: Number(o.year), m: Number(o.month), d: Number(o.day), h: h, mi: Number(o.minute), s: Number(o.second) };
  }

  /** Offset of tz from UTC (ms) at an instant. */
  function offsetAt(ms, tz) {
    var p = partsAt(ms, tz);
    var asUTC = NativeDate.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s);
    return asUTC - Math.floor(ms / 1000) * 1000;
  }

  /** Instant for a wall-clock time in tz (DST gaps/overlaps resolved to the earlier offset). */
  function instantFor(y, m, d, h, mi, s, tz) {
    var guess = NativeDate.UTC(y, m - 1, d, h, mi, s || 0);
    var o1 = offsetAt(guess, tz);
    var t = guess - o1;
    var o2 = offsetAt(t, tz);
    if (o2 !== o1) {
      var t2 = guess - o2;
      // If t2 maps back consistently use it; otherwise (gap) keep t.
      if (offsetAt(t2, tz) === o2) t = t2;
    }
    return t;
  }

  function pad(n) { return String(n).padStart(2, "0"); }

  /** Zone date: a Date whose calendar getters read the selected zone. */
  function zoneDate(ms) {
    var d = new NativeDate(ms);
    var tz = current;
    var cache = null;
    function p() { if (!cache) cache = partsAt(d.getTime(), tz); return cache; }
    var api = {
      getFullYear: function () { return p().y; },
      getMonth: function () { return p().m - 1; },
      getDate: function () { return p().d; },
      getHours: function () { return p().h; },
      getMinutes: function () { return p().mi; },
      getSeconds: function () { return p().s; },
      getMilliseconds: function () { return ((d.getTime() % 1000) + 1000) % 1000; },
      getDay: function () { var q = p(); return new NativeDate(NativeDate.UTC(q.y, q.m - 1, q.d)).getUTCDay(); },
      __rrcZone: true
    };
    Object.keys(api).forEach(function (k) {
      Object.defineProperty(d, k, { value: api[k], writable: true, configurable: true });
    });
    return d;
  }

  function isZoneDate(d) { return !!(d && d.__rrcZone); }

  /** Convert any Date (instant) into a zone date for the selected zone. */
  function toZone(d) {
    if (d == null) return zoneDate(NativeDate.now());
    if (isZoneDate(d)) return d;
    return zoneDate(d instanceof NativeDate ? d.getTime() : new NativeDate(d).getTime());
  }

  var WALL = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2}))?)?)?/;
  /** Parse a stored wall-clock string as a time in the selected zone. */
  function parseWall(s) {
    if (s instanceof NativeDate) return toZone(s);
    if (typeof s !== "string" || !s) return null;
    var m = s.match(WALL);
    if (!m) return null;
    return zoneDate(instantFor(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4] || 0), Number(m[5] || 0), Number(m[6] || 0), current));
  }

  function wallString(d) {
    if (!d) return "";
    var z = toZone(d);
    return z.getFullYear() + "-" + pad(z.getMonth() + 1) + "-" + pad(z.getDate()) + "T" + pad(z.getHours()) + ":" + pad(z.getMinutes());
  }

  /** Build a zone date from wall-clock components in the selected zone. */
  function fromParts(y, mIdx, d, h, mi) {
    // normalise overflow (e.g. day + 1 past month end) with UTC calendar math
    var n = new NativeDate(NativeDate.UTC(y, mIdx, d, h || 0, mi || 0));
    return zoneDate(instantFor(n.getUTCFullYear(), n.getUTCMonth() + 1, n.getUTCDate(), n.getUTCHours(), n.getUTCMinutes(), 0, current));
  }

  function now() { return zoneDate(NativeDate.now()); }

  function setZone(tz) {
    current = isValidZone(tz) ? tz : deviceZone();
    return current;
  }
  function getZone() { return current; }

  var abbrCache = {};
  /** Short label such as MST, EST, PDT, NST. */
  function abbr(d, tz) {
    tz = tz || current;
    var ms = d ? d.getTime() : NativeDate.now();
    var key = tz + "|" + Math.floor(ms / 3600000);
    if (abbrCache[key]) return abbrCache[key];
    var label;
    try {
      label = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(new NativeDate(ms))
        .filter(function (p) { return p.type === "timeZoneName"; }).map(function (p) { return p.value; })[0];
    } catch (e) { label = tz; }
    if (!label || /^GMT/.test(label)) {
      var off = offsetAt(ms, tz) / 60000;
      if (tz === "America/St_Johns") label = off === -150 ? "NDT" : "NST";
      else if (!label) label = "UTC" + (off >= 0 ? "+" : "−") + Math.abs(off / 60);
    }
    abbrCache[key] = label;
    return label;
  }

  var ZONES = [
    ["America/Vancouver", "Pacific – Vancouver"],
    ["America/Los_Angeles", "Pacific – Los Angeles"],
    ["America/Edmonton", "Mountain – Edmonton"],
    ["America/Denver", "Mountain – Denver"],
    ["America/Dawson_Creek", "Mountain, no DST – Dawson Creek"],
    ["America/Phoenix", "Mountain, no DST – Phoenix"],
    ["America/Regina", "Central, no DST – Regina"],
    ["America/Winnipeg", "Central – Winnipeg"],
    ["America/Chicago", "Central – Chicago"],
    ["America/Toronto", "Eastern – Toronto"],
    ["America/New_York", "Eastern – New York"],
    ["America/Halifax", "Atlantic – Halifax"],
    ["America/St_Johns", "Newfoundland – St. John's"],
    ["Europe/London", "UK – London"],
    ["Australia/Perth", "Australia – Perth"],
    ["Australia/Adelaide", "Australia – Adelaide"],
    ["Australia/Sydney", "Australia – Sydney"],
    ["Pacific/Auckland", "New Zealand – Auckland"],
    ["UTC", "UTC"]
  ];

  root.RRCTZ = {
    deviceZone: deviceZone, isValidZone: isValidZone, setZone: setZone, getZone: getZone,
    zoneDate: zoneDate, toZone: toZone, isZoneDate: isZoneDate, parseWall: parseWall,
    wallString: wallString, fromParts: fromParts, now: now, abbr: abbr, partsAt: partsAt,
    offsetAt: offsetAt, instantFor: instantFor, ZONES: ZONES
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
