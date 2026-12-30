// Picture maker. Google "Nano Banana" (Gemini image) is tried first, Cloudflare FLUX is the backup.
// Nesty researches the subject on the web first (logos, brands, places, objects)
// and can edit a photo the user attached.

const BLOCK = /\b(nude|naked|nsfw|porn\w*|sexual|sexy|erotic|explicit|topless|gore|beheading|rape|loli\w*|child\s*abuse)\b/i;
let gemCool = 0;

function needsResearch(prompt) {
  return (
    /\b(logo|brand|flag|jersey|kit|landmark|stadium|building|car|phone|mascot|emblem|badge)\b/i.test(prompt) ||
    /[A-Z][A-Za-z]{2,}/.test(prompt.slice(1))
  );
}

const ART_STYLE = /\b(cartoon|anime|animated|drawing|drawn|sketch|painting|painted|illustration|3d|pixel|logo|icon|poster|flat|vector|watercolou?r|comic|manga|pencil|oil|digital art|artwork|caricature|clip ?art|sticker|emoji|cute|chibi|fantasy|abstract|stylised|stylized|neon|cyberpunk|pop art)\b/i;
const REAL_HINT = "Make it a photorealistic, true-to-life photograph: natural daylight and shadows, real textures and materials, accurate proportions and colours, sharp focus, shot on a professional DSLR camera, 35mm lens, high detail. Not a cartoon, not an illustration, not a painting.";

// Free research on Wikipedia (no key): facts about the subject plus its main photo.
async function wikiInfo(prompt, wantPhoto) {
  try {
    const q = prompt.replace(/\b(please|create|make|generate|draw|show|give me|me|a|an|the|picture|image|photo|of|current|latest|new|real|realistic)\b/gi, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    if (q.length < 3) return null;
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 6000);
    const r = await fetch("https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=" + encodeURIComponent(q) + "&gsrlimit=1&prop=extracts%7Cpageimages&exintro=1&explaintext=1&exchars=700&piprop=thumbnail&pithumbsize=512&format=json", { signal: ctrl.signal, headers: { "User-Agent": "NestyAI/1.0 (https://nestyai.nestyapp.workers.dev)" } });
    clearTimeout(timer);
    if (!r.ok) return null;
    const d = await r.json();
    const pg = d && d.query && d.query.pages && Object.values(d.query.pages)[0];
    if (!pg) return null;
    const out = { text: pg.extract ? ("Facts about " + pg.title + ": " + pg.extract).slice(0, 700) : "", b64: "" };
    if (wantPhoto && pg.thumbnail && pg.thumbnail.source && /^https:\/\/upload\.wikimedia\.org\//.test(pg.thumbnail.source)) {
      const c2 = new AbortController();
      const t2 = setTimeout(function () { c2.abort(); }, 8000);
      const ir = await fetch(pg.thumbnail.source, { signal: c2.signal, headers: { "User-Agent": "NestyAI/1.0 (https://nestyai.nestyapp.workers.dev)" } });
      clearTimeout(t2);
      if (ir.ok) {
        const buf = new Uint8Array(await ir.arrayBuffer());
        if (buf.length < 1500000) {
          let bin = "";
          for (let k = 0; k < buf.length; k += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(k, k + 0x8000));
          out.b64 = btoa(bin);
        }
      }
    }
    return out;
  } catch (e) { return null; }
}
async function wikiNotes(prompt) {
  const w = await wikiInfo(prompt, false);
  return w ? w.text : "";
}

async function researchSubject(env, prompt) {
  if (!env.GEMINI_API_KEY) return wikiNotes(prompt);
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 9000);
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text:
                "You help an image generator. Search the web if needed, then in at most 60 words of English describe what must be shown to depict the request accurately: logo shapes and brand colours, clothing and kits, landmarks, objects, setting. For real people give only their clothing, kit and setting, never facial details. Output only the description.",
            }],
          },
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          tools: [{ google_search: {} }],
          generationConfig: { maxOutputTokens: 300 },
        }),
        signal: ctrl.signal,
      }
    );
    clearTimeout(timer);
    if (!res.ok) return wikiNotes(prompt);
    const d = await res.json();
    const parts = d && d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts;
    const t = parts ? parts.map(function (p) { return p.text || ""; }).join("").trim().slice(0, 500) : "";
    return t || wikiNotes(prompt);
  } catch (e) {
    return wikiNotes(prompt);
  }
}

