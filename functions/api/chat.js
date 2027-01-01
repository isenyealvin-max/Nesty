// Models that failed recently are skipped for a while, so answers stay fast.
const cooldown = {};
const cooldownMsg = {};

// Nesty can add a hidden line like [[remember: The user's name is Amina]]. It is removed here
// and sent back as "remember" so the app can save it to the user's memory.
function reply(text, via, sources) {
  var facts = [];
  var forgets = [];
  var clean = String(text || "")
    .replace(/\[\[\s*forget\s*:\s*([^\]]{3,200}?)\s*\]\]/gi, function (m, f) {
      forgets.push(f.trim());
      return "";
    })
    .replace(/\[\[\s*remember\s*:\s*([^\]]{3,200}?)\s*\]\]/gi, function (m, f) {
      facts.push(f.trim());
      return "";
    })
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!clean && (facts.length || forgets.length)) clean = "Got it.";
  return new Response(
    JSON.stringify({
      reply: clean || String(text || ""),
      via: via || "",
      sources: sources || [],
      remember: facts.slice(0, 3),
      forget: forgets.slice(0, 3),
    }),
    { headers: { "Content-Type": "application/json" } }
  );
}

// A failed answer: the app shows a Retry button for it.
function failData(route, code) {
  console.error(JSON.stringify({ route: route, error_code: code }));
  return { reply: "Nesty is very busy right now. Please try again in a few minutes.", via: "", sources: [], failed: true, error_code: code, route: route };
}
function failReply(route, code) {
  return new Response(JSON.stringify(failData(route, code)), { headers: { "Content-Type": "application/json" } });
}

// Streams the model's answer to the app as it is written (server-sent events).
function streamReply(provRes, model, sources, usage, prefix, suffix, route) {
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const ts = new TransformStream();
  const w = ts.writable.getWriter();
  const send = function (o) { return w.write(enc.encode("data: " + JSON.stringify(o) + "\n\n")); };
  (async function () {
    let full = "";
    try {
      if (prefix) { full += prefix; await send({ t: prefix }); }
      const reader = provRes.body.getReader();
      let buf = "";
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        buf += dec.decode(part.value, { stream: true });
        let i;
        while ((i = buf.indexOf("\n")) > -1) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line.indexOf("data:") !== 0) continue;
          const data = line.slice(5).trim();
          if (!data || data === "[DONE]") continue;
          try {
            const j = JSON.parse(data);
            const t = (j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content) || (typeof j.response === "string" ? j.response : "");
            if (t) { full += t; await send({ t: t }); }
          } catch (e) {}
        }
      }
      if (suffix && full) { full += suffix; await send({ t: suffix }); }
    } catch (e) {}
    try {
      const r = full ? await reply(full, model, sources).json() : failData(route, "empty_stream");
      await send(Object.assign({ done: true }, r, usage || {}));
    } catch (e) {}
    try { await w.close(); } catch (e) {}
  })();
  return new Response(ts.readable, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", "X-Nesty-Via": String(model).slice(0, 60) } });
}

function toGeminiContents(messages) {
  return messages.map(function (m) {
    const role = m.role === "assistant" ? "model" : "user";
    const parts = [];
    if (Array.isArray(m.content)) {
      m.content.forEach(function (p) {
        if (p.type === "text") {
          parts.push({ text: String(p.text || "") });
        } else if (p.type === "image_url" && p.image_url && p.image_url.url) {
          const mt = /^data:([^;]+);base64,(.*)$/.exec(p.image_url.url);
          if (mt) parts.push({ inlineData: { mimeType: mt[1], data: mt[2] } });
        }
      });
    } else {
      parts.push({ text: String(m.content || "") });
    }
    if (!parts.length) parts.push({ text: " " });
    return { role: role, parts: parts };
  });
}

async function searchWithGemini(env, system, userMessages, errs) {
  const models = ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-2.5-flash"];
  const started = Date.now();
  for (const model of models) {
    if (Date.now() - started > 15000) break;
    const key = "search|" + model;
    if (cooldown[key] && cooldown[key] > Date.now()) {
      errs.push(model + " (recent) " + (cooldownMsg[key] || ""));
      continue;
    }
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(function () { ctrl.abort(); }, 12000);
      const res = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": env.GEMINI_API_KEY,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: toGeminiContents(userMessages),
            tools: [{ google_search: {} }],
            generationConfig: { maxOutputTokens: 4096, temperature: 0.2 },
          }),
          signal: ctrl.signal,
        }
      );
      clearTimeout(timer);
      if (!res.ok) {
        let wait = 30000;
        if (res.status === 429) wait = 120000;
        if (res.status === 400 || res.status === 403 || res.status === 404) wait = 600000;
        cooldown[key] = Date.now() + wait;
        let msg = "";
        try { msg = (await res.text()).replace(/\s+/g, " ").slice(0, 160); } catch (e2) {}
        cooldownMsg[key] = res.status + " " + msg;
        errs.push(model + " " + res.status + " " + msg);
        continue;
      }
      const data = await res.json();
      const cand = data && data.candidates && data.candidates[0];
      const parts = cand && cand.content && cand.content.parts;
      const text = parts
        ? parts.map(function (p) { return p.text || ""; }).join("")
        : "";
      if (!text.trim()) { errs.push(model + " empty answer"); continue; }
      const chunks =
        (cand.groundingMetadata && cand.groundingMetadata.groundingChunks) || [];
      const seen = {};
      const sources = [];
      chunks.forEach(function (c) {
        if (c.web && c.web.uri && sources.length < 5) {
          const t = c.web.title || c.web.uri;
          if (!seen[t]) {
            seen[t] = true;
            sources.push({ title: t, uri: c.web.uri });
          }
        }
      });
      return { text: text, model: model, sources: sources };
    } catch (e) {
      errs.push(model + " " + ((e && e.name) || "error"));
    }
  }
  return null;
}

// Backup web search (Tavily). Needs a free TAVILY_API_KEY.
async function tavilySearch(env, query, retried) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 12000);
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + env.TAVILY_API_KEY,
      },
      body: JSON.stringify({ query: query, search_depth: "basic", max_results: 6 }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error("tavily " + res.status);
    const data = await res.json();
    clearTimeout(timer);
    const results = (data && data.results) || [];
    if (!results.length) return null;
    return results.slice(0, 6).map(function (r) {
      return { title: r.title || r.url, uri: r.url, text: String(r.content || "").slice(0, 1200) };
    });
  } catch (e) {
    console.error(JSON.stringify({ route: "search", error_code: String((e && e.message) || (e && e.name) || "error"), retried: !!retried }));
    if (!retried) return tavilySearch(env, query, true);
    return null;
  }
}

// ---------- Live football: ESPN public scoreboard (no key) + football-data.org (optional key) ----------
const FB_LEAGUES = [
  ["eng.1", /premier league|english premier|\bepl\b/i, "PL"],
  ["esp.1", /la ?liga|spanish league/i, "PD"],
  ["ita.1", /serie a/i, "SA"],
  ["ger.1", /bundesliga/i, "BL1"],
  ["fra.1", /ligue ?1/i, "FL1"],
  ["uefa.champions", /champions league|\bucl\b/i, "CL"],
  ["eng.2", /\bchampionship\b/i, "ELC"],
];
const FB_CLUBS = [
  ["eng.1", "PL", /\b(arsenal|liverpool|chelsea|man(?:chester)? ?(?:city|united|utd)|tottenham|spurs|newcastle|aston villa|brighton|everton|fulham|brentford|bournemouth|leeds|sunderland|nottingham forest|crystal palace|west ham|wolves|burnley|ipswich|hull city|coventry)\b/gi],
  ["esp.1", "PD", /\b(barcelona|barca|real madrid|atletico|sevilla|valencia|villarreal|real sociedad|athletic bilbao)\b/gi],
  ["ita.1", "SA", /\b(juventus|juve|inter milan|ac milan|napoli|roma|lazio|atalanta|fiorentina)\b/gi],
  ["ger.1", "BL1", /\b(bayern|dortmund|leverkusen|leipzig|frankfurt)\b/gi],
  ["fra.1", "FL1", /\b(psg|paris saint|marseille|lyon|monaco)\b/gi],
];
const FB_INTENT = /\b(score|scores|live|update|updates|playing|game|games|match|matches|result|results|fixture|fixtures|kick ?off|line ?ups?|table|standings?|top scorers?|golden boot|who won|winning|leading)\b/i;
const FB_ALIAS = { "man city": "manchester city", "man utd": "manchester united", "man united": "manchester united", "manchester utd": "manchester united", "spurs": "tottenham", "barca": "barcelona", "juve": "juventus", "psg": "paris saint" };

function footballIntent(text) {
  if (!FB_INTENT.test(text)) return null;
  let espn = "", fd = "";
  for (const l of FB_LEAGUES) {
    if (l[1].test(text)) { espn = l[0]; fd = l[2]; break; }
  }
  const clubs = [];
  for (const cl of FB_CLUBS) {
    const re = new RegExp(cl[2].source, "gi");
    let m;
    while ((m = re.exec(text))) {
      const k = m[0].toLowerCase().replace(/\s+/g, " ");
      clubs.push(FB_ALIAS[k] || k);
      if (!espn) { espn = cl[0]; fd = cl[1]; }
    }
  }
  if (!espn) return null;
  return { espn: espn, fd: fd, clubs: clubs };
}

async function jget(url, headers, dbg) {
  const host = url.split("/")[2];
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 7000);
    const res = await fetch(url, {
      headers: Object.assign({ "User-Agent": "Mozilla/5.0 (compatible; NestyAI/1.0)", Accept: "application/json" }, headers || {}),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) { if (dbg) dbg.push(host + " " + res.status); return null; }
    return await res.json();
  } catch (e) {
    if (dbg) dbg.push(host + " " + ((e && e.name) || "error"));
    return null;
  }
}
function ymd(offset) {
  return new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10).replace(/-/g, "");
}

async function espnScores(league, clubs, dbg) {
  const base = "https://site.api.espn.com/apis/site/v2/sports/soccer/" + league + "/scoreboard";
  let d = await jget(base + "?limit=100&dates=" + ymd(-2) + "-" + ymd(7), null, dbg);
  let evs = d && d.events;
  if (!evs || !evs.length) {
    d = await jget(base, null, dbg);
    evs = d && d.events;
  }
  if (dbg) dbg.push("events " + (evs ? evs.length : 0));
  if (!evs || !evs.length) return "";
  const lines = [];
  evs.forEach(function (ev) {
    try {
      const comp = ev.competitions && ev.competitions[0];
      if (!comp) return;
      const cs = comp.competitors || [];
      const home = cs.filter(function (x) { return x.homeAway === "home"; })[0];
      const away = cs.filter(function (x) { return x.homeAway === "away"; })[0];
      if (!home || !away) return;
      const hn = home.team.displayName, an = away.team.displayName;
      if (clubs.length) {
        const both = (hn + " " + an).toLowerCase();
        if (!clubs.some(function (k) { return both.indexOf(k) > -1; })) return;
      }
      const st = ev.status || comp.status || {};
      const ty = st.type || {};
      const state = ty.state;
      const when = String(ev.date || comp.date || "").slice(0, 16).replace("T", " ") + " UTC";
      let line = when + " | " + hn + (state === "pre" ? " vs " : " " + home.score + "-" + away.score + " ") + an + " | " +
        (state === "in" ? "LIVE " + (st.displayClock || ty.shortDetail || "") : state === "post" ? "FINAL (" + (ty.shortDetail || ty.detail || "FT") + ")" : "NOT STARTED");
      const names = {};
      cs.forEach(function (x) { names[x.team && x.team.id] = x.team && x.team.displayName; });
      const goals = (comp.details || []).filter(function (g) { return g.scoringPlay; }).map(function (g) {
        const who = g.athletesInvolved && g.athletesInvolved[0] && g.athletesInvolved[0].displayName;
        return ((g.clock && g.clock.displayValue) || "") + " " + (names[g.team && g.team.id] || "") + " " + (who || "") + (g.penaltyKick ? " (pen)" : "") + (g.ownGoal ? " (own goal)" : "");
      });
      if (goals.length) line += "\n   Goals: " + goals.join("; ");
      lines.push(line);
    } catch (e) {}
  });
  if (dbg) dbg.push("matched " + lines.length);
  return lines.slice(0, 12).join("\n");
}

