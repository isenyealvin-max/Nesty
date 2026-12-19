/* Nesty festive season (Christmas): decorations, 15% offer prices and the offer advert.
   TO END THE FESTIVE SEASON:
   1) in worker.js set  const FESTIVE_OFF = 0;   (this puts the real prices back)
   2) in this file set  var FESTIVE_UI = false;  (or delete the <script src="/festive.js"> line in index.html)
   Everything festive lives in this file, so nothing else needs to be cleaned up. */
(function () {
  "use strict";
  if (window.nestyFestiveLoaded) return;
  window.nestyFestiveLoaded = true;

  var FESTIVE_UI = true;     /* decorations on the first screens, before the server has answered */
  var UI_PCT = 15;           /* percent shown before the server answers */

  function $(i) { return document.getElementById(i); }
  function pct() { return (typeof me !== "undefined" && me && typeof me.festive === "number") ? me.festive : 0; }
  function isOn() { return (typeof me !== "undefined" && me && me.plan) ? pct() > 0 : FESTIVE_UI; }
  function shown() { return pct() || UI_PCT; }
  function fp(n, off) { return Math.round(n * (100 - off) / 100); }   /* same sum as the server */

  /* ---------- look ---------- */
  var HAT = "url(\"data:image/svg+xml;utf8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 56"><path d="M6 44C10 20 26 6 46 8C50 18 52 30 58 44Z" fill="#d32f2f"/><path d="M6 44C10 20 26 6 46 8" fill="none" stroke="#b71c1c" stroke-width="2"/><rect x="2" y="40" width="60" height="14" rx="7" fill="#fff" stroke="#d9d9d9"/><circle cx="48" cy="8" r="7" fill="#fff" stroke="#d9d9d9"/></svg>') + "\")";
  var css = document.createElement("style");
  css.textContent = "" +
    "#fSnow,#fLights{position:fixed;pointer-events:none;z-index:61}" +
    "html:not(.fest) #fSnow,html:not(.fest) #fLights{display:none}" +
    "#fSnow{inset:0;overflow:hidden}" +
    "#fSnow i{position:absolute;top:-30px;font-style:normal;color:#7fc1ee;text-shadow:0 0 3px #fff;animation:fFall linear infinite;will-change:transform}" +
    "@keyframes fFall{0%{transform:translate3d(0,-6vh,0) rotate(0)}50%{transform:translate3d(26px,55vh,0) rotate(180deg)}100%{transform:translate3d(-12px,108vh,0) rotate(360deg)}}" +
    "@media (prefers-reduced-motion:reduce){#fSnow{display:none}}" +
    "#fLights{top:0;left:0;right:0;height:24px;display:flex;overflow:hidden}" +
    "#fLights span{flex:none;width:56px;height:11px;position:relative;border-bottom:2px solid #1b5e20;border-radius:0 0 50% 50%/0 0 100% 100%}" +
    "#fLights b{position:absolute;left:50%;bottom:-10px;width:8px;height:11px;margin-left:-4px;border-radius:50% 50% 50% 50%/60% 60% 40% 40%;background:currentColor;box-shadow:0 0 7px 2px currentColor;animation:fTw 1.8s ease-in-out infinite}" +
    "#fLights span:nth-child(3n+2) b{animation-delay:-.6s}#fLights span:nth-child(3n) b{animation-delay:-1.2s}" +
    "@keyframes fTw{0%,100%{opacity:1}50%{opacity:.3}}" +
    "html.fest body{background-image:linear-gradient(180deg,#ffeceb 0,rgba(255,255,255,0) 240px);background-repeat:no-repeat}" +
    "html.fest header{padding-top:28px;border-bottom:3px solid transparent;border-image:repeating-linear-gradient(135deg,#c62828 0 9px,#fff 9px 18px,#2e7d32 18px 27px) 3}" +
    "html.fest #side{padding-top:26px}" +
    "html.fest header .hbtn.up{position:relative;background:linear-gradient(135deg,#c62828,#1b5e20);color:#fff;border-color:#8e1b1b}" +
    "html.fest header .hbtn.up::after{content:var(--foff);position:absolute;top:-9px;right:-7px;background:#ffd54f;color:#7a1010;font-size:10px;font-weight:900;line-height:1;padding:3px 5px;border-radius:9px;box-shadow:0 1px 3px rgba(0,0,0,.35)}" +
    "html.fest #side .foot button[data-i=\"plans_btn\"]::after{content:\" \\00B7  \\1F381  \" var(--foff);color:#c62828;font-weight:800}" +
    "html.fest #authCard h1{position:relative}" +
    "html.fest #authCard h1::before{content:\"\";position:absolute;left:calc(50% - 62px);top:-135px;width:56px;height:49px;background:" + HAT + " no-repeat center/contain;transform:rotate(-14deg);pointer-events:none}" +
    "html.fest #authCard h1::after{content:\"\\1F384  Merry Christmas! \" var(--fpct) \" off all plans\";display:block;font-size:13px;font-weight:800;color:#c62828;margin:6px 0 2px}" +
    "html.fest #welcome h2{position:relative}" +
    "html.fest #welcome h2::before{content:\"\";position:absolute;left:calc(50% - 54px);top:-104px;width:46px;height:40px;background:" + HAT + " no-repeat center/contain;transform:rotate(-14deg);pointer-events:none}" +
    "html.fest #welcome img{box-shadow:0 4px 18px rgba(198,40,40,.35)}" +
    "html.fest .lpBrand{position:relative}" +
    "html.fest .lpBrand::before{content:\"\";position:absolute;left:-52px;top:-14px;width:30px;height:26px;background:" + HAT + " no-repeat center/contain;transform:rotate(-14deg);pointer-events:none}" +
    /* plans screen */
    ".fpBan{border-radius:18px;padding:13px 14px;margin:12px 0;color:#fff;font-size:14px;line-height:1.5;text-align:center;background:linear-gradient(135deg,#c62828,#8e1b1b 55%,#1b5e20);border:2px solid #ffd54f}.fpBan b{font-size:16px}" +
    ".pz .pp .fold{display:block;font-size:12px;font-weight:700;color:#8a8f9c;text-decoration:line-through}.pz .pp .fold em{display:inline-block;margin-left:5px;font-style:normal;font-weight:900;color:#fff;background:#c62828;border-radius:8px;padding:1px 5px;text-decoration:none}" +
    /* the advert shown each time someone enters Nesty */
    "#fPromo{position:fixed;inset:0;z-index:99990;background:rgba(15,25,15,.6);display:flex;align-items:center;justify-content:center;padding:18px;animation:fIn .25s ease}" +
    "@keyframes fIn{from{opacity:0}to{opacity:1}}@keyframes fPop{from{opacity:0;transform:scale(.92) translateY(14px)}to{opacity:1;transform:none}}" +
    ".fpCard{position:relative;width:100%;max-width:360px;border-radius:28px;overflow:hidden;color:#fff;text-align:center;padding:26px 20px 20px;background:radial-gradient(circle at 20% 12%,rgba(255,255,255,.18) 0,rgba(255,255,255,0) 40%),linear-gradient(160deg,#c62828 0%,#8e1b1b 55%,#1b5e20 100%);box-shadow:0 18px 50px rgba(0,0,0,.5);animation:fPop .35s ease}" +
    ".fpCard .fpX{position:absolute;top:8px;right:12px;background:none;border:0;color:#fff;font-size:28px;line-height:1;padding:4px 8px;opacity:.85}" +
    ".fpCard .fpE{font-size:40px;letter-spacing:6px}" +
    ".fpCard h3{margin:8px 0 2px;font-size:21px;font-weight:800}" +
    ".fpCard .fpBig{font-size:58px;line-height:1;font-weight:900;margin:6px 0 0;background:linear-gradient(180deg,#fff7c2,#ffc928);-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;text-shadow:none}" +
    ".fpCard .fpOff{font-size:20px;font-weight:800;margin:0 0 8px;letter-spacing:1px}" +
    ".fpCard p{margin:6px 0;font-size:15px;line-height:1.45}" +
    ".fpCard .fpDays{display:inline-block;margin:6px 0 12px;padding:5px 12px;border-radius:14px;background:rgba(255,255,255,.16);font-weight:700;font-size:14px}" +
    ".fpCard button.fpGo{display:block;width:100%;border:0;border-radius:16px;padding:14px;font-size:17px;font-weight:900;font-family:inherit;background:#ffd54f;color:#6b0f0f}" +
    ".fpCard button.fpLater{display:block;width:100%;margin-top:8px;border:0;background:none;color:#fff;font-size:15px;font-weight:700;font-family:inherit;padding:10px;opacity:.9;text-decoration:underline}";
  document.head.appendChild(css);


  /* ---------- more festive touches: cards, buttons, chips (red, green and gold only) ---------- */
  var CANDY = "repeating-linear-gradient(135deg,#c62828 0 10px,#fff 10px 20px,#2e7d32 20px 30px)";
  var css2 = document.createElement("style");
  css2.textContent = [
    /* the yellow tip card and the upgrade bars */
    'html.fest #tip{background:linear-gradient(135deg,#c62828,#8e1b1b 62%,#1b5e20);color:#fff;border:2px solid #ffd54f;box-shadow:0 10px 26px rgba(120,0,0,.38)}',
    'html.fest #tipGo{background:#ffd54f;color:#6b0f0f}',
    'html.fest #tipX{color:#fff}',
    'html.fest #promoBar{background:#fff1ef;border:1.5px solid #ef9a9a;color:#8e1b1b}',
    'html.fest .upRow button{border-color:#c62828;color:#c62828}',
    'html.fest #limitBar{background:#eef7ee;border:1.5px solid #81c784;color:#1b5e20}',
    'html.fest #limitBar .upRow button{border-color:#2e7d32;color:#2e7d32}',
    'html.fest #limitX{color:#1b5e20}',
    /* the message bar, the Help and More chips: candy-cane edge */
    'html.fest #bar{border:2px solid transparent;background:linear-gradient(var(--card),var(--card)) padding-box,linear-gradient(90deg,#c62828,#ffd54f 50%,#2e7d32) border-box}',
    'html.fest #bar #send{background:#c62828;color:#fff}',
    'html.fest #modeRow .xb{background-color:#fff!important;border:2px solid transparent!important;background-image:linear-gradient(#fff,#fff),' + CANDY + '!important;background-origin:border-box!important;background-clip:padding-box,border-box!important;color:#7a1010!important}',
    /* chat */
    'html.fest .user{background:#e3f2e4}',
    'html.fest .sugs button:nth-child(odd){background:#fff1ef;border-color:#ef9a9a}',
    'html.fest .sugs button:nth-child(even){background:#eef7ee;border-color:#a5d6a7}',
    'html.fest #toast{background:#1b5e20;color:#fff}',
    /* side menu */
    'html.fest #newBtn{background:linear-gradient(135deg,#2e7d32,#1b5e20);border-color:#1b5e20;color:#fff}',
    'html.fest #side .foot button[data-i="plans_btn"]{background:#fff1ef;border-color:#ef9a9a}',
    /* login, intro, More menu, Help Center */
    'html.fest .pbtn{background:#c62828;border-color:#c62828;color:#fff}',
    'html.fest #landing{background:radial-gradient(circle at 15% 8%,#fff0ee 0,rgba(255,240,238,0) 42%),radial-gradient(circle at 90% 90%,#e6f4e6 0,rgba(230,244,230,0) 45%),linear-gradient(160deg,#fff7f5,#ffe3de 55%,#f3e9c8)}',
    'html.fest .lpNext{background:linear-gradient(180deg,#c62828,#8e1b1b);color:#ffe9a8}',
    'html.fest .lpBack{border-color:#8e1b1b;color:#8e1b1b}',
    'html.fest .lpDots i.on{background:#c62828}',
    'html.fest #xh .tile:nth-child(odd){background:#ffe3e0;border-color:#ef9a9a}',
    'html.fest #xh .tile:nth-child(even){background:#e3f3e4;border-color:#a5d6a7}',
    'html.fest #xh .chip{background:#fff1ef;border-color:#ef9a9a}',
    'html.fest #hc .card.gold{background:#fff1ef;border-color:#ef9a9a}',
    'html.fest #xh .top,html.fest #hc .top{background:linear-gradient(135deg,#c62828,#8e1b1b 60%,#1b5e20)}',
    'html.fest #xh .top b,html.fest #hc .top b{color:#fff}',
    'html.fest #hc .top{border-bottom-color:#ffd54f}',
    'html.fest #xh{background:#fff7f5}html.fest #hc{background:#fffaf8}',
    'html.fest #xh .b{background:#c62828;color:#fff}html.fest #xh .b.blue{background:#2e7d32;color:#fff}html.fest #xh .b.ghost{background:#fff;border-color:#2e7d32;color:#1b5e20}'
  ].join("");
  document.head.appendChild(css2);

  /* ---------- snow and lights ---------- */
  function buildSnow() {
    if ($("fSnow")) return;
    var c = document.createElement("div"), h = "";
    c.id = "fSnow"; c.setAttribute("aria-hidden", "true");
    for (var i = 0; i < 22; i++) {
      h += '<i style="left:' + (Math.random() * 100).toFixed(1) + '%;font-size:' + (10 + Math.random() * 14).toFixed(0) + 'px;animation-duration:' + (9 + Math.random() * 10).toFixed(1) + 's;animation-delay:-' + (Math.random() * 18).toFixed(1) + 's;opacity:' + (0.6 + Math.random() * 0.4).toFixed(2) + '">' + (i % 3 ? "\u2744" : "\u2745") + "</i>";
    }
    c.innerHTML = h;
    document.body.appendChild(c);
  }
  var COLORS = ["#e53935", "#43a047", "#ffb300", "#1e88e5", "#d81b60"];
  function buildLights() {
    var c = $("fLights");
    if (!c) { c = document.createElement("div"); c.id = "fLights"; c.setAttribute("aria-hidden", "true"); document.body.appendChild(c); }
    var n = Math.ceil(window.innerWidth / 56) + 1, h = "";
    for (var i = 0; i < n; i++) h += '<span><b style="color:' + COLORS[i % COLORS.length] + '"></b></span>';
    c.innerHTML = h;
  }
  var rz = 0;
  window.addEventListener("resize", function () { clearTimeout(rz); rz = setTimeout(function () { if (isOn()) buildLights(); }, 250); });

  function syncUi() {
    var on = isOn(), de = document.documentElement;
    de.classList.toggle("fest", on);
    de.style.setProperty("--foff", "\"\u2212" + shown() + "%\"");
    de.style.setProperty("--fpct", "\"" + shown() + "%\"");
    if (on) { buildSnow(); buildLights(); }
  }

  /* ---------- the real offer prices (the server charges these same amounts) ---------- */
  var priced = false;
  function applyPrices() {
    var off = pct();
    if (priced || !off || typeof PLAN_DATA === "undefined") return;
    Object.keys(PLAN_DATA).forEach(function (id) {
      var p = PLAN_DATA[id];
      if (!p || !p.m) return;
      p.m0 = p.m; p.y0 = p.y;
      p.m = fp(p.m, off); p.y = fp(p.y, off);
    });
    priced = true;
  }
  function decoratePlans() {
    var body = $("plansBody");
    if (!body || !pct()) return;
    if (!body.querySelector(".fpBan")) {
      var ban = document.createElement("div");
      ban.className = "fpBan";
      ban.innerHTML = "<b>\uD83C\uDF84 Christmas offer: " + pct() + "% OFF every plan!</b><br>The prices below are already reduced. Merry Christmas from Nesty \uD83C\uDF81";
      body.insertBefore(ban, body.firstChild);
    }
    Array.prototype.forEach.call(body.querySelectorAll(".pz"), function (card) {
      var id = card.id.replace("pc_", ""), p = PLAN_DATA[id], pp = card.querySelector(".pp");
      if (!p || !p.m0 || !pp || pp.querySelector(".fold")) return;
      var s = document.createElement("span");
      s.className = "fold";
      s.innerHTML = money(p.m0) + "<em>\u2212" + pct() + "%</em>";
      pp.insertBefore(s, pp.firstChild);
    });
  }

  /* ---------- the advert shown every time someone enters Nesty ---------- */
  function daysLine() {
    var now = new Date(), t0 = new Date(now.getFullYear(), now.getMonth(), now.getDate()), x = new Date(now.getFullYear(), 11, 25);
    var d = Math.round((x - t0) / 86400000);
    if (d > 1) return d + " days to Christmas \uD83C\uDF85";
    if (d === 1) return "Christmas is tomorrow! \uD83C\uDF85";
    if (d === 0) return "It is Christmas Day! \uD83C\uDF81";
    return "Merry Christmas and a Happy New Year! \uD83C\uDF86";
  }
  function cheapest() {
    var best = 0;
    Object.keys(PLAN_DATA).forEach(function (id) { var m = PLAN_DATA[id] && PLAN_DATA[id].m; if (m && (!best || m < best)) best = m; });
    return best;
  }
  var lastShown = 0;
  function closePromo() { var e = $("fPromo"); if (e) e.remove(); }
  function showPromo() {
    if (!pct() || $("fPromo") || Date.now() - lastShown < 60000) return;
    if (typeof vmOn !== "undefined" && vmOn) return;
    lastShown = Date.now();
    var e = document.createElement("div"), low = cheapest();
    e.id = "fPromo";
    e.innerHTML = '<div class="fpCard" role="dialog" aria-label="Christmas offer">' +
      '<button class="fpX" aria-label="Close">&times;</button>' +
      '<div class="fpE">\uD83C\uDF84\uD83C\uDF85\uD83C\uDF81</div>' +
      "<h3>Merry Christmas from Nesty!</h3>" +
      '<div class="fpBig">' + pct() + '%</div><div class="fpOff">OFF EVERY PLAN</div>' +
      "<p>Our Christmas gift to you: every plan is now " + pct() + "% cheaper" + (low ? ", from just <b>" + money(low) + "</b> a month" : "") + ". Upgrade while the offer lasts.</p>" +
      '<div class="fpDays">' + daysLine() + "</div>" +
      '<button class="fpGo">\uD83C\uDF81 See the offers</button>' +
      '<button class="fpLater">Maybe later</button></div>';
    e.addEventListener("click", function (ev) { if (ev.target === e) closePromo(); });
    e.querySelector(".fpX").onclick = closePromo;
    e.querySelector(".fpLater").onclick = closePromo;
    e.querySelector(".fpGo").onclick = function () { closePromo(); if (typeof openPlans === "function") openPlans(); };
    document.body.appendChild(e);
  }
  var wait = 0;
  function wantPromo() {
    clearInterval(wait);
    var tries = 0;
    wait = setInterval(function () {
      tries++;
      var app = $("app");
      if (!app || app.style.display !== "flex") { if (tries > 40) clearInterval(wait); return; }
      if (typeof me !== "undefined" && me && me.plan) {
        clearInterval(wait);
        applyPrices(); syncUi();
        if (pct() > 0) showPromo();
      } else if (tries > 25) clearInterval(wait);
    }, 400);
  }
  var hiddenAt = 0;
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
    var app = $("app");
    if (hiddenAt && Date.now() - hiddenAt > 15 * 60 * 1000 && app && app.style.display === "flex" && pct() > 0) { hiddenAt = 0; showPromo(); }
  });

  /* ---------- hooks into the app (each keeps the original behaviour) ---------- */
  if (typeof showApp === "function") {
    var _sa = showApp;
    window.showApp = showApp = function () { var r = _sa.apply(this, arguments); wantPromo(); return r; };
  }
  if (typeof loadMe === "function") {
    var _lm = loadMe;
    window.loadMe = loadMe = async function () {
      var r = await _lm.apply(this, arguments);
      try { applyPrices(); syncUi(); if (typeof plansOpen !== "undefined" && plansOpen && typeof renderPlans === "function") renderPlans(); } catch (e) {}
      return r;
    };
  }
  if (typeof renderPlans === "function") {
    var _rp = renderPlans;
    window.renderPlans = renderPlans = function () { applyPrices(); var r = _rp.apply(this, arguments); try { decoratePlans(); } catch (e) {} return r; };
  }
  if (typeof window.nestyGreeting === "function") {
    var _ng = window.nestyGreeting;
    window.nestyGreeting = function (n) {
      var g = _ng.apply(this, arguments);
      if (!g || !isOn()) return g;
      g.title = "Merry Christmas" + (n ? ", " + esc(n) : "") + "! \uD83C\uDF84";
      g.sub = "Wishing you joy this festive season \uD83C\uDF81 What can I help you with?";
      g.sugs = ["\uD83C\uDF81 Gift ideas for my family", "\u270D\uFE0F Write a Christmas message", "\uD83C\uDF57 Plan my Christmas meal", "\uD83C\uDF85 Tell me a Christmas joke"];
      return g;
    };
  }

  syncUi();
})();