async function captionFor(env, prompt) {
  if (!env.GROQ_API_KEY) return "";
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 9000);
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.GROQ_API_KEY },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        messages: [
          { role: "system", content: "You are Nesty, a warm and friendly assistant. The user asked for a picture and it has just been made. In the SAME language as the request, write 2 short friendly sentences: say what you made, then offer one quick idea to change it (colours, style, a different angle or another version). Plain text only, at most one emoji." },
          { role: "user", content: prompt },
        ],
        reasoning_effort: "low",
        max_completion_tokens: 160,
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return "";
    const d = await res.json();
    const t = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    return t ? String(t).trim().slice(0, 400) : "";
  } catch (e) { return ""; }
}

async function improvePrompt(env, prompt, notes, editCount) {
  if (!env.GROQ_API_KEY) return prompt;
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(function () { ctrl.abort(); }, 8000);
    const sysText = editCount > 0
      ? (editCount > 1
        ? "You write concise English edit instructions for a multi-image AI editor. The user provided " + editCount + " images: image 0 is the first/earlier picture, image 1 is the second/newly attached picture (and so on). Turn the user's request (in any language) into ONE clear English edit instruction of at most 70 words that explicitly tells how to combine or edit them using \"image 0\", \"image 1\", etc., while keeping faces, products, lighting and everything not asked to change consistent. Output only the instruction."
        : "You write concise English edit instructions for an AI photo editor. Turn the user's request (in any language) into ONE clear English edit instruction of at most 65 words describing what to change in image 0 while keeping everything else the same. Output only the instruction.")
      : "You write prompts for an AI image generator. Turn the user's request, in any language, into ONE vivid English image prompt of at most 70 words. Follow the user's instructions exactly. Unless the user clearly asks for another style (cartoon, anime, drawing, painting, logo, poster), ALWAYS ask for a photorealistic photograph, shot on a DSLR, natural light, real textures, accurate proportions. For real places and buildings use the reference notes to get the real shape, height, colours and surroundings right. Describe the subject, lighting and mood, and describe logos or brands by their shapes and colours. Never add random camera objects or stray text. If the user asks for text, quote it verbatim. If real people are named, ask for a stylised illustration instead of a photograph and do not use their names. Output only the prompt.";
    const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + env.GROQ_API_KEY },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        messages: [
          { role: "system", content: sysText },
          { role: "user", content: prompt + (notes ? "\n\nReference notes: " + notes : "") },
        ],
        reasoning_effort: "low",
        max_completion_tokens: 300,
      }),
      signal: ctrl.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return prompt;
    const d = await res.json();
    const txt = d && d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content;
    return txt && String(txt).trim() ? String(txt).trim().slice(0, 600) : prompt;
  } catch (e) {
    return prompt;
  }
}

function parseDataUrl(src) {
  if (!src || typeof src !== "string") return null;
  const mm = /^data:(image\/[\w.+-]+);base64,/.exec(src);
  const mime = mm ? mm[1] : "image/jpeg";
  const b64 = src.replace(/^data:image\/[\w.+-]+;base64,/, "").trim();
  return b64 ? { b64: b64, mime: mime } : null;
}

function b64ToBlob(b64, mime) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime || "image/jpeg" });
}