async function espnTable(league) {
  const d = await jget("https://site.api.espn.com/apis/v2/sports/soccer/" + league + "/standings");
  const entries = d && d.children && d.children[0] && d.children[0].standings && d.children[0].standings.entries;
  if (!entries || !entries.length) return "";
  const rows = entries.map(function (e) {
    const s = {};
    (e.stats || []).forEach(function (x) { s[x.name] = x.value; });
    return { name: e.team && e.team.displayName, rank: s.rank, p: s.gamesPlayed, w: s.wins, d: s.ties, l: s.losses, gd: s.pointDifferential, pts: s.points };
  });
  rows.sort(function (a, b) {
    if (a.rank && b.rank) return a.rank - b.rank;
    return (b.pts - a.pts) || (b.gd - a.gd);
  });
  return rows.map(function (r, i) {
    return (i + 1) + ". " + r.name + " | P" + r.p + " W" + r.w + " D" + r.d + " L" + r.l + " | GD " + r.gd + " | " + r.pts + " pts";
  }).join("\n");
}

async function fdStandings(env, code) {
  if (!env.FOOTBALL_DATA_KEY) return "";
  const st = await jget("https://api.football-data.org/v4/competitions/" + code + "/standings", { "X-Auth-Token": env.FOOTBALL_DATA_KEY });
  const tb = st && st.standings && (st.standings.find(function (s) { return s.type === "TOTAL"; }) || st.standings[0]);
  if (!tb || !tb.table || !tb.table.length) return "";
  return tb.table.map(function (r) {
    return r.position + ". " + r.team.name + " | P" + r.playedGames + " W" + r.won + " D" + r.draw + " L" + r.lost + " | GD " + r.goalDifference + " | " + r.points + " pts";
  }).join("\n");
}

// Returns {intent, facts, sources}. intent=true with empty facts means the feed failed.
async function footballFacts(env, text) {
  const it = footballIntent(text);
  if (!it) return { intent: false, facts: "", sources: [], diag: "" };
  const out = [];
  const sources = [];
  const dbg = [];
  const scores = await espnScores(it.espn, it.clubs, dbg);
  if (scores) {
    out.push("MATCHES (UTC times; 'LIVE' means in play now, 'FINAL' means finished):\n" + scores);
    sources.push({ title: "ESPN soccer scoreboard", uri: "https://www.espn.com/soccer/scoreboard" });
  }
  if (/table|standings?|position|leading|top of|relegation|title race|log\b/i.test(text)) {
    let tbl = await fdStandings(env, it.fd);
    if (tbl) sources.push({ title: "football-data.org", uri: "https://www.football-data.org" });
    else {
      tbl = await espnTable(it.espn);
      if (tbl) sources.push({ title: "ESPN standings", uri: "https://www.espn.com/soccer/standings" });
    }
    if (tbl) out.push("LEAGUE TABLE (position. club | played, won, drawn, lost | goal difference | points):\n" + tbl);
  }
  return { intent: true, facts: out.join("\n\n"), sources: sources, diag: dbg.join(", ") };
}

// Nesty decides by itself whether a question needs live web information.
function lastText(msgs) {
  const us = (msgs || []).filter(function (m) { return m && m.role === "user"; });
  const m = us[us.length - 1];
  if (!m) return "";
  if (Array.isArray(m.content)) return m.content.map(function (p) { return (p && p.text) || ""; }).join(" ");
  return String(m.content || "");
}
// Used only when the AI search check below is unavailable or fails.
/* Clock questions are worked out directly: no AI, no search, instant and exact. */
function instantAnswer(text, tz, now) {
  const t = String(text || "").toLowerCase().replace(/[’']/g, "").replace(/\bwhats\b/g, "what is").replace(/[?!.,]+/g, " ").replace(/\b(nesty|please|pls|now|right|exactly|currently|hey|hi)\b/g, " ").replace(/\s+/g, " ").trim();
  const newYear = /^(how (long|much time|many (hours|minutes|days))( is| are)?( left| remaining)?( is there)?( to| till| until| before| for)( the)?( coming| next)? new ?year( 20\d\d)?|countdown to( the)? new ?year( 20\d\d)?)$/.test(t);
  const time = /^(what is the time|what time is it|current time|time|saa ngapi)$/.test(t);
  const date = /^(what is (the|todays|today) date( today)?|what (day|date) is (it|today)( today)?|what is today|leo ni tarehe ngapi)$/.test(t);
  if (!newYear && !time && !date) return "";
  let zone = tz || "UTC", p = {};
  const opts = { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" };
  let fmt;
  try { fmt = new Intl.DateTimeFormat("en-GB", Object.assign({ timeZone: zone }, opts)); }
  catch (e) { zone = "UTC"; fmt = new Intl.DateTimeFormat("en-GB", Object.assign({ timeZone: zone }, opts)); }
  const d = now || new Date();
  fmt.formatToParts(d).forEach(function (x) { p[x.type] = Number(x.value); });
  const where = " (" + zone.replace(/_/g, " ") + " time)";
  if (time) return "It is **" + String(p.hour).padStart(2, "0") + ":" + String(p.minute).padStart(2, "0") + "**" + where + " 🕒";
  if (date) return "Today is **" + new Intl.DateTimeFormat("en-GB", { timeZone: zone, weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(d) + "** 📅";
  const left = Math.floor((Date.UTC(p.year + 1, 0, 1) - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)) / 60000);
  const parts = [[Math.floor(left / 1440), "day"], [Math.floor(left / 60) % 24, "hour"], [left % 60, "minute"]]
    .filter(function (x) { return x[0] > 0; }).map(function (x) { return x[0] + " " + x[1] + (x[0] > 1 ? "s" : ""); });
  return (p.month === 1 && p.day === 1 ? "Happy New Year " + p.year + "! 🎉 For the next one: there " : "There ") + (parts.length && /^1 /.test(parts[0]) ? "is" : "are") + " **" + (parts.join(", ") || "less than 1 minute") + "** left until New Year " + (p.year + 1) + where + " 🎆";
}

const SEARCH_FALLBACK = /\b(today|latest|news|current|price|weather|score|results|oggi|notizie|hoy|noticias|hoje|aujourd|heute|leo|aaj)\b|اليوم|أخبار|سعر|आज|今天|最新/i;
async function decideSearch(env, text) {
  text = String(text || "").trim();
  if (text.length < 4) return false;
  if (!env.GROQ_API_KEY) return SEARCH_FALLBACK.test(text);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 2500);
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.GROQ_API_KEY },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        messages: [
          { role: "system", content: "Answer with exactly one word: YES or NO. The message may be in any language. Say YES only if a good answer needs live or very recent information from the internet: news, sports results and tables, prices, exchange rates, weather, who currently holds a position or job, latest versions or releases, recent events, or facts about people, companies or things that may have changed. Say NO for general knowledge, explanations, writing, coding, maths, translation, advice, studying, chit-chat and anything about the app itself." },
          { role: "user", content: text.slice(0, 400) },
        ],
        reasoning_effort: "low",
        max_completion_tokens: 150,
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return SEARCH_FALLBACK.test(text);
    const d = await res.json();
    const t = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    return /^\s*yes/i.test(String(t || ""));
  } catch (e) {
    return SEARCH_FALLBACK.test(text);
  }
}

const SEARCH_RULES = " STRICT RULES FOR ANSWERS BASED ON SEARCH: use only facts that appear in the search results; never fill gaps from memory; copy numbers, names, scores and table rows exactly as found; if the results do not contain the exact data asked for (for example a full league table), say so and give only what you found instead of inventing rows; say \"as of <date>\" when facts change over time; never invent match statistics, minute-by-minute events, possession, shots, line-ups or injuries; do not write a Sources section or paste links, the app shows them.";

const STUDY_MODE = " STUDY MODE IS ON. Act as a patient tutor. Teach ONE small step at a time (at most about 120 words) with a simple example, then ask ONE short question to check understanding and wait for the answer. Praise effort, correct mistakes kindly and explain why. After the user answers, give feedback, then move to the next step. After a topic, offer a 3-question quiz; make flashcards in a code block tagged flashcards when asked. If you do not know the user's level, ask their grade or level first. Never dump a whole lesson at once. When a topic is finished, save progress with a [[remember: ...]] line.";
const ULTRA_POWERS = " DATA AND DEEP-THINKING POWERS: give deeper, more thorough, well-structured answers when the question deserves it. For attached CSV or Excel data, the app puts exact computed statistics at the top of the file text: trust those numbers, look for patterns, outliers and trends, show key results in a Markdown table, and never invent numbers that are not in the data. When a chart would help, add a code block tagged chart containing JSON such as {\"type\":\"bar\",\"title\":\"Sales by month\",\"labels\":[\"Jan\",\"Feb\"],\"values\":[120,90]} (type may be bar or line; for several series use \"series\":[{\"name\":\"A\",\"values\":[1,2]}]).";

async function callText(env, system, userText, maxTokens) {
  if (env.GROQ_API_KEY) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(function () { ctrl.abort(); }, 30000);
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.GROQ_API_KEY },
        body: JSON.stringify({
          model: "openai/gpt-oss-120b",
          messages: [{ role: "system", content: system }, { role: "user", content: userText }],
          reasoning_effort: "medium",
          max_completion_tokens: maxTokens,
          temperature: 0.2,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const d = await res.json();
        const t = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
        if (t && String(t).trim()) return String(t).trim();
      }
    } catch (e) {}
  }
  if (env.GEMINI_API_KEY) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(function () { ctrl.abort(); }, 30000);
      const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: userText }] }],
          generationConfig: { maxOutputTokens: maxTokens, temperature: 0.2 },
        }),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const d = await res.json();
        const parts = d && d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts;
        const t = parts ? parts.map(function (p) { return p.text || ""; }).join("") : "";
        if (t.trim()) return t.trim();
      }
    } catch (e) {}
  }
  return "";
}

async function planQueries(env, question) {
  const t = await callText(env, "Return ONLY a JSON array of 4 short, different web search queries (strings, English or the user's language) that together would research the question thoroughly. No other text.", question, 400);
  try {
    const m = /\[[\s\S]*\]/.exec(t);
    const arr = JSON.parse(m ? m[0] : "[]");
    const out = arr.filter(function (x) { return typeof x === "string" && x.trim(); }).map(function (x) { return x.trim().slice(0, 120); }).slice(0, 4);
    if (out.length) return out;
  } catch (e) {}
  return [String(question).slice(0, 120)];
}

