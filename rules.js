/**
 * Canadian Crew Log — unofficial duty/rest calculation engine.
 *
 * Based only on the publicly posted Transport Canada
 * "Duty and Rest Period Rules for Railway Operating Employees" (25 Nov 2020)
 * and the "Application Document" (25 May 2023).
 *
 * This is an estimator for personal use. It is not legal advice, not an
 * official Transport Canada or railway tool, and not a payroll system.
 * Company procedures, fatigue management plans, and collective agreements
 * can add obligations this engine does not encode.
 *
 * Section numbers below refer to the public Duty & Rest Period Rules (DRPR).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CrewRules = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var HOUR = 60 * 60 * 1000;
  var MINUTE = 60 * 1000;
  var LIMITS = {
    maxDutyHours: 12,
    adminExtensionHours: 0.75, // s. 7.6 — up to 45 minutes
    emergencyExtraHours: 4, // s. 7.8
    deadheadRestExtThresholdHours: 4, // s. 7.7 — extension if exceeded by *more than* 4 hours
    restHomeHours: 12, // s. 8.1
    restAwayHours: 10, // s. 8.3
    restRemoteHomeHours: 10, // s. 8.2
    undisturbedHours: 8, // s. 8.4
    cumulative7Hours: 60, // s. 9.1
    cumulative14Hours: 112, // mentioned only in s. 9.3.2 (emergency)
    cumulative28Hours: 192, // s. 9.2
    lookback7Days: 6, // Application doc s. 9: previous 6 days + current duty
    lookback28Days: 27,
    freightResetMinHours: 32, // s. 3 / s. 10.1
    freightResetNightStartHour: 22,
    freightResetNightEndHour: 8,
    freightResetNightBlockHours: 8,
    freightResetWithinDays: 7,
    passengerResetDaysPerTwoWeeks: 4, // s. 10.2
    splitBreakMinMinutes: 15, // s. 11 / app. doc
    splitAccommodationBreakHours: 3,
    shortSplitCombinedHours: 12, // s. 11.2
    longSplitCombinedHours: 16, // s. 11.3
    commuteThresholdMinutes: 30, // definition of duty period
    fitnessSleep24Hours: 5, // s. 5.1
    fitnessSleep48Hours: 12,
    fitnessKssMax: 7,
    longNightDutyHours: 10, // s. 7.2
    longNightEndFrom: { h: 0, m: 1 },
    longNightEndTo: { h: 6, m: 0 }
  };

  var KSS = [
    { score: 1, label: "Extremely alert" },
    { score: 2, label: "Very alert" },
    { score: 3, label: "Alert" },
    { score: 4, label: "Rather alert" },
    { score: 5, label: "Neither alert nor sleepy" },
    { score: 6, label: "Some signs of sleepiness" },
    { score: 7, label: "Sleepy, but no effort to keep awake" },
    { score: 8, label: "Sleepy, some effort to keep awake" },
    { score: 9, label: "Very sleepy, great effort to keep awake, fighting sleep" }
  ];

  function TZ() { var g = typeof globalThis !== "undefined" ? globalThis : this; return g.RRCTZ || null; }

  function parseLocal(s) {
    var tz = TZ();
    if (tz) return tz.parseWall(s);
    if (s instanceof Date) return new Date(s.getTime());
    if (typeof s !== "string" || !s) return null;
    var m = s.match(
      /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2})(?::(\d{2})(?::(\d{2}))?)?)?/
    );
    if (!m) return null;
    return new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] || 0),
      Number(m[5] || 0),
      Number(m[6] || 0),
      0
    );
  }

  function toLocalInput(d) {
    if (!d) return "";
    var tz0 = TZ();
    if (tz0) return tz0.wallString(d);
    var x = d instanceof Date ? d : parseLocal(d);
    if (!x || isNaN(x.getTime())) return "";
    function z(n) {
      return String(n).padStart(2, "0");
    }
    return (
      x.getFullYear() +
      "-" +
      z(x.getMonth() + 1) +
      "-" +
      z(x.getDate()) +
      "T" +
      z(x.getHours()) +
      ":" +
      z(x.getMinutes())
    );
  }

  function clone(d) {
    var tz = TZ();
    if (tz) return tz.toZone(new Date(d.getTime()));
    return new Date(d.getTime());
  }

  function addMs(d, ms) {
    var tz = TZ();
    if (tz) return tz.toZone(new Date(d.getTime() + ms));
    return new Date(d.getTime() + ms);
  }

  function hoursBetween(a, b) {
    return (b.getTime() - a.getTime()) / HOUR;
  }

  function minutesBetween(a, b) {
    return (b.getTime() - a.getTime()) / MINUTE;
  }

  function atHour(date, hour, minute) {
    var tz = TZ();
    if (tz) return tz.fromParts(date.getFullYear(), date.getMonth(), date.getDate(), hour, minute || 0);
    return new Date(
      date.getFullYear(),
      date.getMonth(),
      date.getDate(),
      hour,
      minute || 0,
      0,
      0
    );
  }

  /** First occurrence of hour:00 that is strictly after `from`. If from is exactly that hour, returns the next day. */
  function firstAtOrAfterHour(from, hour) {
    var candidate = atHour(from, hour, 0);
    if (candidate.getTime() <= from.getTime()) {
      candidate = addMs(candidate, 24 * HOUR);
    }
    return candidate;
  }

  function formatDuration(hours) {
    if (hours == null || isNaN(hours)) return "—";
    var sign = hours < 0 ? "−" : "";
    var abs = Math.abs(hours);
    var h = Math.floor(abs + 1e-9);
    var m = Math.round((abs - h) * 60);
    if (m === 60) {
      h += 1;
      m = 0;
    }
    return sign + h + "h " + String(m).padStart(2, "0") + "m";
  }

  function formatClock(d, use12) {
    if (!d) return "—";
    var x = d instanceof Date ? d : parseLocal(d);
    if (!x || isNaN(x.getTime())) return "—";
    var days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    var h = x.getHours();
    var m = String(x.getMinutes()).padStart(2, "0");
    var time;
    if (use12) {
      var ap = h >= 12 ? "p.m." : "a.m.";
      var h12 = h % 12;
      if (h12 === 0) h12 = 12;
      time = h12 + ":" + m + " " + ap;
    } else {
      time = String(h).padStart(2, "0") + ":" + m;
    }
    return days[x.getDay()] + " " + x.getDate() + " " + months[x.getMonth()] + " " + time;
  }

  /**
   * Duty period start/end (s. 3 definition).
   * Start: report-for-duty time.
   * Optional AFHT commute minutes over 30 are added as extra counted duty
   *.
   * End: released from all activity, or rest-facility arrival does not end duty
   * (rest starts at arrival when away, but duty should already have an off-duty /
   * released time). Waiting for a room does not start rest (App. Q8.4).
   */
  function dutyInterval(trip) {
    var start = parseLocal(trip.onDuty);
    if (!start) return null;
    var end = parseLocal(trip.offDuty);
    if (!end) return { start: start, end: null, hours: null, open: true };
    if (end.getTime() < start.getTime()) {
      return { start: start, end: end, hours: null, open: false, error: "Off-duty is before on-duty." };
    }
    var extra = 0;
    var commute = Number(trip.afhtCommuteMinutes || 0);
    if (commute > LIMITS.commuteThresholdMinutes) {
      extra = (commute - LIMITS.commuteThresholdMinutes) / 60;
    }
    var hours = hoursBetween(start, end) + extra;
    return { start: start, end: end, hours: hours, extraCommuteHours: extra, open: false };
  }

  function restLocationHours(locationType) {
    if (locationType === "away") return LIMITS.restAwayHours;
    if (locationType === "home-remote") return LIMITS.restRemoteHomeHours;
    return LIMITS.restHomeHours;
  }

  /**
   * Rest period start (s. 3 + s. 8 + App. Q8.1, Q8.4):
   *  - Home / remote home: when released from all activity.
   *  - Away: when the employee arrives at the rest facility, or when a room
   *    is actually available if none was ready on arrival.
   */
  function restStart(trip) {
    var loc = trip.locationType || "home";
    if (loc === "away") {
      var room = parseLocal(trip.roomReady);
      if (room) return room;
      var arrival = parseLocal(trip.restFacilityArrival);
      if (arrival) return arrival;
      return parseLocal(trip.offDuty);
    }
    return parseLocal(trip.offDuty);
  }

  /**
   * s. 7.7 / 7.8 rest extension.
   *
   * Interpretation implemented (needs domain check):
   *  - 7.7 (deadhead / re-crew / wait for transportation at the end of a duty
   *    period): rest is extended only when duty exceeds 12 hours by MORE than
   *    4 hours.
   *  - 7.8 (emergency): rest is extended whenever duty exceeds 12 hours
   *    (emergency duty itself is capped at +4 hours).
   *  - 7.6 (admin / handover, up to 45 min): no rest extension in the rule text.
   *  - The subsequent minimum rest is extended by the overage, OR until 08:00,
   *    whichever extension is shorter. "Until 08:00" is treated as: if ordinary
   *    rest would end before 08:00, extend it to 08:00 (or by the overage if
   *    that is shorter). If ordinary rest already ends at or after 08:00, the
   *    08:00 option is the next 08:00 (usually the longer option), so the
   *    overage is used.
   *  The official example (App. doc 7.7) does not specify a release time, so
   *  this 08:00 logic needs a domain-expert check.
   */
  function restExtensionHours(dutyHours, release, minRestHours, endReason) {
    if (dutyHours == null || !release) return { hours: 0, applied: false, reason: null, detail: null };
    var overage = dutyHours - LIMITS.maxDutyHours;
    if (overage <= 0) return { hours: 0, applied: false, reason: null, detail: null };

    var apply = false;
    var why = null;
    if (endReason === "emergency") {
      apply = true;
      why = "7.8 emergency";
    } else if (endReason === "deadhead" || endReason === "recrew" || endReason === "deadhead-or-recrew") {
      if (overage > LIMITS.deadheadRestExtThresholdHours + 1e-9) {
        apply = true;
        why = "7.7 deadhead / re-crew / wait (more than 4 hours over 12)";
      }
    }

    if (!apply) {
      return {
        hours: 0,
        applied: false,
        reason: endReason || null,
        detail:
          overage > 0
            ? "Duty exceeded 12 hours, but a rest extension is not applied for this end reason under the reading used here."
            : null
      };
    }

    var normalEnd = addMs(release, minRestHours * HOUR);
    var until0800 = firstAtOrAfterHour(normalEnd.getTime() === release.getTime() ? addMs(release, 1) : normalEnd, 8);
    // If normalEnd is already exactly 08:00, firstAtOrAfterHour with <= rule
    // jumps to the next day. That's intentional: "until 08:00" is not an
    // extra extension when rest already runs to 08:00 or later that morning.
    if (normalEnd.getHours() === 8 && normalEnd.getMinutes() === 0 && normalEnd.getSeconds() === 0) {
      until0800 = addMs(normalEnd, 24 * HOUR);
    }
    var extA = overage;
    var extB = Math.max(0, hoursBetween(normalEnd, until0800));
    var chosen = Math.min(extA, extB);
    var which =
      extA <= extB + 1e-9
        ? "extended by the amount duty exceeded 12 hours (" + formatDuration(extA) + ")"
        : "extended until 08:00 (" + formatDuration(extB) + " added)";
    return {
      hours: chosen,
      applied: true,
      reason: why,
      detail: which,
      overageHours: overage,
      until0800: until0800,
      extByOverage: extA,
      extUntil0800: extB
    };
  }

  function restPlan(trip) {
    var loc = trip.locationType || "home";
    var start = restStart(trip);
    if (!start) return null;
    var minHours = restLocationHours(loc);
    var duty = dutyInterval(trip);
    var dutyHours = duty && duty.hours != null ? duty.hours : null;
    var ext = restExtensionHours(dutyHours, start, minHours, trip.endReason || "released");
    var totalMin = minHours + ext.hours;
    var extraBooked = Number(trip.bookedExtraRestHours || 0);
    if (extraBooked < 0) extraBooked = 0;
    var regulatoryEnd = addMs(start, totalMin * HOUR);
    var personalEnd = addMs(start, (totalMin + extraBooked) * HOUR);
    var undisturbed = undisturbedWindow(start, regulatoryEnd);
    return {
      start: start,
      locationType: loc,
      baseHours: minHours,
      extension: ext,
      regulatoryHours: totalMin,
      regulatoryEnd: regulatoryEnd,
      bookedExtraRestHours: extraBooked,
      personalEnd: personalEnd,
      earliestReport: regulatoryEnd,
      earliestReportIfBooked: personalEnd,
      undisturbed: undisturbed
    };
  }

  /** TC application doc example: the middle 8 hours of the 10/12 (plus any extension). Company FMP designates the official window. */
  function undisturbedWindow(start, end) {
    var duration = end.getTime() - start.getTime();
    var block = LIMITS.undisturbedHours * HOUR;
    if (duration <= block) {
      return { start: clone(start), end: clone(end), method: "entire rest (shorter than 8 hours — check entries)" };
    }
    var lead = (duration - block) / 2;
    return {
      start: addMs(start, lead),
      end: addMs(start, lead + block),
      method: "middle 8 hours of the estimated rest (Transport Canada application-document example). Your railway's fatigue management plan may designate a different 8-hour window."
    };
  }

  function isLongNightEnding(start, end) {
    if (!start || !end) return false;
    var hours = hoursBetween(start, end);
    if (hours <= LIMITS.longNightDutyHours + 1e-9) return false;
    var mins = end.getHours() * 60 + end.getMinutes();
    var from = LIMITS.longNightEndFrom.h * 60 + LIMITS.longNightEndFrom.m;
    var to = LIMITS.longNightEndTo.h * 60 + LIMITS.longNightEndTo.m;
    return mins >= from && mins <= to;
  }

  function dutyFlags(trip) {
    var duty = dutyInterval(trip);
    var flags = [];
    if (!duty) return flags;
    if (duty.error) {
      flags.push({ level: "block", code: "time-error", text: duty.error });
      return flags;
    }
    var hours = duty.hours;
    var endReason = trip.endReason || "released";
    if (hours == null) {
      // Open duty — compare against now if provided
      return flags;
    }
    if (hours > LIMITS.maxDutyHours + 1e-9) {
      if (endReason === "admin") {
        if (hours <= LIMITS.maxDutyHours + LIMITS.adminExtensionHours + 1e-9) {
          flags.push({
            level: "warn",
            code: "admin-ext",
            text: "Over 12 hours on duty. Up to 45 extra minutes is allowed only for paperwork and briefing the next crew, as per DRPR."
          });
        } else {
          flags.push({
            level: "block",
            code: "admin-over",
            text: "More than 45 minutes past 12 hours on duty — longer than the paperwork allowance, as per DRPR."
          });
        }
      } else if (endReason === "deadhead" || endReason === "recrew" || endReason === "deadhead-or-recrew") {
        flags.push({
          level: "warn",
          code: "deadhead-over",
          text: "Over 12 hours because of deadheading, a re-crew, or waiting for a ride, as per DRPR. No operating work after 12 hours. This time still counts toward your 7-day and 28-day hours."
        });
      } else if (endReason === "emergency") {
        if (hours <= LIMITS.maxDutyHours + LIMITS.emergencyExtraHours + 1e-9) {
          flags.push({
            level: "warn",
            code: "emergency",
            text: "Over 12 hours under the emergency rule (up to 4 extra hours), as per DRPR. Normal delays don't count as emergencies."
          });
        } else {
          flags.push({
            level: "block",
            code: "emergency-over",
            text: "More than 4 hours past 12 — longer than the emergency rule allows, as per DRPR."
          });
        }
      } else {
        flags.push({
          level: "block",
          code: "over-12",
          text: "Over the 12-hour max duty time, as per DRPR."
        });
      }
    }
    if (duty.start && duty.end && isLongNightEnding(duty.start, duty.end)) {
      flags.push({
        level: "info",
        code: "long-night",
        text: "Long night trip: over 10 hours, ending between midnight and 6 a.m. Check that you're rested enough to work, as per DRPR."
      });
    }
    return flags;
  }

  /**
   * Cumulative duty (ss. 9.1–9.2 and Application Document s. 9):
   * "All duty periods in the previous 6 or 27 days and the hours of the
   * current duty period will be used." Treated as a rolling window starting
   * at currentDutyStart − 6 (or 27) × 24 hours, through the current duty end.
   * Overlapping windows count only the overlapping duty time. Reset breaks
   * do not reset this total (application document).
   */
  function cumulativeDuty(trips, asOfStart, asOfEnd, lookbackDays) {
    var start = addMs(asOfStart, -lookbackDays * 24 * HOUR);
    var end = asOfEnd || asOfStart;
    var total = 0;
    var parts = [];
    (trips || []).forEach(function (trip) {
      var d = dutyInterval(trip);
      if (!d || !d.start) return;
      var tEnd = d.end || end;
      var overlapStart = d.start.getTime() > start.getTime() ? d.start : start;
      var overlapEnd = tEnd.getTime() < end.getTime() ? tEnd : end;
      if (overlapEnd > overlapStart) {
        var h = hoursBetween(overlapStart, overlapEnd);
        // AFHT commute add-on sits outside the interval; count it if the
        // trip's start is inside the window.
        if (d.extraCommuteHours && d.start.getTime() >= start.getTime() && d.start.getTime() <= end.getTime()) {
          h += d.extraCommuteHours;
        }
        if (h > 0) {
          total += h;
          parts.push({ trip: trip, hours: h });
        }
      }
    });
    return { hours: total, windowStart: start, windowEnd: end, parts: parts };
  }

  function cumulativeSummary(trips, currentTrip) {
    var duty = currentTrip ? dutyInterval(currentTrip) : null;
    var anchorStart = duty && duty.start ? duty.start : (TZ() ? TZ().now() : new Date());
    var anchorEnd = duty && duty.end ? duty.end : addMs(anchorStart, LIMITS.maxDutyHours * HOUR);
    var c7 = cumulativeDuty(trips, anchorStart, anchorEnd, LIMITS.lookback7Days);
    var c14 = cumulativeDuty(trips, anchorStart, anchorEnd, 13);
    var c28 = cumulativeDuty(trips, anchorStart, anchorEnd, LIMITS.lookback28Days);
    return {
      h7: c7,
      h14: c14,
      h28: c28,
      remain7: LIMITS.cumulative7Hours - c7.hours,
      remain14: LIMITS.cumulative14Hours - c14.hours,
      remain28: LIMITS.cumulative28Hours - c28.hours,
      over7: c7.hours > LIMITS.cumulative7Hours + 1e-9,
      over28: c28.hours > LIMITS.cumulative28Hours + 1e-9,
      note14:
        "112 hours in 14 days appears in s. 9.3.2 (emergency exception) and is shown for awareness. The assignment limits in ss. 9.1 and 9.2 are 60 hours in 7 days and 192 hours in 28 days."
    };
  }

  /**
   * Freight reset break (s. 3 definition + s. 10.1):
   * A continuous period free from duty, at least 32 hours, that includes two
   * periods of 8 hours undisturbed that begin and end within 22:00–08:00,
   * and that begins within any consecutive 7 days.
   *
   * An 8-hour block "begins and ends within 22:00–08:00" must start no
   * earlier than 22:00 and end no later than 08:00, so it must start in
   * the [22:00, 00:00] window of a given night (22:00–06:00 through 00:00–08:00).
   */
  function nightWindowSatisfied(resetStart, resetEnd, nightStart) {
    // nightStart is 22:00 of a given evening. Window ends 08:00 next morning.
    var windowStart = nightStart;
    var windowEnd = addMs(atHour(nightStart, 22, 0), 10 * HOUR); // 08:00 next day
    // Intersection of reset with the 22:00–08:00 window must contain an
    // 8-hour subinterval that starts >= 22:00 and ends <= 08:00.
    var a = Math.max(resetStart.getTime(), windowStart.getTime());
    var b = Math.min(resetEnd.getTime(), windowEnd.getTime());
    if (b - a < 8 * HOUR - 1e-6) return false;
    // Earliest valid block start is max(resetStart, 22:00); it must be <= 00:00
    // and block end must be <= 08:00 and <= resetEnd.
    var earliestStart = Math.max(resetStart.getTime(), windowStart.getTime());
    var latestStart = Math.min(atHour(addMs(nightStart, 2 * HOUR), 0, 0).getTime(), resetEnd.getTime() - 8 * HOUR);
    // 00:00 is two hours after 22:00.
    var midnight = addMs(windowStart, 2 * HOUR);
    latestStart = Math.min(midnight.getTime(), resetEnd.getTime() - 8 * HOUR, windowEnd.getTime() - 8 * HOUR);
    return earliestStart <= latestStart + 1e-6;
  }

  function nightsCovered(resetStart, resetEnd) {
    var nights = [];
    // Consider 22:00 of the evening before start, through 22:00 after end.
    var cursor = atHour(addMs(resetStart, -24 * HOUR), 22, 0);
    var last = atHour(resetEnd, 22, 0);
    // iterate
    var guard = 0;
    while (cursor.getTime() <= last.getTime() + HOUR && guard < 14) {
      if (nightWindowSatisfied(resetStart, resetEnd, cursor)) {
        nights.push(clone(cursor));
      }
      cursor = addMs(cursor, 24 * HOUR);
      guard++;
    }
    return nights;
  }

  function earliestFreightResetEnd(resetStart) {
    var start = resetStart instanceof Date ? resetStart : parseLocal(resetStart);
    var end = addMs(start, LIMITS.freightResetMinHours * HOUR);
    var guard = 0;
    while (nightsCovered(start, end).length < 2 && guard < 72 * 60) {
      // Jump to the end of the next unsatisfied night (08:00) when possible.
      end = addMs(end, MINUTE);
      guard++;
    }
    // Tighten: if we stepped minute by minute from 32h, that's fine but slow
    // for 46h cases. The loop above uses 1-minute steps with a 72h cap.
    return { start: start, end: end, hours: hoursBetween(start, end), nights: nightsCovered(start, end) };
  }

  /**
   * Faster reset-end search: start at 32 hours, then jump to each subsequent
   * 08:00 until two nights are satisfied.
   */
  function earliestFreightResetEndFast(resetStart) {
    var start = resetStart instanceof Date ? resetStart : parseLocal(resetStart);
    var minEnd = addMs(start, LIMITS.freightResetMinHours * HOUR);
    var end = clone(minEnd);
    var guard = 0;
    while (nightsCovered(start, end).length < 2 && guard < 10) {
      end = firstAtOrAfterHour(end, 8);
      guard++;
    }
    if (nightsCovered(start, minEnd).length >= 2) {
      end = minEnd;
    } else {
      var lo = minEnd.getTime();
      var hi = end.getTime();
      while (hi - lo > MINUTE) {
        var midT = Math.floor((lo + hi) / 2);
        if (nightsCovered(start, TZ() ? TZ().toZone(new Date(midT)) : new Date(midT)).length >= 2) hi = midT;
        else lo = midT;
      }
      end = TZ() ? TZ().toZone(new Date(hi)) : new Date(hi);
    }
    return { start: start, end: end, hours: hoursBetween(start, end), nights: nightsCovered(start, end) };
  }

  function lastResetBreak(trips, railwayType, asOf) {
    asOf = asOf ? (TZ() ? TZ().toZone(asOf) : asOf) : (TZ() ? TZ().now() : new Date());
    var offPeriods = offDutyGaps(trips, asOf);
    var found = null;
    if (railwayType === "passenger") {
      // Passenger: 4 scheduled days off per 2-week period — we only mark
      // calendar dates the user tagged, plus any continuous 24h+ gaps as
      // "possible days off" for awareness, not as a legal determination.
      return { type: "passenger", note: "Passenger reset is 4 scheduled days off per 2-week period (s. 10.2). Mark days off in your log; this tool does not decide what counts as a scheduled day off." };
    }
    offPeriods.forEach(function (gap) {
      var plan = earliestFreightResetEndFast(gap.start);
      if (gap.end.getTime() >= plan.end.getTime() - 1e-6) {
        found = {
          start: gap.start,
          end: plan.end,
          actualEnd: gap.end,
          hours: hoursBetween(gap.start, plan.end),
          nights: plan.nights
        };
      }
    });
    return { type: "freight", last: found };
  }

  function offDutyGaps(trips, asOf) {
    var intervals = (trips || [])
      .map(dutyInterval)
      .filter(function (d) {
        return d && d.start;
      })
      .map(function (d) {
        return { start: d.start, end: d.end || asOf };
      })
      .sort(function (a, b) {
        return a.start - b.start;
      });
    var gaps = [];
    var cursor = null;
    intervals.forEach(function (iv, i) {
      if (i === 0) {
        cursor = iv.end;
        return;
      }
      if (cursor && iv.start.getTime() > cursor.getTime()) {
        gaps.push({ start: clone(cursor), end: clone(iv.start) });
      }
      if (!cursor || iv.end.getTime() > cursor.getTime()) cursor = iv.end;
    });
    if (cursor && asOf.getTime() > cursor.getTime()) {
      gaps.push({ start: clone(cursor), end: clone(asOf) });
    }
    return gaps;
  }

  function resetStatus(trips, railwayType, asOf) {
    asOf = asOf ? (TZ() ? TZ().toZone(asOf) : asOf) : (TZ() ? TZ().now() : new Date());
    if (railwayType === "passenger") {
      return {
        type: "passenger",
        text: "Passenger companies must provide at least 4 scheduled days off per 2-week period (s. 10.2). Track those days here; the tool will not certify them."
      };
    }
    var info = lastResetBreak(trips, "freight", asOf);
    var last = info.last;
    var result = { type: "freight", last: last };
    if (!last) {
      // If we have any trips, the 7-day clock starts around the first duty
      var first = null;
      (trips || []).forEach(function (t) {
        var d = dutyInterval(t);
        if (d && d.start && (!first || d.start < first)) first = d.start;
      });
      result.dueBy = first ? addMs(first, 7 * 24 * HOUR) : null;
      result.started = false;
      if (result.dueBy && asOf > result.dueBy) {
        result.level = "block";
        result.text = "No qualifying freight reset break (32 hours with two 22:00–08:00 undisturbed 8-hour periods) appears in the log, and more than 7 days may have passed. Section 10.1 says a reset break must begin within any consecutive 7 days.";
      } else {
        result.level = "warn";
        result.text = "No qualifying freight reset break has been detected in the log yet. A reset must begin within any consecutive 7 days.";
      }
      return result;
    }
    var nextDue = addMs(last.start, 7 * 24 * HOUR);
    result.nextMustBeginBy = nextDue;
    if (asOf.getTime() > nextDue.getTime()) {
      result.level = "block";
      result.text = "More than 7 days since the last detected reset break began. Section 10.1 requires a reset break to begin within any consecutive 7 days.";
    } else {
      result.level = "ok";
      result.text = "A qualifying reset break appears to have begun on " + formatClock(last.start, false) + ". Another reset must begin by " + formatClock(nextDue, false) + ".";
    }
    // If currently off duty, show when a reset started now would end
    return result;
  }

  function fitnessCheck(input) {
    var sleep24 = Number(input.sleep24);
    var sleep48 = Number(input.sleep48);
    var kss = Number(input.kss);
    var issues = [];
    if (!(sleep24 >= 0) || isNaN(sleep24)) issues.push({ field: "sleep24", ok: false, text: "Enter hours of sleep in the last 24 hours." });
    else if (sleep24 < LIMITS.fitnessSleep24Hours) {
      issues.push({
        field: "sleep24",
        ok: false,
        text: "Section 5.1 requires at least 5 hours of sleep in the 24 hours before starting a duty period. You entered " + sleep24 + "."
      });
    } else {
      issues.push({ field: "sleep24", ok: true, text: "Meets the 5 hours in 24 hours figure in s. 5.1." });
    }
    if (!(sleep48 >= 0) || isNaN(sleep48)) issues.push({ field: "sleep48", ok: false, text: "Enter hours of sleep in the last 48 hours." });
    else if (sleep48 < LIMITS.fitnessSleep48Hours) {
      issues.push({
        field: "sleep48",
        ok: false,
        text: "Section 5.1 requires at least 12 hours of sleep in the 48 hours before starting a duty period. You entered " + sleep48 + "."
      });
    } else {
      issues.push({ field: "sleep48", ok: true, text: "Meets the 12 hours in 48 hours figure in s. 5.1." });
    }
    if (isNaN(kss) || kss < 1 || kss > 9) {
      issues.push({ field: "kss", ok: false, text: "Select a Karolinska Sleepiness Scale score from 1 to 9." });
    } else if (kss > LIMITS.fitnessKssMax) {
      issues.push({
        field: "kss",
        ok: false,
        text: "Section 5.1 requires a score of 7 or lower on the Karolinska Sleepiness Scale. A score of " + kss + " means you should not start a duty period, and you should report not fit for duty under your railway's fatigue management plan (ss. 5.2–5.3). Employees may report without fear of reprisal (s. 5.6)."
      });
    } else {
      issues.push({ field: "kss", ok: true, text: "Score " + kss + " is 7 or lower, which is the figure in s. 5.1. You still have to believe you are fit for duty under your railway's own self-assessment method." });
    }
    var ok = issues.every(function (i) { return i.ok; });
    return {
      ok: ok,
      issues: issues,
      summary: ok
        ? "Your entries meet the three numeric checks in s. 5.1. This is not a fit-for-duty clearance. Follow your railway's fatigue management plan, and do not start a duty period if you believe you are not fit."
        : "Your entries do not meet the s. 5.1 checks. Do not start a duty period. Report that you are not fit for duty under your railway's fatigue management plan."
    };
  }

  function payEstimate(input) {
    var items = [];
    var total = 0;
    var miles = Number(input.miles || 0);
    var ratePer100 = Number(input.ratePer100 || 0);
    if (miles > 0 && ratePer100 > 0) {
      var amt = (miles / 100) * ratePer100;
      items.push({ label: miles + " miles at " + money(ratePer100) + " per 100 miles", amount: amt });
      total += amt;
    }
    var hours = Number(input.hours || 0);
    var ratePer8 = Number(input.ratePer8 || 0);
    if (hours > 0 && ratePer8 > 0) {
      var amt8 = (hours / 8) * ratePer8;
      items.push({ label: formatDuration(hours) + " at " + money(ratePer8) + " per 8 hours", amount: amt8 });
      total += amt8;
    }
    var hourly = Number(input.hourlyRate || 0);
    var billedHours = Number(input.hourlyHours || hours || 0);
    if (billedHours > 0 && hourly > 0 && !(hours > 0 && ratePer8 > 0)) {
      var amth = billedHours * hourly;
      items.push({ label: formatDuration(billedHours) + " at " + money(hourly) + " / hour", amount: amth });
      total += amth;
    }
    (input.extras || []).forEach(function (ex) {
      var a = Number(ex.amount || 0);
      if (!isNaN(a) && a !== 0 && (ex.label || "").trim()) {
        items.push({ label: ex.label.trim(), amount: a });
        total += a;
      }
    });
    return { items: items, total: total };
  }

  function money(n) {
    if (n == null || isNaN(n)) return "—";
    var sign = n < 0 ? "−" : "";
    return sign + "$" + Math.abs(n).toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  function tripStatus(trip, now) {
    now = now ? (TZ() ? TZ().toZone(now) : now) : (TZ() ? TZ().now() : new Date());
    var duty = dutyInterval(trip);
    if (!duty) return { phase: "invalid" };
    if (!duty.end || now < duty.end) {
      var used = hoursBetween(duty.start, now < duty.start ? duty.start : now) + (duty.extraCommuteHours || 0);
      var remain12 = LIMITS.maxDutyHours - used;
      return {
        phase: now < duty.start ? "scheduled" : "on-duty",
        duty: duty,
        hoursUsed: used,
        remain12: remain12,
        timeout12: addMs(duty.start, LIMITS.maxDutyHours * HOUR - (duty.extraCommuteHours || 0) * HOUR),
        timeoutAdmin: addMs(duty.start, (LIMITS.maxDutyHours + LIMITS.adminExtensionHours) * HOUR - (duty.extraCommuteHours || 0) * HOUR),
        flags: dutyFlags(Object.assign({}, trip, { offDuty: toLocalInput(now) }))
      };
    }
    var rest = restPlan(trip);
    var phase = "off-duty";
    if (rest && now < rest.regulatoryEnd) phase = "on-rest";
    else if (rest && rest.bookedExtraRestHours && now < rest.personalEnd) phase = "on-booked-rest";
    else if (rest && now >= rest.regulatoryEnd) phase = "rest-complete";
    return { phase: phase, duty: duty, rest: rest, flags: dutyFlags(trip) };
  }

  function plannerPreview(opts) {
    var trip = {
      onDuty: opts.onDuty,
      offDuty: opts.offDuty,
      locationType: opts.locationType || "home",
      restFacilityArrival: opts.restFacilityArrival || opts.offDuty,
      roomReady: opts.roomReady || "",
      endReason: opts.endReason || "released",
      bookedExtraRestHours: opts.bookedExtraRestHours || 0,
      afhtCommuteMinutes: opts.afhtCommuteMinutes || 0
    };
    var duty = dutyInterval(trip);
    var rest = trip.offDuty ? restPlan(trip) : null;
    var flags = dutyFlags(trip);
    var reset = null;
    if (rest && (opts.railwayType || "freight") === "freight") {
      reset = earliestFreightResetEndFast(rest.start);
    }
    return { trip: trip, duty: duty, rest: rest, flags: flags, resetIfStartingNow: reset };
  }

  return {
    LIMITS: LIMITS,
    KSS: KSS,
    parseLocal: parseLocal,
    toLocalInput: toLocalInput,
    hoursBetween: hoursBetween,
    minutesBetween: minutesBetween,
    formatDuration: formatDuration,
    formatClock: formatClock,
    money: money,
    dutyInterval: dutyInterval,
    restStart: restStart,
    restPlan: restPlan,
    restExtensionHours: restExtensionHours,
    dutyFlags: dutyFlags,
    isLongNightEnding: isLongNightEnding,
    cumulativeDuty: cumulativeDuty,
    cumulativeSummary: cumulativeSummary,
    earliestFreightResetEnd: earliestFreightResetEndFast,
    nightsCovered: nightsCovered,
    resetStatus: resetStatus,
    lastResetBreak: lastResetBreak,
    offDutyGaps: offDutyGaps,
    fitnessCheck: fitnessCheck,
    payEstimate: payEstimate,
    tripStatus: tripStatus,
    plannerPreview: plannerPreview,
    restLocationHours: restLocationHours,
    firstAtOrAfterHour: firstAtOrAfterHour
  };
});