// Cloudflare Workers AI FLUX.2 requires multipart/form-data with input_image_0, input_image_1, ...
async function runFlux2(env, prompt, imgItems, steps) {
  const form = new FormData();
  form.append("prompt", String(prompt || "").slice(0, 2000));
  form.append("steps", String(steps || 20));
  (imgItems || []).slice(0, 4).forEach(function (it, idx) {
    if (it && it.b64) form.append("input_image_" + idx, b64ToBlob(it.b64, it.mime || "image/jpeg"), "img" + idx + ".jpg");
  });
  const req = new Request("http://dummy", { method: "POST", body: form });
  return env.AI.run("@cf/black-forest-labs/flux-2-dev", {
    multipart: {
      body: req.body,
      contentType: req.headers.get("content-type") || "multipart/form-data",
    },
  });
}

// Google Nano Banana (gemini-2.5-flash-image). Makes and edits pictures (supports multiple input images).
async function geminiImage(env, text, inputItems) {
  if (!env.GEMINI_API_KEY || gemCool > Date.now()) return null;
  const parts = [];
  (inputItems || []).slice(0, 3).forEach(function (it) {
    if (it && it.b64) parts.push({ inlineData: { mimeType: it.mime || "image/jpeg", data: it.b64 } });
  });
  parts.push({ text: text });
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 45000);
  try {
    const res = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
        body: JSON.stringify({
          contents: [{ parts: parts }],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
        }),
        signal: ctrl.signal,
      }
    );
    clearTimeout(timer);
    if (!res.ok) {
      if (res.status === 429) gemCool = Date.now() + 5 * 60 * 1000;
      else if (res.status === 401 || res.status === 403 || res.status === 404) gemCool = Date.now() + 15 * 60 * 1000;
      else if (res.status >= 500) gemCool = Date.now() + 60 * 1000;
      console.error("Gemini image error:", res.status);
      return null;
    }
    const d = await res.json();
    const ps = (d && d.candidates && d.candidates[0] && d.candidates[0].content && d.candidates[0].content.parts) || [];
    for (let i = 0; i < ps.length; i++) {
      const inl = ps[i].inlineData || ps[i].inline_data;
      if (inl && inl.data) return { b64: inl.data, mime: inl.mimeType || inl.mime_type || "image/png" };
    }
    return null;
  } catch (e) {
    clearTimeout(timer);
    return null;
  }
}

async function toBase64(out) {
  if (out && typeof out.image === "string") return out.image;
  let buf = null;
  if (out instanceof ReadableStream) buf = new Uint8Array(await new Response(out).arrayBuffer());
  else if (out instanceof ArrayBuffer) buf = new Uint8Array(out);
  else if (out instanceof Uint8Array) buf = out;
  if (!buf) return "";
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < buf.length; i += chunk) {
    s += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
  }
  return btoa(s);
}