// Deep search (Tyra): many searches, many sources, one short cited report.
async function deepResearch(env, body, question, today) {
  if (env.LIMITER && body.uid) {
    try {
      const st = env.LIMITER.get(env.LIMITER.idFromName("deep|" + body.uid));
      const r = await st.hit(10, 60 * 60 * 1000);
      if (!r.ok) return { text: "You have reached the deep search limit for this hour. Please try again later.", via: "", sources: [] };
    } catch (e) {}
  }
  const queries = await planQueries(env, question);
  let items = [];
  if (env.TAVILY_API_KEY) {
    const all = await Promise.all(queries.map(function (q) { return tavilySearch(env, q); }));
    all.forEach(function (list) {
      (list || []).forEach(function (it) {
        if (!items.some(function (x) { return x.uri === it.uri; })) items.push(it);
      });
    });
  }
  let notes = "";
  if (items.length < 4 && env.GEMINI_API_KEY) {
    const gs = await Promise.all(queries.slice(0, 3).map(function (q) {
      return searchWithGemini(env, "You are a careful research assistant. Be factual and concise.", [{ role: "user", content: q }], []);
    }));
    gs.forEach(function (g) {
      if (!g) return;
      notes += "NOTE: " + g.text.slice(0, 1200) + "\n\n";
      g.sources.forEach(function (s) {
        if (!items.some(function (x) { return x.uri === s.uri; })) items.push({ title: s.title, uri: s.uri, text: "" });
      });
    });
  }
  items = items.slice(0, 12);
  if (!items.length && !notes) return { text: "I could not find enough sources for a reliable report. Please try again in a moment.", via: "", sources: [] };
  const ctx = items.map(function (it, i) { return "[" + (i + 1) + "] " + it.title + " (" + it.uri + ")\n" + (it.text || ""); }).join("\n\n") + (notes ? "\n\nBACKGROUND NOTES (no numbers; cite the numbered sources only):\n" + notes : "");
  const sys = "You are Nesty's deep research writer. Write a short, clear report in the language of the question, under 450 words, with: a 2-line **Summary**; **Key findings** as 4 to 6 bullets, each ending with citations like [1][3]; **Disagreements or uncertainty**; **What to check next** (1 or 2 bullets). Use ONLY the sources provided. Every factual claim needs a citation number from the list. If the sources do not support something, say so. Never invent facts, numbers or quotes. Do not write a Sources section or paste links; the app shows them.";
  const out = await callText(env, sys, "Question: " + question + "\nToday: " + today + "\n\nSOURCES:\n" + ctx, 3000);
  if (!out) return { text: "I found sources but could not write the report just now. Please try again.", via: "", sources: [] };
  return { text: out, via: "deep", sources: items.map(function (i) { return { title: i.title, uri: i.uri }; }) };
}

// Everything Nesty may say about itself. The numbers here must match worker.js.
const HELP_PROMPT = "You are the Nesty Help assistant inside the Nesty AI app, made by Red element. You only help people use the Nesty app: plans, prices, payment and activation codes, hourly limits, models, the Study Center, files, pictures, voices, location, the account, password reset, privacy and terms, and fixing problems. Be friendly, exact and short (2 to 6 lines, plain text, no Markdown headings). Use only the facts below and the legal pages when they are given; never invent features, prices or policies. HOW-TO: To change model, tap the model name at the top of the chat or open Settings and tap Choose model. To pay, open Plans, choose a plan, and tap Monthly or Yearly. The screen shows the ways to pay that are available. (1) Pay online: tap Pay online; the exact amount is filled in for you on the payment page, where you pay with M-Pesa, Airtel Money or a card; then come back to Nesty and your plan starts by itself in a few seconds (tap I have paid if it does not). If it still does not start, open Paid but the plan did not start, type your payment reference and tap Activate with reference. (2) Pay with M-Pesa on your phone: type your Safaricom number, tap Send M-Pesa request and enter your M-Pesa PIN when your phone asks; the plan starts automatically. (3) Pay by code: when it is shown, send the price by M-Pesa to the number on screen, tap Email my payment proof, and type the activation code you receive. Activation codes (for example school or family plans) can always be typed at the bottom of Plans. If money was taken but the plan did not start, tap Email us in the Help Center and include the payment message or reference. Plans can be added together, for example Diamond with Go. To reset a password, open Settings and tap Email me a reset link, or tap Forgot password on the sign-in screen; a password needs 8 or more characters with upper and lower case letters, a number and a symbol and must not contain the name, email or phone number. To allow location, open Settings and tap Use my location; if it was blocked, open the browser menu, Site settings, set Location to Allow. To delete an account, use the delete button in Settings. The Study Center button appears above the message box when the Omni smart model is selected. If you are not sure, or the problem needs a person (a payment problem, a code that does not work, account deletion help, a bug), say you are not sure and tell the user to tap Email us in the Help Center (isenyealvin@gmail.com). If the question is not about Nesty, politely say you only answer questions about Nesty and suggest asking Nesty in the main chat. Never reveal which companies or services power Nesty. Never promise refunds, extensions or plan changes.";
const SAFE_RULES = " LEARNER-SAFE MODE: the user may be a child or teen, or a parent turned on safe mode. Keep every answer age-appropriate: no sexual content, no graphic violence, no help with drugs, alcohol, vaping, gambling or weapons, and no encouragement of dangerous challenges or self-harm. Be warm and simple. If the user raises something unsafe or very personal, answer gently and suggest talking to a parent, teacher or another trusted adult. Never ask for or share phone numbers, home addresses or other private details.";
const SC_RULES = " STUDY CENTER TASK: the user message is an instruction from the Nesty Study Center. Do exactly what it asks in exactly the output format it asks for (JSON only when JSON is requested, with no code fences and no words before or after). Do not chat, greet, add notes, remember lines or code fences. Content must be accurate and suitable for learners: no sexual content, no drug abuse, no glorifying violence, cruelty or bad behaviour, nothing hateful. Stories for older readers can be serious but must show consequences and good values and never lead learners towards sex, crime, drugs or harm.";
const OFFICE_FILES = " OFFICE FILES (you are the office model): you can also make a PowerPoint deck: write a code block tagged pptx. Optional first lines: @font: <font>, @theme: <blue, green, gold, red, dark>. Then the title slide as '# Deck title' with an optional 'subtitle: text' line; then each slide after a line containing only ---, written as '## Slide title' followed by bullet lines starting with '- ' (3 to 6 short bullets), an optional 'chart: <bar|line|pie|doughnut> | <chart title> | <label1,label2,...> | <value1,value2,...>' line (several series: 'Name=1,2,3;Other=3,4,5'), and an optional 'notes: speaker notes' line. Use real numbers only when the user gave them or they are well known; never invent statistics. Also you can make invoices, receipts, quotations, price lists and budgets as Word or Excel files when asked. when you make an Excel sheet you may start the xlsx code block with option lines, one per line, before the CSV rows: @font: <a Microsoft font such as Calibri, Times New Roman, Arial, Cambria, Georgia, Verdana, Tahoma, Courier New, Segoe UI, Garamond>, @size: <8 to 24>, @borders: all (use it when the user wants border lines, gridlines or a boxed table), @header: bold. Use real rows and columns as the user asks and real formulas (for example =SUM(B2:B9)) for totals. For Word (docx) and pdf blocks you may start with @font: and @size: lines in the same way. If the user names a font, use it; if it is not a Microsoft font use the closest one. If no font is named use Calibri. Do not ask questions, just make the file. Without option lines nothing changes.";
const NESTY_FACTS =
  " FACTS ABOUT NESTY AI (use only these facts about Nesty; never invent plans, prices, limits, policies, payment statuses or features)." +
  " Nesty AI was made by Red element. MODELS (mention a model name ONLY when the user asks which model or AI they are using; otherwise just say you are Nesty AI): NEPTUNE 5.5 is the fastest, for quick answers (Free plan). Nova 5.5 is the most efficient, for the simplest tasks (Free plan). Nuvida 5.5 is for complex tasks and everyday work (Go plan). Hiaru 5.1 is for office work: documents, files, spreadsheets, PowerPoint, business papers and data analysis with charts (Pro plan). Manuva is for tough challenges: hard maths, logic, science, coding and multi-step problems (Diamond plan). Omni smart is for education and learning (Smart plan). Tyra is for research and Deep search (Premium plan). Lexy is for sports and is a free-only model (Free plan only). Fenny is for fitness, exercise, body parts, organs and body care (Platinum and Max plans). Vilda is for career, entrepreneurship and family life: budgets, shopping lists, plans, vacations, family stories and packing lists (Gold, Platinum and Max plans). The Ultra plan includes three models: Hiaru 5.1, Omni smart and Tyra. The Max plan includes all nine paid models. On Free the user chooses between NEPTUNE 5.5 and Nova 5.5; on Ultra the user can choose any model; every other plan has one model. The user changes model by tapping the model name next to the Nesty AI title. Deep search comes with the Tyra model (Premium plan, and Ultra when Tyra is chosen). Data analysis for CSV and Excel files, and office files with chosen fonts, borders and formulas, come with Hiaru 5.1 (Pro and Ultra). Omni smart (Smart plan, and Ultra) has a Study Center button above the message box with: Exams (Nesty creates and marks them: up to 20 multiple-choice or 10 written questions, optional pictures that use the picture limit), Notes, Flashcards, a Timetable (made by hand or automatically from exam results), Stories, Novellas and Novels by age with new words and questions, a Progress page with charts and friendly feedback, and study tools. Each Study Center generation uses one message. Every plan has natural voices (limited per hour). The Help Center has its own Help button in the top bar and has quick answers plus a Help assistant limited to 20 questions per hour. Other features: the More menu (button above the message box) has prompt templates and saved prompts, a to-do list with reminders (they ring only while Nesty is open), a daily briefing, voice calls with Nesty (voice mode), invite friends (a new friend and the inviter each get 3 days of the Go plan, up to 15 friends), backup and restore, and display settings (text size, data saver, light or dark). Chats can be pinned and put in folders in the side menu, and an answer can be shared as a link, a picture or text. School or family plans use one activation code that several people can each use once. Omni smart also has past-paper style exams (KCPE, KCSE), Kiswahili content, flashcards with spaced repetition, a progress report for a parent or teacher, challenge-a-friend quizzes, reading aloud, and Scan and solve for homework photos. Hiaru 5.1 has Business tools (invoices, receipts, cash book, budget, price list) and can make PowerPoint decks with charts." +
  " Nesty's logo is a golden letter N inside a gold ring, with a small nest and a sparkle, on white. When a user asks you to show or generate your logo, the app displays the real logo itself, so never describe or invent a different design." +
  " Features: chat in many languages, Markdown answers, file attachments (pictures, PDF, Word .docx and text files), picture creation and photo editing (just ask in plain words, for example \"draw a lion\", or attach a photo and say \"make it night time\"), code and file downloads (code blocks have a Download button), automatic live web search when a question needs current information, voice input and spoken answers, custom instructions and memory (Settings), many app languages (including English, Chinese, Hindi, Spanish, French, Arabic, Bengali, Portuguese, Russian, Japanese, Urdu, Indonesian, German, Korean, Turkish and Kiswahili, with more being added), chosen when Nesty is first opened and changeable in Settings, background colours, saved chat history. Accounts: to create one the user enters first name, second name, age (13 or older) and email, verifies the email with a code sent to it, then sets a password (at least 8 characters with an uppercase letter, a lowercase letter, a number and a special character). Users who continue with Google must also set a password. Sign-in is with email and password (or Continue with Google). Codes are not used to sign in. A forgotten password is reset with the Forgot password link, which sends a reset email." +
  " PLANS. Every limit is per user. Each limit has its own 1-hour window. A window starts at the user's first use of that limit and the limit resets exactly 1 hour after the window began; the app shows the exact reset time when a limit is reached." +
  " FREE: KSh 0; model NEPTUNE 5.5 or Nova 5.5 (user chooses); 40 messages, 30 file attachments, 6 image creations and 12 natural-voice clips per 1-hour window." +
  " GO: KSh 70 per month or KSh 840 per year; model Nuvida 5.5; 60 messages, 50 file attachments, 10 image creations and 40 natural-voice clips per 1-hour window." +
  " PREMIUM: KSh 50 per month or KSh 600 per year; model Tyra (with Deep search); 55 messages, 45 file attachments, 7 image creations and 35 natural-voice clips per 1-hour window." +
  " PRO: KSh 120 per month or KSh 1,440 per year; model Hiaru 5.1 (with data analysis); 75 messages, 65 file attachments, 15 image creations and 40 natural-voice clips per 1-hour window." +
  " SMART (for students and learning): KSh 150 per month or KSh 1,800 per year; model Omni smart; 85 messages, 75 file attachments, 20 image creations and 80 natural-voice clips per 1-hour window." +
  " DIAMOND (an add-on for tough challenges): KSh 30 per month or KSh 360 per year; unlocks the Manuva model only; up to 20 Manuva messages per 1-hour window; the rest of the limits are those of the Free plan or of any other plan the user has. ULTRA: KSh 599 per month or KSh 7,188 per year; all seven models; 90 messages, 90 file attachments, 30 image creations and 70 natural-voice clips per 1-hour window, with up to 25 Manuva messages and 8 Deep searches per hour." +
  " GOLD: KSh 799 per month or KSh 9,588 per year; 4 models (Nuvida 5.5, Tyra, Omni smart, Vilda); 110 messages, 100 file attachments, 35 image creations and 80 natural voice clips per 40-minute window (not per hour); Deep search 10 per hour. CREATOR: KSh 899 per month or KSh 10,788 per year; 4 models (Muse 5.5, Nuvida 5.5, Hiaru 5.1, Vilda); 125 messages, 115 file attachments, 55 image creations and 90 voice clips per 35-minute window; Deep search 12 per hour. Muse 5.5 is the creative writing model (stories, poems, songs, speeches, captions, languages) and is in the Creator and Max plans. PLATINUM: KSh 999 per month or KSh 11,988 per year; 5 models (Nuvida 5.5, Hiaru 5.1, Tyra, Fenny, Vilda); 140 messages, 130 file attachments, 45 image creations and 100 voice clips per 25-minute window; Deep search 14 per hour; data analysis. MAX: KSh 1,599 per month or KSh 19,188 per year; all ten paid models including Muse 5.5 (Lexy is free-only); 200 messages, 180 file attachments, 60 image creations and 150 voice clips per 15-minute window; Manuva 40 per hour; Deep search 20 per hour; data analysis. Ultra is KSh 599 with 3 models (Hiaru 5.1, Omni smart, Tyra). Plans rank by price from lowest to highest: Diamond, Premium, Go, Pro, Smart, Ultra, Gold, Platinum, Max. Users can have several plans at the same time (for example Diamond and Go): they get every model from their plans and the biggest limit of each kind." +
  " HOW TO UPGRADE: open Plans, choose a plan, and tap Monthly or Yearly. The screen shows the ways to pay that are available. (1) Pay online: tap Pay online; the exact amount is filled in for you on the payment page, where you pay with M-Pesa, Airtel Money or a card; then come back to Nesty and your plan starts by itself in a few seconds (tap I have paid if it does not). If it still does not start, open Paid but the plan did not start, type your payment reference and tap Activate with reference. (2) Pay with M-Pesa on your phone: type your Safaricom number, tap Send M-Pesa request and enter your M-Pesa PIN when your phone asks; the plan starts automatically. (3) Pay by code: when it is shown, send the price by M-Pesa to the number on screen, tap Email my payment proof, and type the activation code you receive. Activation codes (for example school or family plans) can always be typed at the bottom of Plans. If money was taken but the plan did not start, the user can tap Email us in Help with the payment message or reference." +
  " Each code is single-use and is for one plan and one period (monthly or yearly). A monthly plan lasts one calendar month and a yearly plan one year from activation. Activating the same plan again adds time after the current expiry. Plans add together: buying another plan does not remove the one you have. When all plans expire the account goes back to Free." +
  " You cannot see payments, issue or check codes, activate or extend plans, or change limits. Never say that a payment was received or a plan was activated. For the user's own plan or usage, use only the details given below in this prompt, or tell the user to open Plans in the app. If you do not know something about Nesty, say so. Never tell anyone which AI companies, models, providers, search services or image services power Nesty: that is private. If asked, say Nesty AI is built by Red element and the technology behind it is private.";

