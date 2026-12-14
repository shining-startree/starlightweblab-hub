/* Where a purchase click came from — without tracking anyone.
 *
 * Each Gumroad link on the site already carries utm_source / utm_medium /
 * utm_campaign, so Gumroad's own Analytics → Links report tells us which page
 * and which button produced a click (Gumroad only records a UTM visit when all
 * three are present).
 *
 * This script adds the one thing the page cannot know when it was built: how
 * this visitor found the site (Product Hunt, Disquiet, search, direct). It is
 * read once from the address bar or from the tab's sessionStorage and appended
 * to the link's utm_medium just before the click leaves for Gumroad.
 *
 * Nothing is sent anywhere from this page, no cookie is written, and no
 * request is made: the only thing that ever travels is the Gumroad URL the
 * visitor chose to click.
 */
(function () {
  "use strict";

  function channel() {
    var v = "";
    try {
      var p = new URLSearchParams(window.location.search);
      v = (p.get("utm_source") || p.get("ref") || "").toLowerCase().trim();
      if (!v && p.get("gclid")) v = "google";
    } catch (e) {}
    if (v.indexOf("producthunt") === 0 || v.indexOf("ph-") === 0) return "ph";
    if (v.indexOf("disquiet") === 0) return "disquiet";
    if (v.indexOf("google") === 0 || v.indexOf("gsc") === 0) return "google";
    if (v.indexOf("naver") === 0) return "naver";
    if (v.indexOf("reddit") === 0) return "reddit";
    if (v.indexOf("twitter") === 0 || v === "x" || v.indexOf("x-") === 0) return "x";
    if (v.indexOf("linkedin") === 0) return "linkedin";
    if (v) return v.replace(/[^a-z0-9-]+/g, "-").slice(0, 24);
    var saved = null;
    try { saved = window.sessionStorage.getItem("sw-ch"); } catch (e) {}
    return saved || "direct";
  }

  var ch = channel();
  try { window.sessionStorage.setItem("sw-ch", ch); } catch (e) {}

  function tag() {
    var links = document.querySelectorAll('a[href*="gumroad.com/l/"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var href = a.getAttribute("href") || "";
      if (href.indexOf("utm_medium=") === -1) continue;
      if (!a.getAttribute("data-base-medium")) {
        var m = href.match(/[?&]utm_medium=([^&]*)/);
        if (!m) continue;
        a.setAttribute("data-base-medium", decodeURIComponent(m[1]));
      }
      var base = a.getAttribute("data-base-medium");
      if (!base) continue;
      try {
        var u = new URL(href, window.location.href);
        u.searchParams.set("utm_medium", base + "-" + ch);
        u.searchParams.set("utm_term", ch);
        a.setAttribute("href", u.toString());
      } catch (e) {}
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", tag);
  } else {
    tag();
  }
})();