// d = { needUser, stub, json, PLANS, WINDOW_MS } handed over by worker.js
export async function handleImage(request, env, d) {
  const json = d.json;
  const auth = await d.needUser(request);
  if (auth.res) return auth.res;
  const user = auth.user;

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return json({ reply: "Bad request. Please try again." }, 400);
  }

  const prompt = String(body.prompt || "").trim().slice(0, 600);
  const rawImages = Array.isArray(body.images) && body.images.length
    ? body.images
    : (body.image ? [body.image] : []);
  const inputItems = rawImages.slice(0, 3).map(parseDataUrl).filter(Boolean);
  const rawFlux = Array.isArray(body.fluxImages) && body.fluxImages.length
    ? body.fluxImages.slice(0, 4).map(parseDataUrl).filter(Boolean)
    : inputItems;
  const hasEdit = inputItems.length > 0;

  if (!prompt) return json({ reply: "Tell me what picture to make or how to edit it." }, 400);
  const capP = captionFor(env, prompt);
  if (!env.AI && !env.GEMINI_API_KEY) return json({ reply: "The picture maker is not set up yet." });
  if (BLOCK.test(prompt)) {
    return json({ reply: "I can't make that kind of picture. Please try something else." });
  }

  let stb = null;
  let used = 0;
  let limit = d.PLANS.free.img;
  if (env.LIMITER) {
    const plan = await d.stub(env, "plan|" + user.$id).getPlan();
    limit = (plan.lim || d.PLANS.free).img;
    stb = d.stub(env, "img|" + user.$id);
    const r = await stb.hit(limit, ((plan.lim && plan.lim.win) || 60) * 60 * 1000);
    if (!r.ok) {
      return json({ reply: "limit", limited: true, kind: "img", resetAt: r.resetAt, plan: plan.plan }, 429);
    }
    used = r.used;
  }
  const left = stb ? Math.max(0, limit - used) : undefined;

  // 1) Look the subject up on the web so the picture is accurate (not for photo edits).
  const notes = !hasEdit && needsResearch(prompt) ? await researchSubject(env, prompt) : "";

  // 2) Google Nano Banana first (supports single- and multi-image edits natively).
  const gemText = hasEdit
    ? (inputItems.length > 1
      ? "You are given " + inputItems.length + " attached pictures in order (image 0 is the first/earlier picture, image 1 is the second/newly attached picture). Combine or edit them seamlessly exactly as asked while keeping faces, products, lighting and everything not asked to change consistent. Do not add watermarks or extra text unless asked. Request: " + prompt
      : "Edit the attached picture (image 0) exactly as asked and keep everything else the same. Do not add watermarks or extra text unless asked. Request: " + prompt)
    : prompt +
      (notes ? "\n\nVisual reference notes from web research: " + notes : "") +
      (ART_STYLE.test(prompt) ? "" : "\n\n" + REAL_HINT) +
      "\n\nFollow the request exactly. If real people are named, draw a stylised illustration, not a photorealistic likeness. Do not add watermarks or extra text unless asked.";
  const g = await geminiImage(env, gemText, inputItems);
  if (g) {
    return json({ image: "data:" + g.mime + ";base64," + g.b64, left: left, caption: await capP });
  }

  // 3) Backup: Cloudflare FLUX (FLUX.2 via multipart/form-data for edits & reference photos).
  if (!env.AI) {
    if (stb) await stb.refund();
    return json({ reply: "The picture maker is busy right now. Please try again in a few minutes." });
  }
  let refPhoto = "";
  if (!hasEdit && !ART_STYLE.test(prompt) && needsResearch(prompt)) {
    const w = await wikiInfo(prompt, true);
    if (w && w.b64) refPhoto = w.b64;
  }
  const english = await improvePrompt(env, prompt, notes, inputItems.length);
  if (BLOCK.test(english)) {
    if (stb) await stb.refund();
    return json({ reply: "I can't make that kind of picture. Please try something else." });
  }
  try {
    let out;
    if (hasEdit) {
      out = await runFlux2(env, english, rawFlux, 20);
    } else if (refPhoto) {
      try {
        out = await runFlux2(
          env,
          english + ". Use the attached reference photo (image 0) of the real subject: copy its real shape, proportions, colours and details exactly. Photorealistic photograph, natural light, sharp focus, no text or logos added.",
          [{ b64: refPhoto, mime: "image/jpeg" }],
          20
        );
      } catch (e2) {
        out = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", { prompt: (english + ". Photorealistic photograph, DSLR, natural light, real textures, high detail.").slice(0, 2000), steps: 8 });
      }
    } else {
      out = await env.AI.run("@cf/black-forest-labs/flux-1-schnell", {
        prompt: ART_STYLE.test(prompt) ? english : (english + ". Photorealistic photograph, DSLR, natural light, real textures, high detail, not a cartoon or illustration.").slice(0, 2000),
        steps: 8,
      });
    }
    const b64 = await toBase64(out);
    if (!b64) throw new Error("empty");
    return json({ image: "data:image/jpeg;base64," + b64, left: left, caption: await capP });
  } catch (e) {
    if (stb) await stb.refund();
    console.error("Image error:", e);
    return json({
      reply: hasEdit
        ? "The picture editor could not finish that edit right now. Please try again in a moment (smaller photos work best)."
        : "The picture maker is busy right now. Please try again later.",
    });
  }
}
