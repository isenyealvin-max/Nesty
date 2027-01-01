/* Shows every screen in the chosen language. Only text written in Nesty's own files is translated, never what users type. */
(function () {
  var FILES = ["/index.html", "/study.js", "/extras.js", "/business.js", "/studio.js", "/centers.js", "/plans.js", "/code.js", "/help.js", "/tips.js", "/notify.js", "/currency.js", "/sw-ui.js", "/contact.js", "/privacy.html", "/terms.html"];
  var SKIP = "script,style,textarea,pre,code,[translate=no],.msg,#list,#csList,#csProj,#csName,#csLog,#csHi,#csNums,.memItem";
  var ATTRS = ["placeholder", "title", "aria-label"];
  var lang = "", cache = {}, corpus = "", loading = null, state = new WeakMap(), waiting = {}, asked = {}, timer;
  function getLang() { try { return localStorage.getItem("nestyLang") || "en"; } catch (e) { return "en"; } }
  function load() {
    return loading || (loading = Promise.all(FILES.map(function (f) { return fetch(f).then(function (r) { return r.ok ? r.text() : ""; }).catch(function () { return ""; }); }))
      .then(function (all) { corpus = all.join("\n").replace(/\\(['"])/g, "$1").replace(/&amp;/g, "&").replace(/&rsquo;|\\u2019/g, "’").replace(/\s+/g, " "); }));
  }
  function ours(s) {
    if (s.length > 2000 || s.indexOf("@") > -1 || !/[A-Za-z]{2}/.test(s)) return false;
    var parts = s.split(/[^A-Za-z ,.'’!?:;()&\/-]+/).map(function (x) { return x.trim(); }).filter(function (x) { return /[A-Za-z]{2}/.test(x); });
    /* lists such as "Tyra or Omni smart" */
    if (/ or /.test(s) && s.split(" or ").every(function (x) { return corpus.indexOf(x.trim()) > -1; })) return true;
    return parts.length > 0 && parts.every(found);
  }
  /* whole phrase from the app, or two phrases joined together by the code */
  function found(x) {
    if (corpus.indexOf(x) > -1) return true;
    var w = x.split(" ");
    for (var i = 1; i < w.length; i++) if (corpus.indexOf(w.slice(0, i).join(" ")) > -1 && corpus.indexOf(w.slice(i).join(" ")) > -1) return true;
    return false;
  }
  /* returns the translation if known, otherwise queues it */
  function tr(text) {
    var key = text.replace(/\s+/g, " ").trim();
    if (!key || !ours(key)) return null;
    if (cache[key]) return text.match(/^\s*/)[0] + cache[key] + text.match(/\s*$/)[0];
    if (!asked[key]) waiting[key] = 1;
    return null;
  }
  function handle(node, slot, value, write) {
    var all = state.get(node) || {}, s = all[slot];
    if (!s || value !== s.shown) s = { orig: value, shown: value };
    var next = lang === "en" ? s.orig : tr(s.orig);
    if (next !== null && next !== value) { write(next); s.shown = next; }
    all[slot] = s; state.set(node, all);
  }
  function scan() {
    var now = getLang();
    if (now !== lang) {
      lang = now; asked = {}; waiting = {};
      try { cache = JSON.parse(localStorage.getItem("nestyTr:" + lang)) || {}; } catch (e) { cache = {}; }
    }
    var w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), n;
    while ((n = w.nextNode())) {
      if (n.parentElement.closest(SKIP)) continue;
      (function (node) { handle(node, "t", node.nodeValue, function (v) { node.nodeValue = v; }); })(n);
    }
    document.querySelectorAll("[placeholder],[title],[aria-label]").forEach(function (el) {
      if (el.closest(".msg,#list")) return;
      ATTRS.forEach(function (a) { if (el.hasAttribute(a)) handle(el, a, el.getAttribute(a), function (v) { el.setAttribute(a, v); }); });
    });
    send();
  }
  function send() {
    var list = [], size = 0, forLang = lang;
    Object.keys(waiting).some(function (k) { if (list.length && (list.length >= 12 || size + k.length > 1800)) return true; list.push(k); size += k.length; asked[k] = 1; delete waiting[k]; return false; });
    if (!list.length) return;
    fetch("/api/translate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lang: forLang, list: list }) })
      .then(function (r) { return r.json(); }).then(function (d) {
        if (forLang !== lang || !d.out) return;
        list.forEach(function (k, i) { if (d.out[i]) cache[k] = d.out[i]; });
        try { localStorage.setItem("nestyTr:" + lang, JSON.stringify(cache)); } catch (e) {}
        later();
      }).catch(function () {});
  }
  function later() { clearTimeout(timer); timer = setTimeout(function () { load().then(scan); }, 250); }
  if (/(privacy|terms)/.test(location.pathname) && getLang() !== "en") {
    var note = document.createElement("p"); note.textContent = "This is an automatic translation. The English version is the official one.";
    corpus = ""; FILES.push("/autolang.js"); document.body.insertBefore(note, document.body.firstChild);
  }
  new MutationObserver(later).observe(document.body, { childList: true, subtree: true, characterData: true });
  setInterval(function () { if (getLang() !== lang) later(); }, 1000);
  /* try again later for anything the translator could not do */
  setInterval(function () { asked = {}; later(); }, 30000);
  later();
})();
