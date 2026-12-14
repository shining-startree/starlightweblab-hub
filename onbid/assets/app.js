/* 온비드 공매 레이더 — 탐색기
   정적 JSON(전 항목)을 한 번 받아 브라우저에서 걸러 낸다. 서버 없음. */
(function () {
  "use strict";

  var state = {
    data: null, meta: null, items: [], view: "cards", shown: 0,
    PAGE: 24,
    f: { k: "", sd: "", u3: "", sort: "end", q: "", fast: false, soon: false, d50: false, f3: false, group: true }
  };

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  /* ── 숫자·날짜 ─────────────────────────────── */
  function won(v) {
    if (v === null || v === undefined || v === 0) return "—";
    var eok = Math.floor(v / 100000000), man = Math.floor((v % 100000000) / 10000);
    if (eok && man) return eok + "억 " + man.toLocaleString("ko-KR") + "만";
    if (eok) return eok + "억";
    if (man) return man.toLocaleString("ko-KR") + "만";
    return v.toLocaleString("ko-KR") + "원";
  }
  function sqm(v) {
    if (!v) return "";
    return Math.round(v).toLocaleString("ko-KR") + "㎡(" + Math.round(v / 3.3058).toLocaleString("ko-KR") + "평)";
  }
  function dt(s) { return s ? new Date(s + ":00+09:00") : null; }
  function now() { return new Date(); }
  function hoursLeft(it) {
    var e = dt(it.e);
    return e ? (e - now()) / 36e5 : null;
  }
  function dday(it) {
    var h = hoursLeft(it);
    if (h === null) return { t: "—", c: "later" };
    if (h <= 0) return { t: "마감", c: "later" };
    if (h <= 24) return { t: "D-0", c: "now" };
    var d = Math.ceil(h / 24);
    return { t: "D-" + d, c: d <= 3 ? "now" : d <= 7 ? "" : "later" };
  }
  function endLabel(it) {
    var e = dt(it.e);
    if (!e) return "—";
    var h = hoursLeft(it);
    var mm = ("0" + (e.getMonth() + 1)).slice(-2) + "/" + ("0" + e.getDate()).slice(-2) +
      " " + ("0" + e.getHours()).slice(-2) + ":" + ("0" + e.getMinutes()).slice(-2);
    if (h !== null && h > 0 && h <= 24) return "오늘 " + ("0" + e.getHours()).slice(-2) + ":" + ("0" + e.getMinutes()).slice(-2) + " 마감";
    return mm + " 마감";
  }
  function obUrl(it) {
    if (!it.i4) return "";
    var p = it.i4.split("|");
    return "https://www.onbid.co.kr/op/cltrpbancinf/cltrdtl/CltrDtlController/mvmnCltrDtl.do" +
      "?onbidCltrno=" + p[0] + "&onbidPbancNo=" + p[1] + "&pbctNo=" + p[2] + "&pbctCdtnNo=" + p[3];
  }
  function groupKey(it) {
    // 호수·층수만 다른 같은 건물의 물건을 한 장으로 묶기 위한 열쇠
    return (it.n || "").replace(/[0-9]/g, "").replace(/\s+/g, " ").trim();
  }
  function lcp(arr) {
    if (!arr.length) return "";
    var s = arr[0];
    for (var i = 1; i < arr.length; i++) {
      var n = 0;
      while (n < s.length && n < arr[i].length && s[n] === arr[i][n]) n++;
      s = s.slice(0, n);
      if (!s) break;
    }
    return s;
  }
  function oddDiscount(it) {
    // 유찰 횟수로 설명되지 않는 할인, 또는 최저입찰가가 감정가를 넘는 건 — 원문에서 매각 범위를 봐야 한다
    if ((it.f || 0) <= 3 && it.d !== null && it.d !== undefined && it.d >= 70) return true;
    return !!(it.a && it.b && it.b > it.a * 1.02);
  }
  function discClass(d) { return d === null || d === undefined ? "" : d >= 50 ? "high" : d >= 30 ? "mid" : ""; }

  /* ── 데이터 ───────────────────────────────── */
  function decode(payload, meta) {
    var ix = meta.dict, cols = payload.cols, rows = payload.rows, out = [];
    var ki = cols.indexOf("k"), u2i = cols.indexOf("u2"), u3i = cols.indexOf("u3"),
      sdi = cols.indexOf("sd"), sgi = cols.indexOf("sg"), pi = cols.indexOf("p");
    for (var n = 0; n < rows.length; n++) {
      var r = rows[n], o = {};
      for (var c = 0; c < cols.length; c++) o[cols[c]] = r[c];
      o.kk = ["부동산", "차량", "동산"][o.k] || "부동산";
      o.u2 = o.u2 === null ? null : ix.u2[o.u2];
      o.u3 = o.u3 === null ? null : ix.u3[o.u3];
      o.sd = o.sd === null ? null : ix.sd[o.sd];
      o.sg = o.sg === null ? null : ix.sg[o.sg];
      o.p = o.p === null ? null : ix.p[o.p];
      out.push(o);
    }
    return out;
  }

  function load() {
    var bar = $("#loadbar");
    Promise.all([
      fetch("data/meta.json", { cache: "no-cache" }).then(function (r) { return r.json(); }),
      fetch("data/items.json", { cache: "no-cache" }).then(function (r) { return r.json(); })
    ]).then(function (res) {
      state.meta = res[0];
      state.items = decode(res[1], res[0]);
      if (bar) bar.remove();
      buildSelects();
      readHash();
      render(true);
      wire();
    }).catch(function (e) {
      if (bar) bar.innerHTML = "데이터를 불러오지 못했습니다. 잠시 뒤 새로고침해 주세요.";
      console.error(e);
    });
  }

  function buildSelects() {
    var sd = $("#f-sd"), u3 = $("#f-u3");
    var bySd = {}, byU3 = {};
    state.items.forEach(function (it) {
      if (it.sd) bySd[it.sd] = (bySd[it.sd] || 0) + 1;
      if (it.u3) byU3[it.u3] = (byU3[it.u3] || 0) + 1;
    });
    // meta.json의 dict.sd는 "지역 이름 배열"이다(객체 아님). 배열을 인덱스로 풀면 전부 걸러져 지역 목록이 비어 버린다.
    var order = Array.isArray(state.meta.dict.sd) ? state.meta.dict.sd : Object.keys(state.meta.dict.sd);
    sd.innerHTML = '<option value="">전국</option>' + order.filter(function (s) { return bySd[s]; })
      .map(function (s) { return '<option value="' + s + '">' + s + " (" + bySd[s].toLocaleString("ko-KR") + ")</option>"; }).join("");
    state.byU3 = byU3;
    refreshUsage();
  }
  function refreshUsage() {
    var u3 = $("#f-u3"), cur = state.f.u3;
    var counts = {};
    state.items.forEach(function (it) {
      if (state.f.sd && it.sd !== state.f.sd) return;
      if (state.f.k && it.k !== state.f.k) return;
      if (it.u3) counts[it.u3] = (counts[it.u3] || 0) + 1;
    });
    var list = Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a]; });
    u3.innerHTML = '<option value="">용도 전체</option>' + list.map(function (u) {
      return '<option value="' + u + '">' + u + " (" + counts[u].toLocaleString("ko-KR") + ")</option>";
    }).join("");
    if (cur && counts[cur]) u3.value = cur; else state.f.u3 = "";
  }

  /* ── 필터 ─────────────────────────────────── */
  function filtered() {
    var f = state.f, out = [];
    var t0 = new Date(); t0.setHours(0, 0, 0, 0);
    var t1 = new Date(t0.getTime() + 864e5);
    var soon = new Date(now().getTime() + 3 * 864e5);
    var q = f.q.trim().toLowerCase();
    for (var i = 0; i < state.items.length; i++) {
      var it = state.items[i];
      var ee = dt(it.e);
      if (ee && ee < now()) continue; // 이미 마감된 물건은 보이지 않게
      if (f.k && it.k !== f.k) continue;
      if (f.sd && it.sd !== f.sd) continue;
      if (f.u3 && it.u3 !== f.u3) continue;
      if (f.d50 && !(it.d >= 50)) continue;
      if (f.f3 && !((it.f || 0) >= 3)) continue;
      if (f.fast || f.soon) {
        var e = dt(it.e);
        if (!e) continue;
        if (f.fast && (e <= now() || e > t1)) continue;
        if (f.soon && (e <= now() || e > soon)) continue;
      }
      if (q) {
        var hay = (it.n || "") + " " + (it.sd || "") + " " + (it.sg || "") + " " + (it.u3 || "") + " " + (it.p || "");
        if (hay.toLowerCase().indexOf(q) < 0) continue;
      }
      out.push(it);
    }
    var s = f.sort;
    out.sort(function (a, b) {
      if (s === "disc") return (b.d === null ? -1 : b.d) - (a.d === null ? -1 : a.d) || (a.e || "").localeCompare(b.e || "");
      if (s === "end") return (a.e || "").localeCompare(b.e || "");
      if (s === "low") return (a.b || 1e15) - (b.b || 1e15);
      if (s === "high") return (b.a || 0) - (a.a || 0);
      if (s === "fail") return (b.f || 0) - (a.f || 0) || (a.e || "").localeCompare(b.e || "");
      return 0;
    });
    state.total = out.length;
    if (f.group === false) return out;
    var seen = {}, grouped = [];
    for (var j = 0; j < out.length; j++) {
      var it2 = out[j], key = groupKey(it2);
      if (!seen[key]) { seen[key] = [it2]; grouped.push(it2); }
      else seen[key].push(it2);
    }
    grouped.forEach(function (g) {
      var members = seen[groupKey(g)];
      if (members.length > 1) {
        g.gn = members.length;
        g.gstem = lcp(members.map(function (m) { return m.n || ""; })).slice(0, 48).trim();
      }
    });
    state.shownGroups = grouped.length;
    return grouped;
  }

  /* ── 렌더 ─────────────────────────────────── */
  function render(reset) {
    var list = filtered();
    if (reset) state.shown = state.PAGE;
    else state.shown = Math.min(state.shown + state.PAGE, list.length);
    var page = list.slice(0, state.shown);
    var total = state.total || list.length;
    var label = "<b>" + total.toLocaleString("ko-KR") + "</b>건";
    if (state.f.group !== false && total !== list.length) {
      label += ' <span style="color:var(--color-text-muted)">· 같은 건물 묶어 ' + list.length.toLocaleString("ko-KR") + "건</span>";
    }
    $("#count").innerHTML = label;
    $("#view-cards").hidden = state.view !== "cards";
    $("#view-table").hidden = state.view !== "table";

    if (!list.length) {
      $("#view-cards").innerHTML = '<div class="empty"><b>이 조건에 맞는 물건이 없습니다</b>지역이나 용도를 넓히거나, 조건 칩을 꺼 보세요.</div>';
      $("#view-table").innerHTML = "";
      $("#more-wrap").hidden = true;
    } else {
      $("#view-cards").innerHTML = page.map(card).join("");
      $("#view-table").innerHTML = tableHTML(page);
      $("#more-wrap").hidden = list.length <= state.shown;
      $("#more").textContent = "더 보기 (" + (list.length - state.shown).toLocaleString("ko-KR") + "건 남음)";
    }
    syncHash();
    if (state.updateMail) state.updateMail();
  }

  function card(it) {
    var d = dday(it), dd = discClass(it.d);
    var pct = it.a && it.b ? Math.max(3, Math.min(100, Math.round(it.b / it.a * 100))) : 0;
    var kindBadge = it.k === "c" ? "car" : it.k === "m" ? "mv" : "kind";
    var meta = [];
    if (it.sd) meta.push(it.sd + (it.sg ? " " + it.sg : ""));
    if (it.u3) meta.push(it.u3);
    if (it.p) meta.push(it.p);
    var spec = [];
    if (it.k === "c") {
      if (it.mk || it.md) spec.push([it.mk, it.md].filter(Boolean).join(" "));
      if (it.yr) spec.push(it.yr + "년");
      if (it.km) spec.push(it.km.toLocaleString("ko-KR") + "km");
      if (it.fu) spec.push(it.fu);
      if (it.cc) spec.push(it.cc.toLocaleString("ko-KR") + "cc");
    } else {
      if (it.ba) spec.push("건물 " + sqm(it.ba));
      if (it.la) spec.push("토지 " + sqm(it.la));
    }
    return '<article class="card ' + (dd === "high" ? "hot" : "") + '">' +
      '<div class="top"><span class="badge ' + kindBadge + '">' + it.kk + "</span>" +
      (it.p ? '<span class="badge">' + esc(it.p) + "</span>" : "") +
      (it.gn ? '<button class="badge group" data-stem="' + esc(it.gstem || "") + '" title="같은 건물·단지의 물건을 묶었습니다. 눌러서 모두 보기">같은 건물 ' + it.gn + "건</button>" : "") +
      (oddDiscount(it) ? '<span class="badge warnb" title="유찰 횟수로 설명되지 않을 만큼 할인율이 큽니다. 감정가와 실제 매각 범위가 다를 수 있어 온비드 원문에서 확인하세요.">범위확인</span>' : "") +
      (it.f ? '<span class="badge">유찰 ' + it.f + "회</span>" : "") +
      (it.d === null || it.d === undefined ? "" : '<span class="disc ' + dd + '">−' + it.d + "%</span>") +
      "</div>" +
      '<h3 class="nm">' + esc(it.n) + "</h3>" +
      '<div class="meta">' + meta.map(function (m) { return "<span>" + esc(m) + "</span>"; }).join('<i>·</i>') + "</div>" +
      (spec.length ? '<div class="meta">' + spec.map(function (m) { return "<span>" + esc(m) + "</span>"; }).join('<i>·</i>') + "</div>" : "") +
      '<div class="prices">' +
      (it.a ? '<div class="price-row muted"><span class="lbl">감정가</span><span class="val"><s>' + won(it.a) + "</s></span></div>" : "") +
      '<div class="price-row"><span class="lbl">최저입찰</span><span class="val">' + won(it.b) + "</span></div>" +
      (pct ? '<div class="bar"><i style="width:' + pct + '%"></i></div>' : "") +
      "</div>" +
      '<div class="foot"><span class="dday ' + d.c + '">' + d.t + "</span><span>" + endLabel(it) + "</span>" +
      (it.i4 ? '<a href="' + obUrl(it) + '" target="_blank" rel="noopener">온비드 원문 ↗</a>' : "") +
      "</div></article>";
  }

  function tableHTML(page) {
    return '<div class="table-wrap"><table><thead><tr>' +
      "<th>물건</th><th>지역</th><th>용도</th><th class=\"num\">감정가</th><th class=\"num\">최저입찰가</th>" +
      '<th class="num">할인</th><th class="num">유찰</th><th>마감</th></tr></thead><tbody>' +
      page.map(function (it) {
        var d = dday(it);
        return "<tr><td><span class=\"cell-nm\" title=\"" + esc(it.n) + '">' + esc(it.n) + "</span>" +
          '<span class="cell-sub">' + esc(it.p || "") + (it.i4 ? ' · <a href="' + obUrl(it) + '" target="_blank" rel="noopener">원문</a>' : "") + "</span></td>" +
          "<td>" + esc(it.sd || "—") + '<span class="cell-sub">' + esc(it.sg || "") + "</span></td>" +
          "<td>" + esc(it.u3 || "—") + "</td>" +
          '<td class="num">' + won(it.a) + "</td>" +
          '<td class="num">' + won(it.b) + "</td>" +
          '<td class="num"><span class="disc ' + discClass(it.d) + '" style="margin:0;padding:1px 7px">' + (it.d === null || it.d === undefined ? "—" : "−" + it.d + "%") + "</span></td>" +
          '<td class="num">' + (it.f || 0) + "회</td>" +
          "<td><span class=\"dday " + d.c + "\">" + d.t + '</span> <span class="cell-sub" style="display:inline">' + endLabel(it) + "</span></td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  function esc(s) {
    return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ── URL ──────────────────────────────────── */
  function syncHash() {
    var f = state.f, p = [];
    if (f.k) p.push("k=" + f.k);
    if (f.sd) p.push("sd=" + encodeURIComponent(f.sd));
    if (f.u3) p.push("u3=" + encodeURIComponent(f.u3));
    if (f.sort !== "end") p.push("sort=" + f.sort);
    if (f.q) p.push("q=" + encodeURIComponent(f.q));
    ["fast", "soon", "d50", "f3"].forEach(function (k) { if (f[k]) p.push(k + "=1"); });
    if (!f.group) p.push("group=0");
    var h = p.length ? "#" + p.join("&") : "";
    history.replaceState(null, "", location.pathname + location.search + h);
  }
  function readHash() {
    var h = location.hash.replace(/^#/, "");
    if (!h) return;
    h.split("&").forEach(function (kv) {
      var i = kv.indexOf("="); if (i < 0) return;
      var k = kv.slice(0, i), v = decodeURIComponent(kv.slice(i + 1));
      if (k in state.f) state.f[k] = (v === "1" || v === "0") ? v === "1" : v;
    });
    if (state.f.sd) $("#f-sd").value = state.f.sd;
    if (state.f.u3) refreshUsage(), $("#f-u3").value = state.f.u3;
    $("#f-sort").value = state.f.sort;
    if (state.f.q) $("#f-q").value = state.f.q;
    ["fast", "soon", "d50", "f3", "group"].forEach(function (k) {
      var b = $('[data-flag="' + k + '"]'); if (b) b.setAttribute("aria-pressed", state.f[k] ? "true" : "false");
    });
  }

  /* ── 이벤트 ───────────────────────────────── */
  function wire() {
    $$('[data-kind]').forEach(function (b) {
      b.addEventListener("click", function () {
        state.f.k = b.getAttribute("data-kind");
        $$('[data-kind]').forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        refreshUsage(); render(true);
      });
    });
    $("#f-sd").addEventListener("change", function () { state.f.sd = this.value; refreshUsage(); render(true); });
    $("#f-u3").addEventListener("change", function () { state.f.u3 = this.value; render(true); });
    $("#f-sort").addEventListener("change", function () { state.f.sort = this.value; render(true); });
    var t = null;
    $("#f-q").addEventListener("input", function () {
      var v = this.value; clearTimeout(t);
      t = setTimeout(function () { state.f.q = v; render(true); }, 220);
    });
    $$("[data-flag]").forEach(function (b) {
      b.addEventListener("click", function () {
        var k = b.getAttribute("data-flag");
        if (k === "group") return;
        var on = b.getAttribute("aria-pressed") !== "true";
        b.setAttribute("aria-pressed", on ? "true" : "false");
        state.f[k] = on;
        if (k === "fast" && on && state.f.soon) { state.f.soon = false; $('[data-flag="soon"]').setAttribute("aria-pressed", "false"); }
        if (k === "soon" && on && state.f.fast) { state.f.fast = false; $('[data-flag="fast"]').setAttribute("aria-pressed", "false"); }
        render(true);
      });
    });
    $$("[data-flag]").forEach(function (b) {
      if (b.getAttribute("data-flag") !== "group") return;
      b.addEventListener("click", function () {
        var on = b.getAttribute("aria-pressed") !== "true";
        b.setAttribute("aria-pressed", on ? "true" : "false");
        state.f.group = on;
        render(true);
      });
    });
    $$("[data-view]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.view = b.getAttribute("data-view");
        $$("[data-view]").forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
        render(true);
      });
    });
    $("#more").addEventListener("click", function () { render(false); });
    $("#view-cards").addEventListener("click", function (e) {
      var b = e.target.closest("[data-stem]");
      if (!b) return;
      var stem = b.getAttribute("data-stem");
      state.f.q = stem; state.f.group = false;
      $("#f-q").value = stem;
      var g = document.querySelector('[data-flag="group"]');
      if (g) g.setAttribute("aria-pressed", "false");
      render(true);
      document.querySelector("#f-q").scrollIntoView({ block: "center", behavior: "smooth" });
    });
    $("#reset").addEventListener("click", function () {
      state.f = { k: "", sd: "", u3: "", sort: "end", q: "", fast: false, soon: false, d50: false, f3: false, group: true };
      $$('[data-kind]').forEach(function (x) { x.setAttribute("aria-pressed", x.getAttribute("data-kind") === "" ? "true" : "false"); });
      $$("[data-flag]").forEach(function (x) { x.setAttribute("aria-pressed", "false"); });
      $("#f-sd").value = ""; $("#f-q").value = ""; $("#f-sort").value = "end";
      refreshUsage(); render(true);
    });
    $("#copy").addEventListener("click", function () {
      var b = this, url = location.href;
      (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () {
        b.textContent = "복사됨"; setTimeout(function () { b.textContent = "이 조건 링크 복사"; }, 1600);
      }).catch(function () { prompt("이 주소를 복사해 두세요", url); });
    });
    // 알림 신청 링크는 필터가 바뀔 때마다 다시 계산해 둔다(클릭 시점에 스크립트가 필요 없도록).
    updateMail();
    function updateMail() {
      var a = $("#mail"); if (!a) return;
      var f = state.f, q = ["usp=pp_url"];
      if (f.sd) q.push("entry.2002402188=" + encodeURIComponent(f.sd));
      if (f.u3) q.push("entry.681448733=" + encodeURIComponent(f.u3));
      var cond = ["물건 종류: " + (["", "부동산", "차량", "동산"][["", "r", "c", "m"].indexOf(f.k)] || "전체")];
      if (f.d50) cond.push("감정가 대비 50% 이상 할인만");
      if (f.f3) cond.push("유찰 3회 이상만");
      if (f.fast) cond.push("오늘 마감만");
      if (f.soon) cond.push("3일 내 마감만");
      if (f.q) cond.push("검색어: " + f.q);
      q.push("entry.828881980=" + encodeURIComponent(cond.join(" / ")));
      a.href = "https://docs.google.com/forms/d/e/1FAIpQLScKcOWrZkB7Dzitdy9XWLpDA4fPAKVM-H8_w-CY420HiBk9gA/viewform?" + q.join("&");
    }
    state.updateMail = updateMail;
    window.addEventListener("hashchange", function () {
      state.f = { k: "", sd: "", u3: "", sort: "end", q: "", fast: false, soon: false, d50: false, f3: false, group: true };
      readHash(); render(true);
    });
  }

  document.addEventListener("DOMContentLoaded", load);
})();
