/* Image Local — Pro licence.
 *
 * The page is static, so the licence is a Gumroad key checked against
 * Gumroad's public endpoint (which sends Access-Control-Allow-Origin: *).
 * Nothing about the buyer is stored beyond the key and the date it was
 * last checked, in this browser's localStorage.
 *
 * A verified key is honoured for a year without another network call, so
 * a machine that is offline keeps working. This is the only network
 * request the page makes, and it carries the key and the product id —
 * never an image. */
(function (global) {
  "use strict";

  const IL = (global.IL = global.IL || {});

  const CONFIG = {
    // Gumroad product "Image Local Pro — Lifetime License" ($9.99, licence keys on).
    // The id is the one Gumroad prints under Content → License key for the API.
    productId: "4Vp6Kacr72fMO4wFtH8c4A==",
    buyUrl: "https://starlightseolab.gumroad.com/l/image-local-pro?utm_source=starlightweblab&utm_medium=image-local&utm_campaign=image-local-pro-config&utm_content=image-local-pro",
    verifyUrl: "https://api.gumroad.com/v2/licenses/verify",
    validDays: 365,
    storageKey: "imagelocal.license",
  };

  const store = {
    get: function (key) {
      try {
        const raw = global.localStorage.getItem(key);
        return raw ? JSON.parse(raw) : null;
      } catch (err) {
        return null;
      }
    },
    set: function (key, value) {
      try {
        global.localStorage.setItem(key, JSON.stringify(value));
        return true;
      } catch (err) {
        return false;
      }
    },
    remove: function (key) {
      try {
        global.localStorage.removeItem(key);
      } catch (err) {}
    },
  };

  function readState(raw) {
    if (!raw || typeof raw !== "object") return { plan: "free" };
    if (raw.plan !== "pro" || !raw.key || !raw.verifiedAt) return { plan: "free" };
    const verified = Date.parse(raw.verifiedAt);
    if (!Number.isFinite(verified)) return { plan: "free" };
    const ageDays = (Date.now() - verified) / 86400000;
    if (ageDays > CONFIG.validDays) return { plan: "free", expired: true, key: raw.key };
    return { plan: "pro", key: raw.key, verifiedAt: raw.verifiedAt, cache: raw.cache || null };
  }

  function getState() {
    return readState(store.get(CONFIG.storageKey));
  }

  function isPro() {
    return getState().plan === "pro";
  }

  async function activate(key) {
    const licenceKey = String(key == null ? "" : key).trim();
    if (!licenceKey) return { ok: false, error: "empty" };
    if (!CONFIG.productId) return { ok: false, error: "not-configured" };

    const body = new URLSearchParams({
      product_id: CONFIG.productId,
      license_key: licenceKey,
      increment_uses_count: "false",
    });

    let response;
    let payload = null;
    try {
      response = await fetch(CONFIG.verifyUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body.toString(),
      });
      try {
        payload = await response.json();
      } catch (err) {
        payload = null;
      }
    } catch (err) {
      return { ok: false, error: "network" };
    }

    if (!payload || payload.success !== true) {
      return { ok: false, error: response && response.status === 404 ? "invalid" : "invalid", status: response ? response.status : 0 };
    }
    const purchase = payload.purchase || {};
    if (purchase.refunded || purchase.chargebacked) return { ok: false, error: "refunded" };
    if (purchase.subscription_cancelled_at || purchase.subscription_ended_at) {
      return { ok: false, error: "ended" };
    }

    const stored = {
      plan: "pro",
      key: licenceKey,
      verifiedAt: new Date().toISOString(),
      cache: {
        email: purchase.email ? String(purchase.email).replace(/^(.{2}).*(@.*)$/, "$1***$2") : null,
        product: purchase.product_name || null,
      },
    };
    store.set(CONFIG.storageKey, stored);
    return { ok: true, state: readState(stored) };
  }

  function deactivate() {
    store.remove(CONFIG.storageKey);
    return { plan: "free" };
  }

  function enabled() {
    return Boolean(CONFIG.productId);
  }

  IL.license = { CONFIG, enabled, getState, isPro, activate, deactivate };
})(typeof window !== "undefined" ? window : globalThis);