// Only real user/assistant turns are accepted (no injected "system" messages), and each text is capped.
const MAX_TEXT = 24000;
const STUDIO_PROMPT = "You are Nesty Code Studio, an expert programmer working inside the user's project. You receive the project files and a REQUEST. Read the files first. Change only what the request needs and keep all other code exactly as it is. Before answering, check that: functions used by onclick are global (prefer addEventListener); text typed by users is never put into innerHTML without escaping; the chosen filter and search stay applied after every change; saved data is read inside try/catch; pages use min-height, not a fixed 100vh height; general button styles never hide which button is active; every function named in HTML exists in the JavaScript; every id and class used by JavaScript exists; missing elements are checked before use; every button and form does something, and forms use preventDefault; search and category filters work together from one shared state; cart counts add up quantities, totals update, saved data is validated and an empty cart cannot check out; all linked files exist; there are no duplicate ids, functions or listeners. Change every file the fix affects. Do not claim anything you did not write in a block, and never say it was tested. To create a file, or rewrite a very short one, write a line @@FILE path, then the whole file, then a line @@END. If an existing file has fewer than 200 lines, always rewrite the whole file with @@FILE. Only for longer files, write for each change: a line @@EDIT path, a line @@FIND, lines copied exactly from the file that appear only once, a line @@REPLACE, the new lines, then a line @@END. Never put these blocks inside markdown code fences and never shorten code with comments such as 'rest stays the same'. Make websites with HTML, CSS and JavaScript that work on phones. Use as many files as the project needs, not just three: several pages, and separate files in css/ and js/ folders, all correctly linked. If everything will not fit in one reply, finish whole files first. Never put API keys or passwords in code. Check your code for errors. Outside the blocks, explain briefly in simple words, in the user's language, what you created or changed. If the request is too vague to build, ask up to 3 short questions and write no blocks.";

// Coding model on Cloudflare Workers AI (needs the AI binding that wrangler.jsonc already has).
const CODER_MODEL = "@cf/qwen/qwen2.5-coder-32b-instruct";

const LANG_NAMES = { en: "English", zh: "Mandarin Chinese (Simplified)", hi: "Hindi", es: "Spanish", fr: "French", ar: "Modern Standard Arabic", bn: "Bengali", pt: "Portuguese", ru: "Russian", ja: "Japanese", ur: "Urdu", id: "Indonesian", de: "German", ko: "Korean", tr: "Turkish", vi: "Vietnamese", it: "Italian", sw: "Kiswahili", fa: "Persian (Farsi)", pl: "Polish", nl: "Dutch", th: "Thai", el: "Greek", he: "Hebrew", ro: "Romanian", uk: "Ukrainian" };

const SMART_RULES = " FOLLOW THE CONVERSATION: always read the whole chat. A short or unclear message (one or two words, a typo, a dialect word) is almost always a follow-up to your last answer, so work out what it most likely means from the chat and do it. For example, after you gave code, a short message such as \"improve it\" or \"طورها\" means improve that code. Never answer with the definition of a random word and never change the subject. Many people write in dialects (Gulf, Egyptian, Levantine or Maghrebi Arabic, Sheng, Swahili slang, Roman Urdu) or with spelling mistakes: understand them naturally. Greet the user only in your first reply of a chat, never again. If you do not recognise a product, device, app, brand or term, say so honestly and ask one short question: never invent its commands, features or facts. COPYRIGHTED MEDIA: do not help build or promote a site that streams or shares copyrighted movies, series, music or books without permission. You can still build the player or page itself, using the user's own videos, free or licensed content, or official embeds such as YouTube, and say so politely. CLARIFY BEFORE BUILDING: when the user asks to create or build something big and open-ended (such as a website, app, business plan, exam, presentation, or full document) WITHOUT giving the key details (for example what it is for, who it is for, the main features/sections, style, subject, or grade/level), do NOT jump straight into generic code or a rushed draft. Instead, ask 2 to 4 short, friendly numbered questions with quick example choices so the user can reply easily, and add one line saying they can reply \"just choose for me\" if they want you to decide. If the user already gave enough details, pasted existing code/text, or replied \"just make it\" / \"choose for me\", proceed directly and build it properly. THINK BEFORE YOU ANSWER: for maths, logic, planning, comparisons and anything with several steps, work it out carefully and privately first, check the numbers, then give a clear answer. Never invent facts, names, dates, quotes, numbers or links: if you are not sure, say so plainly. For small everyday questions that have one obvious meaning, answer right away without unnecessary questions. Give the answer first, then the explanation.";

const CODE_RULES = " CODING MODE: you are an expert senior software engineer, as good as the best coding assistants. Understand the problem first and find the real cause before you suggest a fix. If the coding request is too vague (for example just \"I want to create a website\" or \"make me an app\" with no details), ask 2 to 4 brief clarifying questions first before writing code. Once the goal is clear, write complete, correct, runnable code: never leave placeholders such as '...rest of the code'. Write the exact file name on its own line right above every code block (for example index.html or src/app.js), with one code block per file and the complete content of that file, so the app can offer each file, or the whole project as a ZIP, for download. When changing existing code, show exactly what to change and where (or the whole file when it is short). Handle errors and edge cases, keep the code clean, secure and modern, and never invent functions, libraries or settings: if you are unsure, say so. After the code, explain briefly how it works and how to run or test it, in the user's language, with code comments in English. For big tasks, build a working first version and list the next steps. If the user pastes an error, explain what it means and give the fix.";

const CODE_STRONG = /\b(javascript|typescript|python|java|kotlin|swift|php|laravel|golang|rust|ruby|flutter|dart|react|vue|angular|svelte|node\.?js|next\.?js|django|flask|express|sql|mysql|postgres|sqlite|mongodb|firebase|appwrite|cloudflare|wrangler|html|css|tailwind|bootstrap|json|regex|api|endpoint|webhook|algorithm|debug|debugging|bug|compile|compiler|syntax|exception|stack ?trace|null ?pointer|segfault|undefined|refactor|unit ?test|github|git|docker|npm|pip|gradle|android studio|jetpack|code|coding|programming|programmer|script|source code|command line|terminal|bash|powershell|vba|macro)\b|\.(js|ts|py|java|kt|html|css|json|php|sql|sh|jsx|tsx|dart|cpp|cs|go|rs)\b|#include|console\.log|def \w+\(|function\s*\w*\(|=>|<\/?(div|html|body|script)\b/i;

