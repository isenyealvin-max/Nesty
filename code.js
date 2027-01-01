/* Nesty Code Studio: projects, editor, preview and AI edits. Loaded only when opened. */
(function () {
  "use strict";
  var root, st, key, cur, undo = null, busy = false, dirtyTimer, chat = [];
  function el(id) { return document.getElementById(id); }
  function E(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
  function say(t) { try { toast(t); } catch (e) { alert(t); } }
  function proj() { return st.projects[st.active]; }
  function names() { return Object.keys(proj().files).sort(); }
  function starter() {
    return { "index.html": '<!DOCTYPE html>\n<html>\n<head>\n  <meta charset="utf-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <title>My website</title>\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <h1>Hello!</h1>\n  <script src="app.js"></script>\n</body>\n</html>\n', "style.css": "body { font-family: system-ui, sans-serif; padding: 24px; }\n", "app.js": 'console.log("Ready");\n' };
  }
  function save() {
    try { localStorage.setItem(key, JSON.stringify(st)); }
    catch (e) { say("Could not save: phone storage is full. Download your project as ZIP."); }
  }
  function load() {
    var k = "nestyCode:" + ((typeof user !== "undefined" && user && user.$id) || "guest");
    if (k === key && st) return;
    key = k; chat = []; undo = null;
    try { st = JSON.parse(localStorage.getItem(key)); } catch (e) { st = null; }
    if (!st || !st.projects || !st.projects[st.active]) st = { active: "My website", projects: { "My website": { files: starter() } } };
    cur = names()[0];
  }

  var CSS = "#cs{position:fixed;inset:0;z-index:90;background:var(--bg,#fff);color:var(--text,#111);display:none;flex-direction:column;text-align:left;padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}" +
    "#cs button,#cs select{font:inherit;font-size:13px;background:var(--soft,#eee);color:inherit;border:1px solid var(--border,#bbb);border-radius:8px;padding:7px 10px}" +
    "#cs .bar{display:flex;gap:6px;padding:8px;flex-wrap:wrap;align-items:center}#cs select{flex:1;min-width:90px}" +
    "#cs .tabs button{flex:1}#cs button.on{background:var(--btn,#111);color:var(--btnText,#fff)}" +
    "#cs .main{flex:1;min-height:0;display:flex}#cs .pane{display:none;flex:1;flex-direction:column;min-width:0;min-height:0}#cs .pane.show{display:flex}" +
    "#csList{overflow:auto;flex:1;padding:0 8px}#cs #csList button{display:block;width:100%;text-align:left;margin-bottom:6px}" +
    "#csWrap{flex:1;min-height:0;display:flex;background:#161b22;direction:ltr}#csNums{margin:0;padding:10px 6px;color:#7d8590;text-align:right;overflow:hidden;min-width:28px}" +
    "#csBox{position:relative;flex:1;min-width:0}#csNums,#csHi,#csText{font:13px/20px ui-monospace,Menlo,Consolas,monospace;white-space:pre;tab-size:2}" +
    "#csHi,#csText{position:absolute;inset:0;margin:0;padding:10px;border:0;overflow:auto;letter-spacing:0}#csHi{color:#e6edf3;pointer-events:none;overflow:hidden}" +
    "#csText{background:transparent;color:transparent;caret-color:#fff;resize:none;outline:none;width:100%;height:100%}" +
    "#csHi .c{color:#8b949e}#csHi .s{color:#a5d6ff}#csHi .k{color:#ff7b72}#csHi .t{color:#7ee787}#csHi .n{color:#ffa657}" +
    "#csFrameBox{flex:1;min-height:0;background:#888;display:flex;justify-content:center}#csFrame{border:0;background:#fff;width:100%;height:100%}#csFrame.phone{width:375px;max-width:100%}" +
    "#csErr{max-height:90px;overflow:auto;color:#c62828;font-size:12px;padding:0 8px;white-space:pre-wrap}" +
    "#csLog{flex:1;overflow:auto;padding:8px;font-size:14px;white-space:pre-wrap}#csLog div{padding:8px 10px;margin-bottom:8px;border-radius:10px;background:var(--soft,#eee)}" +
    "#csAsk{margin:0 8px;min-height:80px;font:inherit;padding:8px;border-radius:10px;border:1px solid var(--border,#bbb);background:var(--bg,#fff);color:inherit}" +
    "@media(min-width:900px){#cs .tabs{display:none}#cs .pane{display:flex}#cs [data-pane=files]{flex:0 0 200px}#cs [data-pane=code]{flex:1.4}#cs .side{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}#cs .side .pane{flex:1}}" +
    "@media(max-width:899px){#cs .side{display:contents}}";

  function btn(a, label) { return '<button data-a="' + a + '">' + label + "</button>"; }
  function build() {
    if (root) return;
    var s = document.createElement("style"); s.textContent = CSS; document.head.appendChild(s);
    root = document.createElement("div"); root.id = "cs";
    root.innerHTML = '<div class="bar">' + btn("close", "Close") + '<select id="csProj" aria-label="Project"></select>' + btn("newP", "New project") + btn("renP", "Rename") + btn("delP", "Delete") + "</div>" +
      '<div class="bar tabs">' + ["files", "code", "preview", "ai"].map(function (t) { return '<button data-a="tab" data-t="' + t + '">' + { files: "Files", code: "Code", preview: "Preview", ai: "Ask Nesty" }[t] + "</button>"; }).join("") + "</div>" +
      '<div class="main"><div class="pane" data-pane="files"><div class="bar">' + btn("newF", "New file") + btn("renF", "Rename") + btn("delF", "Delete") + btn("zip", "Download ZIP") + '</div><div id="csList"></div></div>' +
      '<div class="pane" data-pane="code"><div class="bar"><b id="csName" style="flex:1"></b>' + btn("save", "Save") + btn("copy", "Copy") + btn("down", "Download") + '</div><div id="csWrap"><pre id="csNums"></pre><div id="csBox"><pre id="csHi" aria-hidden="true"></pre><textarea id="csText" wrap="off" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="Code editor"></textarea></div></div></div>' +
      '<div class="side"><div class="pane" data-pane="preview"><div class="bar">' + btn("run", "Run / refresh") + btn("test", "Test buttons") + btn("phone", "Phone size") + btn("wide", "Full width") + '</div><div id="csFrameBox"><iframe id="csFrame" title="Preview" sandbox="allow-scripts allow-forms allow-modals"></iframe></div><div id="csErr"></div></div>' +
      '<div class="pane" data-pane="ai"><div id="csLog"></div><textarea id="csAsk" placeholder="Example: add a contact form to my page"></textarea><div class="bar">' + btn("send", "Send") + btn("test", "Test buttons") + btn("fix", "Fix preview errors") + btn("undo", "Undo last change") + "</div></div></div></div>";
    document.body.appendChild(root);
    root.addEventListener("click", function (e) { var b = e.target.closest("[data-a]"); if (b) A[b.getAttribute("data-a")](b); });
    el("csProj").onchange = function () { st.active = this.value; cur = names()[0]; undo = null; chat = []; save(); draw(); };
    var t = el("csText");
    t.oninput = function () { proj().files[cur] = t.value; paint(); clearTimeout(dirtyTimer); dirtyTimer = setTimeout(save, 600); };
    t.onscroll = sync;
    t.onkeydown = function (e) { if (e.key === "Tab") { e.preventDefault(); t.setRangeText("  ", t.selectionStart, t.selectionEnd, "end"); t.oninput(); } };
    window.addEventListener("message", function (e) { if (e.source === el("csFrame").contentWindow && e.data && e.data.csPage) return run(e.data.csPage);
      if (e.source === el("csFrame").contentWindow && e.data && e.data.csErr) el("csErr").textContent += "Error: " + e.data.csErr + "\n"; });
  }
  function sync() { var t = el("csText"); el("csHi").scrollTop = el("csNums").scrollTop = t.scrollTop; el("csHi").scrollLeft = t.scrollLeft; }
  var TOK = /(\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|(?:^|\s)\/\/[^\n]*)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|(<\/?[A-Za-z][\w-]*|>)|\b(var|let|const|function|return|if|else|for|while|class|new|import|export|from|def|async|await|try|catch|true|false|null|None|True|False|print)\b|\b(\d+(?:\.\d+)?)\b/g;
  function paint() {
    var code = el("csText").value, out = "", last = 0, m;
    if (code.length > 40000) out = E(code);
    else {
      TOK.lastIndex = 0;
      while ((m = TOK.exec(code))) {
        var c = m[1] ? "c" : m[2] ? "s" : m[3] ? "t" : m[4] ? "k" : "n";
        out += E(code.slice(last, m.index)) + '<span class="' + c + '">' + E(m[0]) + "</span>"; last = TOK.lastIndex;
      }
      out += E(code.slice(last));
    }
    el("csHi").innerHTML = out + "\n\n";
    el("csNums").textContent = code.split("\n").map(function (x, i) { return i + 1; }).join("\n") + "\n\n";
    sync();
  }
  function draw() {
    el("csProj").innerHTML = Object.keys(st.projects).map(function (p) { return "<option" + (p === st.active ? " selected" : "") + ">" + E(p) + "</option>"; }).join("");
    el("csList").innerHTML = names().map(function (n) { return '<button data-a="open" data-f="' + E(n) + '"' + (n === cur ? ' class="on"' : "") + ">" + E(n) + "</button>"; }).join("");
    el("csName").textContent = cur || "No file";
    el("csText").value = cur ? proj().files[cur] : ""; el("csText").disabled = !cur;
    paint(); log();
  }
  function tab(t) {
    root.querySelectorAll("[data-pane]").forEach(function (p) { p.classList.toggle("show", p.getAttribute("data-pane") === t); });
    root.querySelectorAll("[data-t]").forEach(function (b) { b.classList.toggle("on", b.getAttribute("data-t") === t); });
    if (t === "preview") run();
    if (t === "code") paint();
  }
  function cleanName(n) { n = String(n || "").trim().replace(/^\.?\//, ""); return /^[\w.\- \/]{1,80}$/.test(n) && n.indexOf("..") < 0 && !/\/$/.test(n) && n !== "__proto__" ? n : ""; }
  function askName(q, old, taken) {
    var v = prompt(q, old || ""); if (v === null) return "";
    v = cleanName(v);
    if (!v || Object.prototype.hasOwnProperty.call(taken, v)) { say("That name is not allowed or already used."); return ""; }
    return v;
  }

  /* preview: put local CSS and JS inside the page */
  function pages(f) {
    return Object.keys(f).filter(function (n) { return /\.html?$/i.test(n); }).sort(function (x, y) { return /index\.html?$/i.test(y) - /index\.html?$/i.test(x); });
  }
  function run(want) {
    var f = proj().files, page = typeof want === "string" && f[want] !== undefined ? want : /\.html?$/i.test(cur || "") ? cur : pages(f)[0];
    el("csErr").textContent = "";
    if (!page) { el("csFrame").srcdoc = "<p style='font-family:sans-serif'>Add an .html file to see a preview. Python and other languages cannot run here.</p>"; return; }
    el("csFrame").srcdoc = pageHtml(f, page);
  }
  function pageHtml(f, page) {
    var dir = page.replace(/[^\/]*$/, "");
    function find(u) { u = u.replace(/^\.?\//, "").split(/[?#]/)[0]; return f[dir + u] !== undefined ? f[dir + u] : f[u]; }
    var later = "";
    var html = f[page].replace(/<link\b[^>]*?href=["']([^"']+\.css[^"']*)["'][^>]*>/gi, function (all, u) { var c = find(u); return c === undefined ? all : "<style>" + c + "</style>"; })
      .replace(/<script\b([^>]*?)\ssrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, function (all, a, u, b) {
        var c = find(u); if (c === undefined) return all;
        var tag = "<script" + (/type=["']module/.test(a + b) ? ' type="module"' : "") + ">" + c.replace(/<\/script/gi, "<\\/script") + "</scr" + "ipt>";
        if (/\bdefer\b/.test(a + b)) { later += tag; return ""; }
        return tag;
      });
    html = html.replace(/<\/body>/i, function (x) { return later + x; });
    if (later && html.indexOf(later) < 0) html += later;
    var hook = "<script>window.onerror=function(m,s,l){parent.postMessage({csErr:m+' (line '+l+')'},'*')};window.onunhandledrejection=function(e){parent.postMessage({csErr:String(e.reason)},'*')};" +
      "addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]'),h=a&&a.getAttribute('href');if(h&&!/^([a-z]+:|\\/\\/|#)/i.test(h)&&/\\.html?($|[?#])/i.test(h)){e.preventDefault();parent.postMessage({csPage:h.split(/[?#]/)[0].replace(/^\\.?\\//,'')},'*')}});" +
      "try{localStorage.length}catch(e){var d={};Object.defineProperty(window,'localStorage',{value:{getItem:function(k){return k in d?d[k]:null},setItem:function(k,v){d[k]=String(v)},removeItem:function(k){delete d[k]},clear:function(){d={}}}})}</scr" + "ipt>";
    return /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, function (x) { return x + hook; }) : hook + html;
  }

  /* load each page in a hidden frame, fill the fields, click every button and collect errors */
  var TESTER = "<script>(function(){var L=new WeakSet(),add=EventTarget.prototype.addEventListener;EventTarget.prototype.addEventListener=function(t){if(t==='click'||t==='submit')L.add(this);return add.apply(this,arguments)};" +
    "add.call(window,'load',function(){setTimeout(function(){var seen=new WeakSet(),dead=[],n=0;" +
    "function live(b){if(b.type==='submit'&&b.form&&(L.has(b.form)||b.form.onsubmit))return true;for(var x=b;x;x=x.parentNode){if(L.has(x)||x.onclick)return true}return L.has(window)||!!window.onclick}" +
    "add.call(window,'submit',function(e){e.preventDefault()});" +
    "for(var pass=0;pass<3;pass++)document.querySelectorAll('button,[onclick],input[type=button],input[type=submit]').forEach(function(b){if(seen.has(b)||n>40||!b.isConnected)return;seen.add(b);n++;" +
    "if(!live(b))dead.push((b.textContent||b.value||b.id||'button').trim().slice(0,30));" +
    "document.querySelectorAll('input,textarea').forEach(function(i){var v={text:'test',search:'',email:'a@b.co',number:'1',date:'2027-01-05',password:'Test1234',tel:'0700000000',textarea:'test'}[i.type];if(v!==undefined)i.value=v});" +
    "try{b.click()}catch(e){}});" +
    "parent.postMessage({csDone:n,dead:dead},'*')},300)})})()</scr" + "ipt>";
  function testPage(files, page) {
    return new Promise(function (done) {
      var fr = document.createElement("iframe"), bad = [], timer;
      fr.setAttribute("sandbox", "allow-scripts allow-forms");
      fr.style.cssText = "position:fixed;left:-9999px;width:380px;height:700px";
      function end(n) { clearTimeout(timer); window.removeEventListener("message", hear); fr.remove(); done({ n: n, bad: bad }); }
      function hear(e) {
        if (e.source !== fr.contentWindow || !e.data) return;
        if (e.data.csErr) bad.push(page + ": " + e.data.csErr);
        if (e.data.csDone !== undefined) { e.data.dead.forEach(function (d) { bad.push(page + ': the button "' + d + '" does nothing'); }); end(e.data.csDone); }
      }
      window.addEventListener("message", hear);
      timer = setTimeout(function () { bad.push(page + ": the page did not finish loading"); end(0); }, 6000);
      var html = pageHtml(files, page), cut = html.indexOf("</scr" + "ipt>") + 9; /* after the preview helper */
      fr.srcdoc = html.slice(0, cut) + TESTER + html.slice(cut);
      document.body.appendChild(fr);
    });
  }
  async function test(files) {
    var n = 0, bad = [], list = pages(files).slice(0, 6);
    for (var i = 0; i < list.length; i++) { var r = await testPage(files, list[i]); n += r.n; bad = bad.concat(r.bad); }
    return { n: n, pages: list.length, bad: bad.filter(function (x, i) { return bad.indexOf(x) === i; }).slice(0, 12) };
  }
  /* saved data that is damaged must not stop the whole page */
  function safeStore(files) {
    var done = [];
    Object.keys(files).forEach(function (n) {
      if (!/\.js$/i.test(n)) return;
      var t = files[n].replace(/(try\s*\{[^{}]*)?JSON\.parse\(\s*localStorage\.getItem\(([^()]*)\)\s*\)/g, function (all, inTry, k) {
        return inTry ? all : "(function () { try { return JSON.parse(localStorage.getItem(" + k + ")); } catch (e) { return null; } })()";
      });
      if (t !== files[n]) { files[n] = t; done.push("Protected saved data in " + n); }
    });
    return done;
  }
  /* AI: read the reply's file blocks and apply them */
  function apply(reply, files) {
    var out = Object.assign({}, files), done = [], bad = [], text = [], lines = reply.replace(/\r/g, "").split("\n");
    for (var i = 0; i < lines.length; i++) {
      var m = /^@@(FILE|EDIT)\s+(.+?)\s*$/.exec(lines[i]);
      if (!m) { text.push(lines[i]); continue; }
      var body = [];
      for (i++; i < lines.length && lines[i].trim() !== "@@END"; i++) body.push(lines[i]);
      var n = cleanName(m[2].replace(/[`*]/g, ""));
      if (!n || i >= lines.length) { bad.push((n || m[2]) + " (incomplete, not applied)"); continue; }
      if (m[1] === "FILE") {
        if (/^```/.test(body[0] || "")) { body.shift(); if (/^```\s*$/.test(body[body.length - 1])) body.pop(); }
        done.push((out[n] === undefined ? "Created " : "Rewrote ") + n); out[n] = body.join("\n") + "\n";
      } else {
        var p = /^@@FIND\n([\s\S]*?)\n@@REPLACE(?:\n([\s\S]*))?$/.exec(body.join("\n"));
        var at = p && out[n] !== undefined ? out[n].indexOf(p[1]) : -1;
        var len = p ? p[1].length : 0;
        if (at < 0 && p && out[n] !== undefined) { var loose = looseFind(out[n], p[1]); if (loose) { at = loose[0]; len = loose[1]; } }
        else if (at >= 0 && out[n].indexOf(p[1], at + 1) >= 0) at = -1;
        if (at < 0) { bad.push(n + " (could not find one exact place to edit)"); continue; }
        out[n] = out[n].slice(0, at) + (p[2] || "") + out[n].slice(at + len); done.push("Edited " + n);
      }
    }
    Object.keys(out).forEach(function (n) {
      if (out[n] === files[n]) return;
      try {
        if (/\.json$/i.test(n)) JSON.parse(out[n]);
        else if (/\.js$/i.test(n) && !/^\s*(import|export)\b/m.test(out[n])) new Function(out[n]);
      } catch (e) { if (e instanceof SyntaxError) bad.push(n + " may have an error: " + e.message); }
    });
    return { files: out, done: done, bad: bad, text: text.join("\n").trim() };
  }
  /* match lines while ignoring spacing; only if exactly one place matches */
  function looseFind(text, find) {
    var a = text.split("\n"), b = find.split("\n").map(function (x) { return x.trim(); }), hit = null;
    for (var i = 0; i + b.length <= a.length; i++) {
      if (b.every(function (x, j) { return a[i + j].trim() === x; })) {
        if (hit) return null;
        hit = [a.slice(0, i).join("\n").length + (i ? 1 : 0), a.slice(i, i + b.length).join("\n").length];
      }
    }
    return hit;
  }
  /* functions that buttons call from HTML, including HTML written inside JavaScript */
  function handlers(text) {
    var list = [];
    text.replace(/\son(?:click|change|input|submit|keyup|keydown)=\\?["']\s*(?:return\s+)?([A-Za-z_$][\w$]*)\s*\(/g, function (x, n) { if (["alert", "confirm", "prompt", "if"].indexOf(n) < 0 && list.indexOf(n) < 0) list.push(n); });
    return list;
  }
  /* the code that is outside every { } block, ignoring comments and text */
  function topLevel(js) {
    var bare = js.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`/g, '""'), out = "", depth = 0;
    for (var i = 0; i < bare.length; i++) {
      var c = bare.charAt(i);
      if (c === "{") depth++; else if (c === "}") depth--; else if (depth === 0) out += c;
    }
    return out;
  }
  function reachable(name, js) {
    var n = name.replace(/\$/g, "\\$");
    return new RegExp("window\\." + n + "\\s*=[^=]").test(js) || new RegExp("(?:function\\s+|(?:var|let|const)\\s+)" + n + "(?![\\w$])").test(topLevel(js));
  }
  /* a function hidden inside another one is made reachable without asking the AI */
  function expose(files) {
    var out = Object.assign({}, files), done = [], all = Object.keys(out);
    var js = all.filter(function (n) { return /\.js$/i.test(n); }).map(function (n) { return out[n]; }).join("\n");
    handlers(all.map(function (n) { return out[n]; }).join("\n")).forEach(function (name) {
      if (name.indexOf("$") > -1 || reachable(name, js)) return;
      all.some(function (f) {
        if (!/\.js$/i.test(f)) return false;
        var re = new RegExp("^([ \\t]*)((?:async\\s+)?function\\s+" + name + "\\s*\\()", "m");
        if (!re.test(out[f])) return false;
        out[f] = out[f].replace(re, "$1window." + name + " = " + name + ";\n$1$2"); js += "\nwindow." + name + " = " + name + ";";
        done.push("Fixed a button: " + name + " in " + f); return true;
      });
    });
    return { files: out, done: done };
  }
  /* check that the files agree with each other */
  function check(files) {
    var bad = [], js = "", html = "", all = Object.keys(files);
    all.forEach(function (n) {
      var t = files[n];
      if (/\.js$/i.test(n)) js += "\n" + t;
      if (!/\.html?$/i.test(n)) return;
      html += "\n" + t;
      t.replace(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi, function (x, c) { js += "\n" + c; });
      var ids = {}, dir = n.replace(/[^\/]*$/, ""), page = t.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, function (x) { return x.split(">")[0] + "></script>"; });
      page.replace(/\sid=["']([^"']+)["']/g, function (x, id) { if (ids[id]) bad.push(n + ": the id " + id + " is used twice"); ids[id] = 1; });
      page.replace(/<(?:script|link|img|a)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi, function (x, u) {
        if (u.charAt(0) === "#") { if (u.length > 1 && !ids[u.slice(1)] && page.indexOf('id="' + u.slice(1) + '"') < 0) bad.push(n + ": the link " + u + " goes nowhere"); return; }
        if (/^([a-z]+:|\/\/)/i.test(u)) return;
        var p = u.replace(/^\.?\//, "").split(/[?#]/)[0];
        if (p && files[dir + p] === undefined && files[p] === undefined) bad.push(n + ": missing file " + p);
      });
    });
    handlers(html + js).forEach(function (fn) {
      if (!reachable(fn, js)) bad.push("A button calls " + fn + "() but it is missing or hidden inside another function");
    });
    js.replace(/(?:getElementById\(\s*["']|querySelector\(\s*["']#)([\w-]+)["']\s*\)/g, function (x, id) {
      var made = new RegExp("id\\s*=\\s*\\\\?[\"'`]" + id + "\\b|[\"']id[\"']\\s*,\\s*[\"']" + id + "\\b");
      if (!made.test(html + js)) bad.push("JavaScript looks for #" + id + " but no element has that id");
    });
    return bad.filter(function (x, i) { return bad.indexOf(x) === i; }).slice(0, 12);
  }
  async function ask(content, repair) {
    var res = await fetch("/.netlify/functions/chat", { method: "POST", headers: { "Content-Type": "application/json", "X-Nesty-Token": await getJwt() },
      body: JSON.stringify({ studio: true, repair: !!repair, stream: false, messages: [{ role: "user", content: content.slice(0, 99000) }] }) });
    var d = await res.json();
    if (d.limited) return { error: "You have reached your message limit for now. Please try again later." };
    if (!res.ok || !d.reply || !d.via) return { error: "That did not work. Check that you are signed in, then try again." };
    if (!repair) try { noteUsage(d); } catch (e) {}
    return d;
  }
  /* the short status lines are put in the language of the request */
  async function inLang(q, lines) {
    var d = await ask("\nREQUEST: " + q + "\nBuild nothing and write no blocks. Only translate these lines into the language of that request, one per line, keeping file names and numbers:\n" + lines, true);
    var out = d.error ? "" : String(d.reply).trim();
    return out && out.indexOf("@@") < 0 ? out : lines;
  }
  function context(files) {
    var room = 90000, s = "PROJECT FILES: " + Object.keys(files).join(", ") + "\n";
    [cur].concat(Object.keys(files).filter(function (n) { return n !== cur; })).forEach(function (n) {
      if (!n) return;
      var block = "\n@@FILE " + n + "\n" + files[n] + "\n@@END\n";
      if (block.length <= room) { s += block; room -= block.length; }
      else s += "\n(" + n + " is too big to send. Do not edit or rewrite it.)\n";
    });
    return s;
  }
  function log() {
    el("csLog").innerHTML = chat.length ? chat.map(function (c) { return "<div><b>" + c[0] + "</b>\n" + E(c[1]) + "</div>"; }).join("") : "<div>Tell Nesty what to build or fix in this project.</div>";
    el("csLog").scrollTop = 1e9;
  }
  async function send() {
    var q = el("csAsk").value.trim(); if (!q || busy) return;
    var p = proj(), before = Object.assign({}, p.files);
    var earlier = chat.slice(-4).map(function (c) { return c[0] + ": " + c[1].slice(0, 400); }).join("\n");
    var errs = el("csErr").textContent.slice(0, 800);
    busy = true; chat.push(["You", q]); el("csAsk").value = ""; chat.push(["Nesty", "Working on your files..."]); log();
    var answer;
    try {
      var d = await ask(context(before) + (earlier ? "\nEARLIER:\n" + earlier : "") + (errs ? "\nPREVIEW ERRORS:\n" + errs : "") + "\n\nREQUEST: " + q);
      if (d.error) answer = d.error;
      else {
        var cost = d.cost || 1, last = "", r = apply(String(d.reply), before), done = r.done, note = r.text;
        var fx = expose(r.files); r.files = fx.files; done = done.concat(fx.done, safeStore(r.files));
        var t = done.length ? await test(r.files) : null, failed = r.bad;
        var problems = failed.concat(check(r.files), t ? t.bad : []);
        for (var round = 0; round < 2 && problems.length && (done.length || failed.length) && problems.join() !== last; round++) {
          last = problems.join();
          var broken = names().filter(function (n) { return failed.some(function (x) { return x.indexOf(n + " (") === 0; }); });
          chat[chat.length - 1][1] = "Testing and fixing problems..."; log();
          var d2 = await ask(context(r.files) + "\n\nREQUEST: " + q + "\nFix only these problems and create any missing or unfinished files. If an edit failed, rewrite that whole file with @@FILE.\n" + problems.join("\n") + (broken.length ? "\nYour edit to " + broken.join(", ") + " failed. Send the COMPLETE new " + broken.join(", ") + " with @@FILE. Do not use @@EDIT for it." : ""), true);
          if (d2.error) break;
          var r2 = apply(String(d2.reply), r.files), fx2 = expose(r2.files);
          r.files = fx2.files; done = done.concat(r2.done, fx2.done, safeStore(r.files));
          failed = failed.filter(function (x) { return !r2.done.some(function (y) { return y.indexOf(x.split(" ")[0]) > -1; }); }).concat(r2.bad);
          t = await test(r.files);
          problems = failed.concat(check(r.files), t.bad);
        }
        if (t && !problems.length) note += "\n\nPreview test: " + t.pages + " page(s) loaded and " + t.n + " button(s) clicked with no errors. Please still check that each does what you want.";
        if (problems.length) note = "⚠️ This project is NOT working properly yet. See the list below.";
        /* keep anything you typed while Nesty was working */
        var clash = Object.keys(r.files).filter(function (n) { return r.files[n] !== before[n] && p.files[n] !== before[n]; });
        if (clash.length) { done = []; problems = ["You edited " + clash.join(", ") + " while waiting, so nothing was changed. Send again."]; }
        else if (done.length) { undo = { p: p, files: Object.assign({}, p.files) }; p.files = r.files; save(); }
        var status = [done.length ? done.filter(function (x, i) { return done.indexOf(x) === i; }).join("\n") : "No files were changed.", problems.length ? "Still not fixed:\n" + problems.filter(function (x, i) { return problems.indexOf(x) === i; }).join("\n") : "", "Used " + cost + (cost > 1 ? " messages." : " message.") + " Repair tries are free."].filter(Boolean).join("\n\n");
        if (!/^[\x00-\x7F]*$/.test(q) || /\b(je|le|la|une|des|bonjour|por|una|el|na|ya|wa|kwa|habari|ich|und|der)\b/i.test(q)) status = await inLang(q, status);
        answer = [note, status].filter(Boolean).join("\n\n");
      }
    } catch (e) { answer = "Network problem. Please try again."; }
    busy = false;
    if (proj() !== p) return;
    chat[chat.length - 1] = ["Nesty", answer];
    if (!cur) cur = names()[0];
    draw();
    if (window.innerWidth >= 900) run();
  }

  var A = {
    close: function () { save(); root.style.display = "none"; el("csFrame").srcdoc = ""; },
    tab: function (b) { tab(b.getAttribute("data-t")); },
    open: function (b) { cur = b.getAttribute("data-f"); draw(); tab("code"); },
    newP: function () { var n = askName("Project name", "", st.projects); if (!n) return; st.projects[n] = { files: starter() }; st.active = n; cur = "index.html"; chat = []; save(); draw(); },
    renP: function () { var n = askName("New project name", st.active, st.projects); if (!n) return; st.projects[n] = proj(); delete st.projects[st.active]; st.active = n; save(); draw(); },
    delP: function () { if (!confirm("Delete the project " + st.active + " and all its files?")) return; delete st.projects[st.active]; if (!Object.keys(st.projects).length) st.projects["My website"] = { files: starter() }; st.active = Object.keys(st.projects)[0]; cur = names()[0]; chat = []; save(); draw(); },
    newF: function () { var n = askName("File name, for example about.html or js/menu.js", "", proj().files); if (!n) return; proj().files[n] = ""; cur = n; save(); draw(); tab("code"); },
    renF: function () { if (!cur) return; var n = askName("New file name", cur, proj().files); if (!n) return; proj().files[n] = proj().files[cur]; delete proj().files[cur]; cur = n; save(); draw(); },
    delF: function () { if (!cur || !confirm("Delete " + cur + "?")) return; delete proj().files[cur]; cur = names()[0]; save(); draw(); },
    save: function () { save(); say("Saved on this device"); },
    copy: function (b) { if (cur) copyText(proj().files[cur], b); },
    down: function () { if (cur) downloadCode(proj().files[cur], "", cur); },
    zip: function () { downloadZip(names().map(function (n) { return { name: n, code: proj().files[n] }; })); },
    run: run,
    phone: function () { el("csFrame").className = "phone"; },
    wide: function () { el("csFrame").className = ""; },
    send: send,
    test: async function () {
      if (busy) return;
      busy = true; say("Testing...");
      var t = await test(Object.assign({}, proj().files));
      busy = false; tab("preview");
      el("csErr").textContent = t.bad.length ? t.bad.map(function (x) { return "Error: " + x; }).join("\n") + "\nOpen Ask Nesty and tap Fix preview errors." : t.pages ? t.n + " button(s) clicked, no errors." : "No .html page to test.";
    },
    fix: function () {
      if (!el("csErr").textContent) return say("No preview errors. Open Preview, tap your buttons, then try again.");
      el("csAsk").value = "Fix the preview errors. Find the real cause."; send();
    },
    undo: function () { if (busy || !undo || undo.p !== proj()) return say("Nothing to undo."); proj().files = undo.files; undo = null; if (proj().files[cur] === undefined) cur = names()[0]; save(); draw(); say("Last change undone"); }
  };
  window.openCodeStudio = function () { build(); load(); root.style.display = "flex"; draw(); tab(window.innerWidth >= 900 ? "ai" : "code"); if (window.innerWidth >= 900) run(); };
})();
