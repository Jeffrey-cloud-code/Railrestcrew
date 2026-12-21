/**
 * RailRestCrew install / Add to Home Screen helper.
 * Decides what to show. The page applies it and remembers a dismissal in
 * localStorage under DISMISS_KEY (separate from the Time Book).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.RRCInstall = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var DISMISS_KEY = "railrestcrew.installDismissed";

  /**
   * "ios" (Safari), "ios-other" (Chrome/Firefox on iPhone — still needs Safari),
   * "android", or "desktop".
   * iPadOS reports itself as a Mac, so a Mac UA with more than one touch point
   * counts as iOS.
   */
  function detectPlatform(ua, opts) {
    opts = opts || {};
    ua = String(ua || "");
    var touch = Number(opts.touchPoints || opts.maxTouchPoints || 0);
    var iOS = /iPad|iPhone|iPod/i.test(ua) || (touch > 1 && /Macintosh/i.test(ua));
    var android = /Android/i.test(ua);
    var safari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo|Chrome|Chromium|Android|OPR|Edg\/|SamsungBrowser/i.test(ua);
    if (iOS && !android) return safari ? "ios" : "ios-other";
    if (android) return "android";
    return "desktop";
  }

  function isInstalled(env) {
    env = env || {};
    if (env.standalone === true || env.navigatorStandalone === true) return true;
    var mode = String(env.displayMode || "");
    return mode === "standalone" || mode === "fullscreen" || mode === "minimal-ui";
  }

  /**
   * env: { ua, touchPoints, displayMode, navigatorStandalone, standalone, dismissed, hasPrompt, platform }
   * showBanner is false when the app is already installed or the user dismissed the tip.
   * showMenu stays true after a dismissal so Install remains in the header and settings.
   */
  function installState(env) {
    env = env || {};
    var platform = env.platform || detectPlatform(env.ua, env);
    var installed = isInstalled(env);
    if (installed) {
      return {
        platform: platform, installed: true, showBanner: false, showMenu: false,
        mode: "installed", canNative: false, dismissed: !!env.dismissed
      };
    }
    var canNative = !!env.hasPrompt;
    var mode = canNative ? "native" : platform === "android" ? "android-manual" : platform === "ios" || platform === "ios-other" ? platform : "desktop";
    return {
      platform: platform,
      installed: false,
      showBanner: !env.dismissed,
      showMenu: true,
      mode: mode,
      canNative: canNative,
      dismissed: !!env.dismissed
    };
  }

  function instructions(mode) {
    if (mode === "ios") {
      return {
        title: "Add to Home Screen",
        lead: "On iPhone or iPad, use Safari. If you are in another browser, open this page in Safari first.",
        steps: [
          "Tap the Share icon at the bottom of Safari.",
          "Tap Add to Home Screen."
        ]
      };
    }
    if (mode === "ios-other") {
      return {
        title: "Add to Home Screen",
        lead: "Open this page in Safari first. Then:",
        steps: [
          "Tap the Share icon at the bottom of Safari.",
          "Tap Add to Home Screen."
        ]
      };
    }
    if (mode === "native") {
      return {
        title: "Install on your phone",
        lead: "Add RailRestCrew so it opens like an app and works offline.",
        steps: ["Tap Install App."]
      };
    }
    if (mode === "android-manual") {
      return {
        title: "Install on your phone",
        lead: "In Chrome on Android:",
        steps: [
          "Tap the Chrome menu (three dots) at the top right.",
          "Tap Install app or Add to Home screen."
        ]
      };
    }
    return {
      title: "Install or bookmark",
      lead: "On a computer:",
      steps: [
        "In Chrome or Edge, use the install icon in the address bar, or the browser menu, then Install RailRestCrew.",
        "Or bookmark this page and open it whenever you need your Time Book."
      ]
    };
  }

  return {
    DISMISS_KEY: DISMISS_KEY,
    detectPlatform: detectPlatform,
    isInstalled: isInstalled,
    installState: installState,
    instructions: instructions
  };
});