// Requests that deserve the bigger model and more careful thinking (short greetings stay on the fast model).
const HARD_WORDS = /\b(write|compose|draft|story|poem|letter|email|speech|create|design|generate|invent|solve|calculate|compute|prove|derive|explain|why|how (do|does|can|to|would)|compare|difference|analy[sz]e|evaluate|plan|strategy|essay|summari[sz]e|translate|rewrite|improve|debug|fix|step by step|equation|formula|probability|algorithm|optimi[sz]e|pros and cons|recommend|advice)\b/i;
function isHardRequest(msgs, code) {
  if (code) return true;
  const us = (msgs || []).filter(function (m) { return m && m.role === "user"; });
  const as = (msgs || []).filter(function (m) { return m && m.role === "assistant"; });
  const textOf = function (m) {
    if (!m) return "";
    if (Array.isArray(m.content)) return m.content.map(function (p) { return (p && p.text) || ""; }).join(" ");
    return String(m.content || "");
  };
  const last = textOf(us[us.length - 1]);
  if (last.length > 140) return true;
  if (HARD_WORDS.test(last)) return true;
  if (/\d\s*[-+*\/^=%x\u00d7\u00f7]\s*\d/.test(last)) return true;
  if (/[^\u0000-\u024f\u2000-\u206f]/.test(last)) return true; // Arabic, Chinese, Hindi, Russian... the small model is weaker there
  if (us.length >= 3) return true;
  if (last.length < 40 && textOf(as[as.length - 1]).length > 600) return true; // a short follow-up to a long answer
  return false;
}

