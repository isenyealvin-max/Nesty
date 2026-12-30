/* Nesty prices in your own currency (approximate), with card payment first for people outside Kenya.
   Plans are charged in Kenyan shillings (KSh). Other currencies are shown as a guide next to the KSh price. */
(function () {
  "use strict";
  if (window.nestyCurrencyLoaded) return;
  window.nestyCurrencyLoaded = true;

  function $(i) { return document.getElementById(i); }

  /* approximate value of 1 KSh in each currency; replaced by live rates when they can be fetched */
  var RATE = { KES: 1, USD: 0.0077, EUR: 0.0071, GBP: 0.0061, NGN: 11.6, GHS: 0.095, ZAR: 0.14, UGX: 28.5, TZS: 20.5, RWF: 10.8, ETB: 1.0, EGP: 0.38, MAD: 0.0775, INR: 0.65, AED: 0.0283, CNY: 0.0556, JPY: 1.16, CAD: 0.0105, AUD: 0.0116, BRL: 0.0425, MXN: 0.145 };

  var TZ = {
    "Africa/Nairobi": "KES", "Africa/Lagos": "NGN", "Africa/Accra": "GHS", "Africa/Johannesburg": "ZAR", "Africa/Kampala": "UGX",
    "Africa/Dar_es_Salaam": "TZS", "Africa/Kigali": "RWF", "Africa/Addis_Ababa": "ETB", "Africa/Cairo": "EGP", "Africa/Casablanca": "MAD",
    "Asia/Kolkata": "INR", "Asia/Calcutta": "INR", "Asia/Dubai": "AED", "Asia/Shanghai": "CNY", "Asia/Tokyo": "JPY",
    "Europe/London": "GBP", "America/Toronto": "CAD", "America/Vancouver": "CAD", "America/Sao_Paulo": "BRL", "America/Mexico_City": "MXN",
    "Australia/Sydney": "AUD", "Australia/Melbourne": "AUD", "Australia/Perth": "AUD", "Australia/Brisbane": "AUD"
  };
  var REG = {
    KE: "KES", NG: "NGN", GH: "GHS", ZA: "ZAR", UG: "UGX", TZ: "TZS", RW: "RWF", ET: "ETB", EG: "EGP", MA: "MAD", IN: "INR", AE: "AED",
    CN: "CNY", JP: "JPY", GB: "GBP", CA: "CAD", AU: "AUD", BR: "BRL", MX: "MXN", US: "USD",
    DE: "EUR", FR: "EUR", ES: "EUR", IT: "EUR", NL: "EUR", PT: "EUR", IE: "EUR", BE: "EUR", AT: "EUR", FI: "EUR", GR: "EUR"
  };

  function detect() {
    var tz = "";
    try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) {}
    if (TZ[tz]) return TZ[tz];
    if (tz.indexOf("Europe/") === 0) return "EUR";
    if (tz.indexOf("America/") === 0) return "USD";
    var arr = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language || ""];
    for (var i = 0; i < arr.length; i++) {
      var m = /[-_]([A-Za-z]{2})$/.exec(String(arr[i] || ""));
      if (m && REG[m[1].toUpperCase()]) return REG[m[1].toUpperCase()];
    }
    return tz ? "USD" : "KES";
  }
  function cur() {
    var c = "";
    try { c = localStorage.getItem("nestyCur") || ""; } catch (e) {}
    if (!RATE[c]) c = detect();
    return RATE[c] ? c : "USD";
  }
  function fmt(amount, code) {
    var max = (code === "JPY" || code === "UGX" || code === "TZS" || code === "RWF" || code === "NGN") ? 0 : 2;
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency: code, maximumFractionDigits: max, minimumFractionDigits: (amount < 100 && max) ? 2 : 0 }).format(amount); }
    catch (e) { return code + " " + amount.toFixed(max); }
  }
  function cname(code) {
    try { return new Intl.DisplayNames(undefined, { type: "currency" }).of(code) || code; } catch (e) { return code; }
  }

  /* every price in the app: "KSh 30 (about $0.23)" */
  var _money = window.money;
  if (typeof _money === "function") {
    window.money = money = function (n) {
      var base = _money(n), c = cur();
      if (c === "KES" || !n) return base;
      return base + " (\u2248 " + fmt(n * RATE[c], c) + ")";
    };
  }

  /* live exchange rates, fetched at most once a day and only when the Plans screen opens */
  var asked = false;
  function loadRates() {
    if (asked) return;
    asked = true;
    var raw = null;
    try { raw = JSON.parse(localStorage.getItem("nestyFx") || "null"); } catch (e) {}
    var use = function (r) { Object.keys(r).forEach(function (k) { if (RATE[k] && r[k] > 0) RATE[k] = r[k]; }); };
    if (raw && raw.r && Date.now() - raw.t < 864e5) { use(raw.r); return; }
    try {
      fetch("https://open.er-api.com/v6/latest/KES").then(function (r) { return r.json(); }).then(function (d) {
        if (!d || !d.rates) return;
        var r = {};
        Object.keys(RATE).forEach(function (k) { if (d.rates[k]) r[k] = d.rates[k]; });
        try { localStorage.setItem("nestyFx", JSON.stringify({ t: Date.now(), r: r })); } catch (e) {}
        use(r);
        if (typeof plansOpen !== "undefined" && plansOpen && typeof renderPlans === "function") renderPlans();
      }).catch(function () {});
    } catch (e) {}
  }

  /* the currency button on the Plans screen */
  function decoratePlans() {
    var body = $("plansBody");
    if (!body) return;
    var c = cur();
    if (!$("curRow")) {
      var opts = Object.keys(RATE).sort(function (a, b) { return a === "KES" ? -1 : b === "KES" ? 1 : a === "USD" ? -1 : b === "USD" ? 1 : a < b ? -1 : 1; })
        .map(function (k) { return '<option value="' + k + '"' + (k === c ? " selected" : "") + ">" + k + " \u2013 " + esc(cname(k)) + "</option>"; }).join("");
      var html = '<div id="curRow" style="border:1.5px solid var(--border);border-radius:14px;padding:10px 12px;margin:10px 0;background:var(--card)">' +
        '<label style="font-weight:700;font-size:14px">\uD83D\uDCB1 Show prices in</label> ' +
        '<select id="curSel" style="margin-inline-start:6px;padding:6px 8px;border-radius:10px;border:1.5px solid var(--border);font-size:14px;max-width:62%">' + opts + "</select>" +
        '<div class="st" style="font-size:12px;margin-top:6px;opacity:.85">Amounts in other currencies are a guide only. Plans are charged in Kenyan shillings (KSh). Card payments are converted by your bank.</div></div>';
      var top = body.querySelector(".pzTop");
      if (top) top.insertAdjacentHTML("afterend", html); else body.insertAdjacentHTML("afterbegin", html);
      $("curSel").onchange = function () {
        try { localStorage.setItem("nestyCur", this.value); } catch (e) {}
        renderPlans();
      };
    }
    if (c !== "KES" && typeof me !== "undefined" && me && me.paystack) {
      var tp = body.querySelector(".pzTop");
      if (tp && !tp.getAttribute("data-intl")) {
        tp.setAttribute("data-intl", "1");
        tp.innerHTML = "<b>\uD83D\uDCB3 How to get a plan</b><br>Pick a plan, tap Monthly or Yearly, then tap <b>Pay online</b> and pay with your <b>card (Visa or Mastercard)</b> or mobile money on the secure payment page. Your plan starts by itself in a few seconds. <b>Plans add together</b>, so you can have Diamond and Go at the same time.";
      }
    }
  }

  /* outside Kenya: card payment first, no M-Pesa steps */
  function fixPay() {
    if (cur() === "KES" || !(typeof me !== "undefined" && me && me.paystack)) return;
    Array.prototype.forEach.call(document.querySelectorAll(".pz .pay.on"), function (box) {
      if (box.querySelector(".intlNote")) return;
      var ps = box.querySelector(".psb"), tt = box.querySelector("b");
      if (!ps || !tt) return;
      var title = tt.cloneNode(true);
      ps.parentNode.removeChild(ps);
      box.innerHTML = "";
      box.appendChild(title);
      var note = document.createElement("div");
      note.className = "st intlNote";
      note.innerHTML = "Pay with a <b>card (Visa or Mastercard)</b> on the secure Paystack page. You are charged in Kenyan shillings and your bank converts the amount.";
      box.appendChild(note);
      box.appendChild(ps);
      var hb = ps.querySelector("b");
      if (hb) hb.textContent = "\uD83D\uDCB3 Pay online with a card or mobile money";
    });
  }

  if (typeof renderPlans === "function") {
    var _rp = renderPlans;
    window.renderPlans = renderPlans = function () {
      loadRates();
      var r = _rp.apply(this, arguments);
      try { decoratePlans(); fixPay(); } catch (e) {}
      return r;
    };
  }
  document.addEventListener("click", function (e) {
    if (e.target && e.target.closest && e.target.closest("#plansBody")) { setTimeout(fixPay, 30); setTimeout(fixPay, 300); }
  });
})();