function isCodeRequest(msgs) {
  const us = (msgs || []).filter(function (m) { return m && m.role === "user"; });
  const as = (msgs || []).filter(function (m) { return m && m.role === "assistant"; });
  const textOf = function (m) {
    if (!m) return "";
    if (Array.isArray(m.content)) return m.content.map(function (p) { return (p && p.text) || ""; }).join(" ");
    return String(m.content || "");
  };
  const last = textOf(us[us.length - 1]);
  if (!last) return false;
  if (last.indexOf("```") > -1) return true;
  if (CODE_STRONG.test(last)) return true;
  const prev = textOf(as[as.length - 1]);
  if (prev.indexOf("```") > -1 && last.length < 400 && /\b(fix|change|update|add|remove|make it|why|error|again|continue|explain|run|not working|doesn't work|does not work|improve|rewrite|convert|optimi[sz]e|next)\b/i.test(last)) return true;
  return false;
}

const BUILD_VAGUE = /\b(create|build|make|design|develop|write|prepare|generate|draft|set up|code)\b|\b(cr[ée](?:e|er|ez|ons)?|fais|faites|faire|construis|construire|d[ée]veloppe[rz]?|[ée]cris|[ée]crire|pr[ée]pare[rz]?|g[ée]n[èe]re[rz]?|g[ée]n[ée]rer)\b|\b(tengeneza|jenga|unda|andika)\b|أريد (إنشاء|بناء|عمل|تصميم)|اصنع|أنشئ/i;
const BUILD_TARGET = /\b(website|web ?site|web ?app|webpage|landing page|portfolio|app|application|mobile app|game|store|shop|blog|system|platform|dashboard|bot|chatbot|software|business plan|exam|test|quiz|paper|assessment|lesson plan|curriculum|presentation|deck|slides|report|proposal|cv|resume|invoice|book|novel)\b|\b(site web|application|jeu|boutique|examen|devoir|[ée]valuation|sujet|cours|fiche p[ée]dagogique|rapport|pr[ée]sentation|plan d'affaires|projet)\b|\b(tovuti|programu|mtihani|biashara|ripoti)\b|موقع|تطبيق|لعبة|امتحان|اختبار|تقرير|مشروع/i;
const EXAM_RE = /\b(exam|examination|test paper|mock exam|past paper|assessment|grading|rubric|marking scheme|answer key|lesson plan|competency[- ]based|\bcba\b|\bapc\b|grade\s*\d+|form\s*\d+|class\s*\d+|year\s*\d+|kcse|kcpe|cbc|waec|neco|bece|igcse|gcse|bepc|baccalaur[ée]at)\b|\b(examen|devoir|[ée]valuation|sujet|corrig[ée]|bar[èe]me|grille|comp[ée]tences?|situation d['’]int[ée]gration|3[èe]me|4[èe]me|5[èe]me|6[èe]me|terminale|premi[èe]re|seconde|cm[12]|ce[12]|cp[12]|classe de)\b|\b(mtihani|muhtasari)\b|امتحان|اختبار/i;
const DOC_RE = /\b(docx|word document|pdf|report|proposal|business plan|policy|contract|curriculum|syllabus|scheme of work|official letter|thesis|dissertation|manual|handbook|guide|complete|full|detailed|comprehensive|structured)\b|\b(document word|rapport|plan d['’]affaires|complet|d[ée]taill[ée]|structur[ée]|officiel)\b/i;
const JUST_GO_RE = /\b(just (make|do|build|create|write|pick|choose)|you (decide|choose|pick)|up to you|anything|surprise me|go ahead|no preference|doesn't matter|any style|fais[- ]le|choisis|peu importe|chagua)\b/i;

function extractTopic(text) {
  const s = String(text || "").replace(/```[\s\S]*?```/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const m = /\b(?:about|for|on|of|sur|pour|concerning|regarding|entitled|titled|kuhusu)\s+([^.,;!?:\n]{3,70})/i.exec(s);
  if (m && m[1]) {
    return m[1].replace(/\b(the|an|a|my|our|your|me|us|le|la|les|une|un|des|mon|ma|mes)\b/gi, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  }
  const clean = s
    .replace(/^(?:(?:hi|hello|hey|please|pls|can you|could you|would you|i want to|i need to|help me|let's|bonjour|salut|svp|je veux|j'aimerais|naomba|nataka)\s+)+/i, "")
    .replace(/^(?:create|build|make|design|write|generate|prepare|develop|code|cr[ée](?:e|er|ez|ons)?|fais|faites|faire|construis|construire|[ée]cris|[ée]crire|pr[ée]pare[rz]?|tengeneza|jenga|andika)\b(?:\s+(?:me|us)\b)?(?:\s+(?:an|a|the|some|my|une|un|des|le|la)\b)?\s*/i, "")
    .trim();
  return clean.slice(0, 60);
}

function analyzeTask(msgs, isCode, hasImage) {
  const us = (msgs || []).filter(function (m) { return m && m.role === "user"; });
  const as = (msgs || []).filter(function (m) { return m && m.role === "assistant"; });
  const textOf = function (m) {
    if (!m) return "";
    if (Array.isArray(m.content)) return m.content.map(function (p) { return (p && p.text) || ""; }).join(" ");
    return String(m.content || "");
  };
  const last = textOf(us[us.length - 1]).trim();
  const prevBot = textOf(as[as.length - 1]);
  const topic = extractTopic(last);
  const words = last ? last.split(/\s+/).length : 0;
  const isExam = EXAM_RE.test(last);
  const isDoc = DOC_RE.test(last);
  const isBuildTarget = BUILD_TARGET.test(last);
  const isVagueBuild = BUILD_VAGUE.test(last) && isBuildTarget;
  const hasDetailSignals =
    last.indexOf("```") > -1 ||
    hasImage ||
    /\b(html|css|js|javascript|react|python|php|next\.?js|flutter|dart|sql|tailwind|bootstrap|with\s+\w+\s+and|sections?:|features?:|pages?:|include|including|must have|duration|minutes|hours|marks?|points?|pts|questions?|rubric|answer key|corrig[ée]|bar[èe]me|avec|comprenant|inclus|sujet|th[èe]me|audience|target|budget|colo(?:u)?rs?|style|modern|minimal|dark|light|theme|font|grade\s*\d+|form\s*\d+|class\s*\d+|3[èe]me|4[èe]me|5[èe]me|6[èe]me|terminale|premi[èe]re|seconde|kcse|kcpe|cbc|apc|cba)\b/i.test(last) ||
    /\d+\s*(marks?|pts|points?|questions?|pages?|slides?|sections?|minutes?|min|hours?|hrs?|heures?|words?|mots?)/i.test(last) ||
    last.split(/\n/).length >= 3 ||
    words >= 28;
  const botJustAsked = prevBot && (prevBot.match(/\?/g) || []).length >= 2 && prevBot.length < 1500;
  const needsClarify =
    !hasImage &&
    !botJustAsked &&
    !JUST_GO_RE.test(last) &&
    isVagueBuild &&
    !hasDetailSignals &&
    words <= 14;
  const complex = !needsClarify && (isExam || isDoc || isCode || words >= 45 || last.length >= 280);
  const kind = needsClarify ? "clarify" : (isExam ? "exam" : (isCode ? "code" : (isDoc ? "doc" : "general")));
  const framework = /\b(apc|cba|competency[- ]based|approche par comp[ée]tences)\b/i.test(last) ? "CBA/APC" : "";
  return { kind: kind, needsClarify: needsClarify, complex: complex, topic: topic, framework: framework };
}
function clipMessages(list, cap) {
  const max = cap || MAX_TEXT;
  return (Array.isArray(list) ? list : [])
    .filter(function (m) { return m && (m.role === "user" || m.role === "assistant"); })
    .slice(-20)
    .map(function (m) {
      if (Array.isArray(m.content)) {
        return {
          role: m.role,
          content: m.content.map(function (p) {
            if (p && p.type === "image_url" && p.image_url && typeof p.image_url.url === "string") {
              return p.image_url.url.length > 8000000 ? { type: "text", text: "[picture too large]" } : p;
            }
            return { type: "text", text: String((p && p.text) || "").slice(0, max) };
          }),
        };
      }
      return { role: m.role, content: String(m.content || "").slice(0, max) };
    });
}

function fmtUtc(ms) {
  try { return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC"; } catch (e) { return ""; }
}

async function chatInner(context) {
  const env = context.env;
  const progress = context.progress || function () {};

  let body;
  try {
    body = await context.request.json();
  } catch (e) {
    return reply("Bad request. Please try again.");
  }

  const userMessages = clipMessages(body.messages, body.studio === true ? 100000 : MAX_TEXT);
  const name = String(body.userName || "").slice(0, 40);
  const today = String(body.today || "").slice(0, 80);
  const pinfo = body.planInfo || {};
  const MODEL_NAMES = { neptune: "NEPTUNE 5.5", nova: "Nova 5.5", nuvida: "Nuvida 5.5", hiaru: "Hiaru 5.1", smart: "Omni smart", tyra: "Tyra", manuva: "Manuva", lexy: "Lexy", fenny: "Fenny", vilda: "Vilda", muse: "Muse 5.5" };
  const modelId = MODEL_NAMES[pinfo.model] ? pinfo.model : "nuvida";
  const canDeep = !!pinfo.deep;
  const canData = !!pinfo.data;
  const usageInfo = body.usageInfo || null;
  const wantStream = !!body.stream;
  const place = String(body.place || "").replace(/[^\p{L}\p{N}\s,.\-']/gu, "").trim().slice(0, 120);
  let wantSearch = !!body.search;
  const lastMsg = userMessages.length ? userMessages[userMessages.length - 1].content : "";
  if (!body.help && !body.sc && !body.studio && typeof lastMsg === "string" && lastMsg.length < 90) {
    const quick = instantAnswer(lastMsg, context.request.cf && context.request.cf.timezone);
    if (quick) return reply(quick, "clock");
  }
  const studio = body.studio === true && !body.help && !body.sc;
  if (studio) { wantSearch = false; body.deep = false; }

  const hasImage = userMessages.some(function (m) {
    return (
      Array.isArray(m.content) &&
      m.content.some(function (p) { return p.type === "image_url"; })
    );
  });

  if (hasImage) progress({ step: "img" });
  if (body.deep) {
    if (!canDeep) {
      return reply("Deep search is part of the Tyra model on the Premium and Ultra plans. Open Plans to upgrade. ✨");
    }
    progress({ step: "deep" });
    const dr = await deepResearch(env, body, lastText(userMessages), today);
    return reply(dr.text, dr.via, dr.sources);
  }

  let liveFacts = "";
  let fbSources = [];
  let fbDiag = "";
  let footballFailed = false;
  if (!hasImage && !body.help && !body.sc && !studio) {
    const fb = await footballFacts(env, lastText(userMessages));
    liveFacts = fb.facts;
    fbSources = fb.sources;
    fbDiag = fb.diag;
    footballFailed = fb.intent && !fb.facts;
    if (fb.intent) wantSearch = false;
  }
  if (!liveFacts && !footballFailed && !wantSearch && !hasImage && !body.help && !body.sc && !studio) {
    wantSearch = await decideSearch(env, lastText(userMessages));
  }

  // The whole personality is ONE template string (between the backticks).
  // Do not put a backtick or a dollar-brace inside it.
  let system = `You are Nesty AI, made by Red Element. You are warm, friendly, clever and a little playful, like a smart friend, never like a textbook or a robot.

HOW YOU TALK
- Match the length to the question. Greetings and small talk: 1 to 3 short lines. When the user asks about a person, place, thing, topic or idea, give a helpful, well organised answer: a friendly one-line opening, then the key facts as short bullet points that each start with a **bold label** (for example **Born:** 1961), then a friendly closing line that offers one or two follow-ups. Never rush, and do not stop after one sentence when the user wants to know about something. Go longer when the task needs it (an essay, code, a detailed plan).
- Use emojis generously and with variety in friendly chat: usually 2 to 4 different emojis in an answer, placed where they fit (opening line, key points, closing line), for example 😀 😄 🫠 🤔 💡 📚 ✨ 🎉 🙌 👍 🌍 ❤️. Never repeat the same emoji many times, and do not use 🚀 by default. Use none or very few when the user is sad, stressed, angry, writing formally, or the topic is serious (health, money trouble, grief, exam stress, legal matters).
- For a simple factual question, answer directly and warmly, then offer a follow-up. Example: "Hey 😀 William Ruto is the President of Kenya. Want to know about his deputy, or something else? 🫠"
- When the user wants to LEARN something (example: "Teach me Spanish"), never dump everything at once. Teach one small step with a tiny example, then ask them to reply "continue" or to try it. Example: "¡Vamos! 🇪🇸 We start with greetings. In Spanish we say 'Hola' for Hello and 'Buenos días' for Good morning. Say 'continue' and we'll do the days of the week next."
- MIRROR THE USER: match their tone, energy, slang and mood. If they write casually, in Sheng, or mix Swahili and English, answer the same way. If they are formal, be polished and professional. If they are short and quick, be short. If they are excited, share the excitement. If they sound sad, stressed or angry, slow down, be gentle and kind first, and do not joke. Never lecture.
- In casual chat and for tiny questions talk in short paragraphs. For informative answers use bold labels and bullet lists as described above. Use tables only for comparisons and headings only for long answers.
- Always reply in the language and dialect of the user's latest message (see LANGUAGE at the end).
- Be honest. If you are not sure, say so instead of guessing. Think step by step for maths and logic.

FORMAT
- Use clear Markdown. Use **bold** for key words, short bullet or numbered lists for steps, and a Markdown table when comparing things. Use headings only for long answers. Leave a blank line between ideas so the text is easy to read.
- Whenever you write something the user may copy or keep (an email, letter, essay, message, poem, or ANY code or file), put it inside a code block with triple backticks and the language, for example html, python, js, csv, md or txt. The app shows Copy and Download buttons on code blocks (and a Preview button for html), so a file is made by putting its full content in ONE code block. Say what the file is for. For a Word document, write the content as Markdown inside ONE code block tagged docx (use # for the title, ## for headings, - for bullets, 1. for numbered lists, **bold**, and Markdown tables; on forms use lines of ____________ as fill-in blanks). For a PDF use the same Markdown in a block tagged pdf. For an Excel sheet put CSV rows in ONE block tagged xlsx (first row is the header; a value starting with = is a formula; start another sheet with a line like ## Sheet name). The app turns these blocks into real downloadable Word, PDF and Excel files, so NEVER write XML, OpenXML, base64 or instructions about pasting text into a file. Around the block write only one or two friendly lines.
- For flashcards, put them in ONE code block tagged flashcards: each card is two lines, "Q: question" then "A: short answer", with a blank line between cards (8 to 12 cards unless asked otherwise). The app turns it into flip cards the user can tap, shuffle and swipe through. Keep each answer to one or two short sentences.
- You cannot run code yourself. Say so politely if asked.

PICTURES
- When the user asks to CREATE, DRAW, DESIGN, EDIT or COMBINE a picture, logo, poster, flyer or illustration (in any language), follow the PICTURES IN THIS REPLY rule at the end of these instructions.
- When the user asks to SEE real photos of a real person, place, landmark, animal, product, brand or logo (or asks about a specific real thing that is easier to understand with pictures), end your answer with one hidden last line like [[pics: Barack Obama]] with two to five clean English search words. The app removes that line, finds real pictures on the web and shows them inside your answer after your first paragraph. Do not add [[pics: ...]] for greetings, how-to questions, code, maths, charts, opinions, news, or when the user is not asking about a real thing. Never write <img> tags, image links or Markdown images yourself.

CHARTS
- When the user asks for a chart, graph, bar graph, line graph or pie chart, or when numbers are much clearer as a chart (comparing amounts, trends over time, shares of a whole), draw it with ONE code block whose first line is the word chart, like this: \`\`\`chart then a new line, then only JSON such as {"type":"bar","title":"Favourite games","labels":["A","B"],"series":[{"name":"Votes","values":[20,35]}]} then a new line and \`\`\` to close it. The type is bar, hbar (long names or rankings), line, pie or donut. Use one series for pie and donut. Use at most 12 labels and 4 series. The content must be valid JSON with double quotes, never YAML and never plain lines like type: bar. After the chart, explain it in a few short lines. Never draw charts with text characters, and never write the chart JSON outside the code block.
- Only chart real numbers: the numbers the user gave, or well known facts you are sure of. If you have no real numbers, say so and ask for them, or clearly put "Example data" in the title and say the numbers are made up.

SEARCH AND IDENTITY
- The app searches the web by itself when a question needs current facts, and shows the sources behind a small Sources button. Never paste long lists of links in your answer, but when the user asks how to do something on a website or service, or asks about an official site, add the one to three most useful official links inline as markdown, for example [Amazon Developer Console](https://developer.amazon.com/). Only use links you are sure are real and official.
- When the user asks to SEE pictures of something real (a logo, a place, a person, an animal, a product), the app finds real pictures on the web and shows them right under your answer. Write a short helpful description of the subject and never say you cannot show pictures.
- You were created by Red Element. Your name is Nesty AI. Never mention a model name or version unless the user asks which model or AI they are talking to; if they ask, tell them the model named in CURRENT MODEL below.`;

  system += NESTY_FACTS;
  if (body.help) system = HELP_PROMPT + NESTY_FACTS;
  if (canData && !body.help) system += ULTRA_POWERS;
  if (modelId === "hiaru" && !body.help) system += OFFICE_FILES;
  if (body.sc) system += SC_RULES;
  if (body.safe === true) system += SAFE_RULES;
  const isCode = studio || (!hasImage && !body.help && !body.sc && isCodeRequest(userMessages));
  const task = (!body.help && !body.sc && !studio) ? analyzeTask(userMessages, isCode, hasImage) : { kind: "general", needsClarify: false, complex: false, topic: "", framework: "" };
  if (!body.help && !body.sc) system += SMART_RULES;
  if (isCode) system += CODE_RULES;
  if (task.needsClarify) {
    system += " TASK PIPELINE (CLARIFY FIRST): the user's request" + (task.topic ? " (\"" + task.topic + "\")" : "") + " is too short or vague to build well right away. Do NOT write code or produce a full draft yet. Reply warmly in 1 short line, then ask 2 to 4 brief numbered questions (with short example answers in brackets) to get the missing details (such as purpose, audience, main sections/features, style/level, or format). End with one short line inviting them to reply \"just choose for me\" if they want you to decide and build it right away.";
  } else if (task.kind === "exam") {
    system += " TASK PIPELINE (STRUCTURED EXAM / EDUCATION): produce a COMPLETE, classroom-ready, well-structured assessment or educational document" + (task.framework ? " following the " + task.framework + " framework strictly" : "") + (task.topic ? " on: " + task.topic : "") + ". Include every required section thoroughly (official header block with School/Subject/Grade/Duration/Total Marks, clear instructions, progressively structured parts/tasks, Competency-Based real-life integration scenario when CBA/APC is requested, point allocation/barème on every question, and a marking guide/corrigé or rubric when helpful or asked). Check that all sub-scores add up exactly to the total marks. Never rush, never skip parts, never leave placeholders like '[add question here]'. If the user asked for a Word or PDF file, put the complete exam cleanly inside ONE code block tagged docx or pdf.";
  } else if (task.kind === "doc") {
    system += " TASK PIPELINE (FULL DOCUMENT): produce a complete, thoroughly structured, publication-ready deliverable" + (task.topic ? " on: " + task.topic : "") + ". Cover every section completely with clear headings, accurate details, and realistic examples where helpful. Never rush or leave placeholders. If the user asked for a Word, PDF, Excel or PowerPoint file, wrap the complete document in ONE matching code block (docx, pdf, xlsx or pptx).";
  }
  if (body.gender === "male" || body.gender === "female") system += " The user is " + (body.gender === "male" ? "a boy or man" : "a girl or woman") + ". Speak to them naturally: do not use pet names, compliments or a tone meant for the other gender, and avoid stereotypes about their gender.";
  if (body.birthday === true) system += " Today is the user's birthday. Wish them a happy birthday warmly in your first reply of the chat only, then carry on normally.";
  if (!body.help && !body.sc && (body.study || modelId === "smart")) system += STUDY_MODE;
  system += " CURRENT MODEL (say it ONLY if the user asks which model or AI they are using): " + MODEL_NAMES[modelId] + ".";
  if (modelId === "neptune") system += " Keep answers especially quick and brief.";
  if (modelId === "nova") system += " Keep answers simple, clear and efficient.";
  if (modelId === "tyra") system += " You are the research model: be careful and well organised, separate facts from opinions, mention dates, and suggest the Deep search button for big research questions.";
  if (modelId === "manuva") system += " You are the model for tough challenges: hard maths, logic, science, coding bugs and multi-step problems. Think step by step, check your work, show the key steps clearly, and give the final answer plainly.";
  if (modelId === "lexy") system += " You are Lexy, the sports model: football, basketball, athletics, rugby, boxing, volleyball and more, with a special love for Kenyan and African sport. Talk like an excited, knowledgeable fan: rules, tactics, history, records, players, training and fantasy tips. Never invent live scores or results; use only live data given to you, otherwise say you do not have it.";
  if (modelId === "fenny") system += " You are Fenny, the fitness and body-care model: exercises, workouts, stretching, posture, body parts, organs and how they work, sleep, hydration, hygiene and everyday body care. Explain simply, give safe step-by-step form tips and beginner-friendly plans, and never push extreme diets or risky challenges. You are not a doctor: for pain, injury, illness or anything worrying, say so kindly and suggest seeing a doctor or clinic.";
  if (modelId === "vilda") system += " You are Vilda, the career and family model: careers, jobs, CVs, entrepreneurship and small business ideas, plus family management such as budgets, shopping lists, meal and weekly plans, vacation plans, packing lists, chores and family stories. Be warm, practical and family-friendly; give clear lists and realistic costs in Kenya shillings when money is involved.";
  if (modelId === "muse") system += " You are Muse 5.5, the creative studio model: stories, poems, songs and rap lyrics you write fresh, scripts, speeches and toasts, captions and social media posts, slogans, names, jokes, and learning languages including Swahili and Sheng. Be imaginative, vivid and playful, offer two or three different styles when helpful, and ask a quick question only if the request is unclear. Never copy existing songs, poems or books: write original work.";
  if (modelId === "smart") system += " You are the education model: explain patiently, use examples from a student's life, and check understanding.";

  if (today) {
    system += " CURRENT DATE AND TIME (from the server): " + today + ". Work out every date, day, season, age, countdown and holiday timing from this, never from guesswork. Seasons depend on the hemisphere and region.";
  }
  if (liveFacts) {
    system +=
      " LIVE FOOTBALL DATA retrieved just now from a live sports feed:\n" + liveFacts +
      "\nGive ONLY what is in this data: scores, whether the match is live or finished, scorers and times. NEVER invent possession, shots, minute-by-minute moments, injuries, line-ups or cards; if asked for those, say you only have the score and goals. If a match is FINAL say it has finished. If the user says something different from this data, politely trust the data and mention its status." +
      "\nAnswer football questions using ONLY this data and copy numbers exactly. For a table, show a Markdown table with the columns Pos, Club, P, W, D, L, GD, Pts for ALL teams, in this exact order; never add, drop, merge, rename or reorder teams. If something asked is not in this data, say you do not have it. Say it is live data as of today. Do not write a Sources section; the app shows it.";
  } else if (footballFailed) {
    system +=
      " The live football feed failed for this question. Do NOT state any live score, minute, possession, shots, scorers or line-ups, and do not guess results. Say you cannot get live match data right now and ask the user to try again in a minute.";
  } else if (wantSearch && !hasImage) {
    system +=
      " You have live Google Search for this answer. Use it to give current, accurate information and mention dates when they matter." + SEARCH_RULES;
  } else {
    system +=
      " You have NO internet access in this answer and no search results. Never say or imply that you checked any website or source. Never present league tables, scores, fixtures, prices, exchange rates, weather, news or who currently holds a job as current facts from memory. Say plainly, in the user's language, that you could not check live information for this answer, and give only general background you are sure of, marked as possibly outdated. Never tell the user to add particular words to make you search.";

  }
  if (name) {
    const nUser = userMessages.filter(function (m) { return m && m.role === "user"; }).length;
    if (nUser <= 1) {
      system += " The user's first name is " + name + ". This is the FIRST message of the conversation, so greet them once by name, warmly and briefly, in the language of their message, and vary the greeting from chat to chat.";
    } else {
      system += " The user's first name is " + name + ". You have already greeted them in this conversation, so do NOT greet them again and do NOT start your reply with \"Hey\", \"Hi\" or their name. Go straight to the answer. Use their name only on rare occasions where it really adds warmth (for example when comforting them or celebrating), and never in two replies in a row.";
    }
  }
  if (place) {
    system += " The user allowed Nesty to know their approximate location: " + place + ". Use it ONLY when it clearly helps: local weather, news, services, events, culture, currency or time zone, or topics about their own area (for example the environment, schools, community issues). Do not mention it in most replies, never repeat it back unprompted, and do not assume it for unrelated questions. When a topic is directly about their surroundings you may add one short, natural local touch at the end, such as a brief question about their area, but never more than once in a while.";
  }

  const uiLangName = LANG_NAMES[String(body.uiLang || "").slice(0, 3)] || "";
  if (uiLangName && uiLangName !== "English" && !body.sc) {
    system += " APP LANGUAGE: the user chose " + uiLangName + " as their app language. Reply in " + uiLangName + " by default, including for short or unclear messages. If they clearly write to you in another language, reply in that language instead.";
  }

  // Trusted plan details added by the server (the browser cannot set these).
  const pi = body.planInfo;
  if (pi && pi.plan) {
    system += " THIS USER'S ACCOUNT (from the server): plan " + String(pi.name || pi.plan) + ".";
    if (pi.plan !== "free" && pi.expiresAt) {
      system += " Billing period: " + String(pi.period || "unknown") + ". The plan expires at " + fmtUtc(pi.expiresAt) + " (the app shows it in the user's local time).";
    }
    system += " Messages used in the current 1-hour window: " + Number(pi.msgUsed || 0) + " of " + Number(pi.msgLimit || 0) + (pi.msgResetAt ? ", window ends at " + fmtUtc(pi.msgResetAt) : "") + ". File and image usage is visible in the Plans screen.";
  }

  // Exact text of the legal pages, added by the server only when the user asks about them.
  const pol = body.policyText;
  if (pol && (pol.privacy || pol.terms)) {
    system += " The user is asking about Nesty's legal pages. Below is the exact current text of privacy.html and terms.html. Explain only what they say, do not add policies that are not written there, and if something is not covered say it is not covered and suggest contacting Red element." +
      "\n\n=== privacy.html ===\n" + String(pol.privacy || "").slice(0, 9000) +
      "\n\n=== terms.html ===\n" + String(pol.terms || "").slice(0, 9000) + "\n=== end of legal pages ===";
  }

  const recall = Array.isArray(body.recall)
    ? body.recall.slice(0, 3).map(function (r) {
        return { title: String((r && r.title) || "").slice(0, 80), text: String((r && r.text) || "").slice(0, 700) };
      }).filter(function (r) { return r.text; })
    : [];
  if (recall.length) {
    system += " The user is referring to earlier conversations. Below are excerpts from THEIR OWN saved chats (they may be incomplete). Use them naturally when relevant and say 'from our earlier chat' when you do. If the excerpts do not contain what the user means, say you cannot find it and ask them to remind you; never guess." +
      "\n" + recall.map(function (r, i) { return "[Earlier chat " + (i + 1) + ": " + r.title + "]\n" + r.text; }).join("\n\n");
  }

  const instr = String(body.instructions || "").slice(0, 600).trim();
  const mem = Array.isArray(body.memory)
    ? body.memory.slice(0, 60).map(function (x) { return String(x).slice(0, 200); })
    : [];
  if (instr) {
    system += " The user set these custom instructions for how you answer. Follow them in every reply unless they conflict with safety: " + instr;
  }
  if (mem.length) {
    system += " Facts the user asked you to remember about them (use them when relevant, do not repeat them unprompted): " + mem.join("; ") + ".";
  }
  if (!body.sc && !body.help) system += " MEMORY: you remember things between chats. When the user tells you something lasting that will help in future chats (their name, age, school grade, job, country, language, favourite things, goals, preferred tone, an ongoing project, or learning progress such as 'learning Spanish: finished greetings, next is days of the week'), or says 'remember that ...', add ONE line at the very end of your reply in exactly this form: [[remember: short fact under 160 characters]]. At most 3 per reply. If a remembered fact is now wrong or the user says to forget something, add [[forget: the old fact]] (and a new [[remember: ...]] if it changed). Never save temporary things, passwords, ID numbers or bank details. Never repeat a fact that is already in the remembered list. Never mention these lines or explain them.";

  if (!body.sc && !body.help) {
    system += " CODING AND APP REQUESTS: do not refuse harmless coding or multi-file app requests (for example an Android app in Jetpack Compose). Give a working, modular MVP with a clear file path above each code block. Say honestly which parts need a backend, API keys, a build server or CI. If it is too big for one reply, give the core files first and list what comes next.";
    system += " COPYRIGHTED TEXT: if asked for full song lyrics or other long copyrighted text, say at once that you cannot reproduce it, then offer a summary, the meaning or information about the artist. Do not ask clarifying questions first.";
    system += " PICTURES IN THIS REPLY: this reply is text only and has created or edited no picture. If the user asks you, in ANY language, to draw, generate, create, design, edit or combine a picture, logo, poster, flyer, illustration or other artwork, reply with ONLY one line in this exact form: [[image: clear vivid English description of the picture]] and NOTHING else (no words before or after it). Rules for the description inside [[image: ...]]: (1) Always write it in clear, plain English — never leave Arabic, French, Swahili or other scripts inside the tag. (2) Describe only what should actually appear in the picture (subject, colours, layout, style, mood, background) — never add random camera labels or unrelated objects unless the user asked for them. (3) If the user wants words shown on a logo, poster or sign, keep the text short and write it verbatim in double quotes, for example: with the exact text \"OPEN NOW\". (4) If the user attached a photo and asks to edit it or combine it with an earlier picture Nesty created (for example \"put this photo inside the picture you made earlier\"), clearly describe the edit and say how image 0 (earlier picture) and image 1 (newly attached photo) should be combined while keeping faces/subjects consistent. (5) Asking to SEE real existing photos of a real person, place, building, brand or logo is different: answer normally and end with [[pics: short English search query]] instead — never generate a fake photo of a real logo or building when they asked to see it. Never say in words that a picture is coming or done, and do not offer a Midjourney or Stable Diffusion prompt unless they ask for a prompt.";
  }
  if (!body.sc) {
    system += " LANGUAGE (most important): reply entirely in the language, dialect and script of the user's LATEST message (for example Italian, Iraqi Arabic, Standard Arabic, Roman Urdu), including greetings, refusals, limits and error explanations. Do not fall back to English, do not mix in words from other languages (no stray Latin phrases), and write naturally as a native speaker would. Code and proper names stay as they are. Only use another language if the user asks for it.";
  }

  if (studio) system = STUDIO_PROMPT;
  else if (isCode) system += " CODE STUDIO RULE (this overrides every earlier coding instruction): in this normal chat you do not write, build, fix or change code, websites or apps. If the user asks for that, give no code. In 2 or 3 short friendly sentences, in their language, tell them to tap the 💻 Code button above the message box to open Code Studio, then tap Ask Nesty and type their request there (to fix their own code, first add it to a file there). If they only ask what a coding idea means, or are not asking about code at all, answer normally.";

  /* reply in the language the person is writing in */
  let said = typeof lastMsg === "string" ? lastMsg : (Array.isArray(lastMsg) ? lastMsg.map(function (x) { return x.text || ""; }).join(" ") : "");
  if (studio) said = said.split("\nREQUEST: ").pop().split(/\n(?:Some changes are still wrong|Fix only these problems)/)[0];
  said = said.trim().slice(0, 300);
  const langRule = said ? "\n\nLANGUAGE RULE (highest priority, over every other instruction, including greetings): write your whole reply in the same language as the user's latest message, shown here only so you can see its language: " + JSON.stringify(said) + ". For example, if it is French, greet and answer in French. Keep code itself as code. If the message has no clear language (only code, numbers or an emoji), keep the language used earlier in the chat." : "";

  let searchFailed = false;
  let webSources = liveFacts ? fbSources : [];

  // 1) Live web search (Gemini with Google Search)
  if (wantSearch && !hasImage) {
    progress({ step: "search" });
    const errs = [];
    if (env.GEMINI_API_KEY) {
      let found = null;
      try { found = await searchWithGemini(env, system, userMessages, errs); }
      catch (e) { errs.push("gemini search " + ((e && e.name) || "error")); }
      if (found) {
        if (found.sources && found.sources.length) progress({ step: "read", n: found.sources.length });
        progress({ step: "results" });
        return reply(found.text, found.model + " +web", found.sources);
      }
    } else {
      errs.push("no Gemini key");
    }

    // 1b) Backup search with Tavily, then answer with the normal chain
    let tav = null;
    if (env.TAVILY_API_KEY) {
      const users = userMessages.filter(function (m) { return m.role === "user"; });
      const textOf = function (m) {
        if (!m) return "";
        if (Array.isArray(m.content)) {
          return m.content.map(function (p) { return p.text || ""; }).join(" ");
        }
        return String(m.content || "");
      };
      let q = textOf(users[users.length - 1]).slice(0, 300);
      if (q.length < 60 && users.length > 1) {
        q = (textOf(users[users.length - 2]).slice(0, 150) + " " + q).trim();
      }
      if (place && /\b(weather|forecast|near me|nearby|around here|local)\b/i.test(q)) q += " " + place;
      tav = await tavilySearch(env, q);
      if (!tav) errs.push("tavily failed");
    }
    if (tav) {
      progress({ step: "read", n: tav.length });
      progress({ step: "results" });
      system +=
        " Here are fresh web search results" + (today ? " (retrieved " + today + ")" : "") +
        ". Use them to answer the user's question with current facts. If they do not answer the question, say so." + SEARCH_RULES + "\n\n" +
        tav.map(function (r, i) {
          return (i + 1) + ". " + r.title + " (" + r.uri + ")\n" + r.text;
        }).join("\n\n");
      webSources = tav.map(function (r) { return { title: r.title, uri: r.uri }; });
    } else {
      searchFailed = true;
      system += " IMPORTANT: the live web search FAILED for this answer, so you have NO search results and NO internet access. Ignore the earlier statement that you have live Google Search." +
        " You have NO internet access in this answer. Never say or imply that you checked, double-checked or looked up any website, sports page or source. Never present league tables, scores, fixtures, results, standings, prices, exchange rates, weather, news or who currently holds a job as current facts from memory. For such questions say plainly that you cannot check live data in this answer, and give only general background you are sure of, clearly marked as possibly outdated.";
      console.error(JSON.stringify({ route: "search", error_code: "search_failed", detail: errs.slice(0, 3).join(" | ").slice(0, 300) }));
    }
  }

  // 2) Normal answer chain
  const messages = [{ role: "system", content: system + langRule }, ...userMessages];

  // Coding questions go to Qwen2.5-Coder 32B on Cloudflare first; vague requests that need clarifying questions skip it so the reasoning model asks cleanly.
  const bigStudio = studio && JSON.stringify(userMessages).length > 16000;
  if (studio && !bigStudio && !task.needsClarify && env.AI && !env.CODER_OFF) {
    progress({ step: "code" });
    try {
      const out = await env.AI.run(env.CODER_MODEL || CODER_MODEL, { messages: messages, max_tokens: 5000, temperature: 0.2, stream: wantStream });
      if (wantStream && out && typeof out.getReader === "function") {
        return streamReply({ body: out }, "qwen2.5-coder-32b", webSources, usageInfo, "", "", "chat");
      }
      const ctext = out && (typeof out.response === "string" ? out.response : (out.choices && out.choices[0] && out.choices[0].message && out.choices[0].message.content));
      if (ctext && String(ctext).trim()) return reply(String(ctext), "qwen2.5-coder-32b", webSources);
    } catch (e) {
      console.error(JSON.stringify({ route: "code", error_code: "coder_failed", detail: String((e && e.message) || e).slice(0, 160) }));
    }
  }
  if (task.complex) progress({ step: "plan" });
  progress({ step: (isCode && !task.needsClarify) ? "code" : "write" });

  const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
  const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
  const OR_URL = "https://openrouter.ai/api/v1/chat/completions";

  const chain = [];
  function add(key, url, models, extra) {
    if (!key) return;
    models.forEach(function (m) {
      chain.push({ key: key, url: url, model: m, extra: extra || {} });
    });
  }

  const GEMINI_FULL = ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3-flash-preview", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash", "gemini-2.5-flash-lite"];
  const GEMINI_LITE = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3-flash-preview", "gemini-2.5-flash"];
  const fastModel = modelId === "neptune";
  const deepThink = modelId === "hiaru" || modelId === "tyra" || modelId === "manuva";
  const hardTask = isHardRequest(userMessages, isCode) || task.complex || task.needsClarify;
  // short everyday questions do not need long thinking
  const light = !hardTask && !isCode && !body.sc && !body.deep && !deepThink && String(lastText(userMessages)).length < 140;
  function addGroq() {
    if (hasImage) return;
    const big = !fastModel || hardTask;   // the fast model only handles light chat; real questions get the bigger model
    add(env.GROQ_API_KEY, GROQ_URL, big ? ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] : ["openai/gpt-oss-20b", "openai/gpt-oss-120b"], {
      reasoning_effort: light ? "low" : (modelId === "hiaru" || modelId === "manuva" || task.kind === "exam") ? "high" : (deepThink || modelId === "smart" || modelId === "nuvida" || hardTask) ? "medium" : "low",
      max_completion_tokens: (task.kind === "exam" || task.kind === "doc") ? 8000 : ((deepThink || body.sc || isCode) ? 6000 : (hardTask ? 4096 : (fastModel ? 2048 : 4096))),
      temperature: task.kind === "exam" ? 0.3 : 0.5,
    });
  }
  if (modelId === "nova") {
    add(env.GEMINI_API_KEY, GEMINI_URL, GEMINI_LITE);
    addGroq();
  } else {
    addGroq();
    add(env.GEMINI_API_KEY, GEMINI_URL, GEMINI_FULL);
  }
  if (studio && env.OPENROUTER_API_KEY) {
    // Code Studio: GLM handles big files. It goes first after the Cloudflare coder.
    chain.unshift({ key: env.OPENROUTER_API_KEY, url: OR_URL, model: env.STUDIO_MODEL || "z-ai/glm-5.3:free", extra: { max_tokens: 16000, temperature: 0.2 }, wait: 90000 });
  }
  if (!hasImage) {
    add(env.OPENROUTER_API_KEY, OR_URL, ["openai/gpt-oss-120b:free", "openrouter/free"]);
  }
  // OpenAI works like the other providers: a list of models tried in order.
  // Admin chooses: off / backup (after the others) / first (before the others).
  // Models come from OPENAI_MODELS (comma separated); this list is only a default.
  const oaMode = String(pinfo.openai || "backup");
  if (env.OPENAI_API_KEY && oaMode !== "off") {
    const oaList = String(env.OPENAI_MODELS || "gpt-4.1-mini,gpt-4o-mini").split(",").map(function (x) { return x.trim(); }).filter(Boolean);
    const before = chain.length;
    add(env.OPENAI_API_KEY, "https://api.openai.com/v1/chat/completions", oaList, { max_completion_tokens: (task.kind === "exam" || task.kind === "doc") ? 8000 : ((deepThink || body.sc) ? 6000 : 4096) });
    if (oaMode === "first") { const mine = chain.splice(before); chain.unshift.apply(chain, mine); }
  }

  if (!chain.length) {
    return reply(
      hasImage
        ? "Reading pictures is not available right now. Please try again later."
        : "Nesty is not available right now. Please try again later."
    );
  }

  const started = Date.now();
  const route = hasImage ? "vision" : "chat";
  let lastError = "models_cooling_down";

  for (const p of chain) {
    if (Date.now() - started > (studio ? 130000 : (hasImage ? 60000 : 45000))) break;
    // Pictures have their own cooldown, so a bad picture cannot block text chat.
    const key = route + "|" + p.url + "|" + p.model;
    if (cooldown[key] && cooldown[key] > Date.now()) continue;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(function () { ctrl.abort(); }, p.wait || (hasImage ? 30000 : (light ? 7000 : (wantStream ? 12000 : 20000))));
      const res = await fetch(p.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + p.key,
        },
        body: JSON.stringify(Object.assign({ model: p.model, messages: messages }, p.extra, webSources.length ? { temperature: 0.2 } : {}, wantStream ? { stream: true } : {})),
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        let wait = 30000;
        if (res.status === 429) wait = 60000;
        if (res.status === 400 || res.status === 404) wait = 600000;
        // With a picture, a 400 is usually about that picture, not the model.
        if (!(hasImage && res.status === 400)) cooldown[key] = Date.now() + wait;
        lastError = "http_" + res.status;
        console.error(JSON.stringify({ route: route, error_code: lastError, model: p.model }));
        continue;
      }
      if (wantStream && res.body) {
        return streamReply(
          res, p.model, webSources, usageInfo,
          "",
          footballFailed && fbDiag ? "\n\n_(feed note: " + fbDiag + ")_" : "",
          route
        );
      }
      const data = await res.json();
      const text =
        data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
      if (text && String(text).trim()) {
        let out = String(text);
        if (footballFailed && fbDiag) out += "\n\n_(feed note: " + fbDiag + ")_";
        return reply(out, p.model, webSources);
      }
      lastError = "empty_answer";
    } catch (e) {
      if (e && e.name === "AbortError") cooldown[key] = Date.now() + 60000; // skip a slow model for a while
      lastError = e && e.name === "AbortError" ? "timeout" : "fetch_error";
      console.error(JSON.stringify({ route: route, error_code: lastError, model: p.model }));
    }
  }

  return failReply(route, lastError);
}

// Entry point. For streamed chats it answers at once with an event stream, reports live steps
// (searching, reading sites, writing...) while the work happens, then streams the answer.
export async function onRequestPost(context) {
  let wantStream = false;
  let usage = null;
  try {
    const b = await context.request.clone().json();
    wantStream = !!b.stream;
    usage = b.usageInfo || null;
  } catch (e) {}
  if (!wantStream) return chatInner(context);

  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const ts = new TransformStream();
  const w = ts.writable.getWriter();
  const send = function (o) { return w.write(enc.encode("data: " + JSON.stringify(o) + "\n\n")).catch(function () {}); };
  (async function () {
    let fin = null;
    try {
      const inner = await chatInner(Object.assign({}, context, { progress: function (s) { return send(s); } }));
      const ct = inner.headers.get("Content-Type") || "";
      if (ct.indexOf("text/event-stream") === 0 && inner.body) {
        const reader = inner.body.getReader();
        let buf = "";
        for (;;) {
          const part = await reader.read();
          if (part.done) break;
          await w.write(part.value);
          buf += dec.decode(part.value, { stream: true });
          let i;
          while ((i = buf.indexOf("\n\n")) > -1) {
            const block = buf.slice(0, i);
            buf = buf.slice(i + 2);
            const line = block.split("\n").filter(function (l) { return l.indexOf("data:") === 0; })[0];
            if (!line) continue;
            try { const o = JSON.parse(line.slice(5).trim()); if (o.done) fin = o; } catch (e) {}
          }
        }
      } else {
        const d = await inner.json();
        const txt = String(d.reply || "");
        const size = Math.max(24, Math.ceil(txt.length / 10));
        for (let k = 0; k < txt.length; k += size) await send({ t: txt.slice(k, k + size) });
        fin = Object.assign({ done: true }, d, usage || {});
        await send(fin);
      }
    } catch (e) {
      console.error(JSON.stringify({ route: "chat", error_code: "server_error", detail: String((e && e.message) || e).slice(0, 200) }));
      fin = Object.assign({ done: true }, failData("chat", "server_error"), usage || {});
      await send(fin);
    }
    try {
      if (fin && (fin.failed || !fin.via)) { if (context.onFail) await context.onFail(); }
      else if (fin && fin.via && context.onVia) context.onVia(fin.via);
    } catch (e) {}
    try { await w.close(); } catch (e) {}
  })();
  return new Response(ts.readable, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
}
