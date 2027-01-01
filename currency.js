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
    try { return new Intl.DisplayNames(localStorage.getItem("nestyLang") || undefined, { type: "currency" }).of(code) || code; } catch (e) { return code; }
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

  /* ready-made payment text, so it never depends on the AI translator */
  var PAYTXT = {"ar": ["كيف تحصل على باقة", "اختر باقة، ثم شهريًا أو سنويًا، ثم اضغط «ادفع عبر الإنترنت» وادفع ببطاقتك (Visa أو Mastercard) أو بالمال عبر الهاتف في صفحة الدفع الآمنة. تبدأ باقتك تلقائيًا خلال ثوانٍ.", "الباقات تُضاف معًا، فيمكنك امتلاك Diamond وGo في الوقت نفسه.", "عرض الأسعار بعملة", "المبالغ بالعملات الأخرى للإرشاد فقط. تُحصَّل الباقات بالشلن الكيني (KSh)، ويقوم مصرفك بتحويل مدفوعات البطاقة.", "ادفع ببطاقة (Visa أو Mastercard) في صفحة Paystack الآمنة. يُخصم المبلغ بالشلن الكيني ويحوّله مصرفك.", "ادفع عبر الإنترنت بالبطاقة أو المال عبر الهاتف"], "sw": ["Jinsi ya kupata mpango", "Chagua mpango, kisha Kila mwezi au Kila mwaka, halafu bonyeza Lipa mtandaoni na ulipe kwa kadi (Visa au Mastercard) au pesa za simu kwenye ukurasa salama wa malipo. Mpango wako unaanza wenyewe baada ya sekunde chache.", "Mipango huongezeka pamoja, kwa hivyo unaweza kuwa na Diamond na Go kwa wakati mmoja.", "Onyesha bei kwa", "Kiasi katika sarafu nyingine ni mwongozo tu. Mipango hutozwa kwa shilingi za Kenya (KSh). Benki yako hubadilisha malipo ya kadi.", "Lipa kwa kadi (Visa au Mastercard) kwenye ukurasa salama wa Paystack. Unatozwa kwa shilingi za Kenya na benki yako hubadilisha kiasi.", "Lipa mtandaoni kwa kadi au pesa za simu"], "fr": ["Comment obtenir un forfait", "Choisissez un forfait, puis Mensuel ou Annuel, touchez Payer en ligne et payez par carte (Visa ou Mastercard) ou argent mobile sur la page sécurisée. Votre forfait démarre tout seul en quelques secondes.", "Les forfaits s’additionnent : vous pouvez avoir Diamond et Go en même temps.", "Afficher les prix en", "Les montants en d’autres devises sont indicatifs. Les forfaits sont facturés en shillings kényans (KSh). Votre banque convertit les paiements par carte.", "Payez par carte (Visa ou Mastercard) sur la page sécurisée Paystack. Vous êtes débité en shillings kényans et votre banque convertit le montant.", "Payer en ligne par carte ou argent mobile"], "es": ["Cómo obtener un plan", "Elige un plan, luego Mensual o Anual, toca Pagar en línea y paga con tarjeta (Visa o Mastercard) o dinero móvil en la página segura. Tu plan empieza solo en unos segundos.", "Los planes se suman: puedes tener Diamond y Go a la vez.", "Mostrar precios en", "Los importes en otras monedas son orientativos. Los planes se cobran en chelines kenianos (KSh). Tu banco convierte los pagos con tarjeta.", "Paga con tarjeta (Visa o Mastercard) en la página segura de Paystack. Se cobra en chelines kenianos y tu banco convierte el importe.", "Pagar en línea con tarjeta o dinero móvil"], "pt": ["Como obter um plano", "Escolha um plano, depois Mensal ou Anual, toque em Pagar online e pague com cartão (Visa ou Mastercard) ou dinheiro móvel na página segura. O plano começa sozinho em poucos segundos.", "Os planos somam-se: pode ter Diamond e Go ao mesmo tempo.", "Mostrar preços em", "Os valores noutras moedas são apenas indicativos. Os planos são cobrados em xelins quenianos (KSh). O seu banco converte os pagamentos com cartão.", "Pague com cartão (Visa ou Mastercard) na página segura da Paystack. A cobrança é em xelins quenianos e o banco converte o valor.", "Pagar online com cartão ou dinheiro móvel"], "de": ["So erhältst du einen Tarif", "Wähle einen Tarif, dann Monatlich oder Jährlich, tippe auf Online bezahlen und zahle mit Karte (Visa oder Mastercard) oder Mobilgeld auf der sicheren Zahlungsseite. Der Tarif startet in wenigen Sekunden von selbst.", "Tarife addieren sich: Du kannst Diamond und Go gleichzeitig haben.", "Preise anzeigen in", "Beträge in anderen Währungen dienen nur zur Orientierung. Abgerechnet wird in Kenia-Schilling (KSh). Deine Bank rechnet Kartenzahlungen um.", "Bezahle mit Karte (Visa oder Mastercard) auf der sicheren Paystack-Seite. Belastet wird in Kenia-Schilling, deine Bank rechnet um.", "Online mit Karte oder Mobilgeld bezahlen"], "zh": ["如何开通套餐", "选择套餐，再选按月或按年，点击在线支付，在安全支付页面用银行卡（Visa 或 Mastercard）或手机钱包付款。套餐会在几秒内自动生效。", "套餐可以叠加，你可以同时拥有 Diamond 和 Go。", "价格显示货币", "其他货币金额仅供参考。套餐以肯尼亚先令（KSh）收费，银行卡付款由你的银行换算。", "在 Paystack 安全页面用银行卡（Visa 或 Mastercard）付款。以肯尼亚先令扣款，由你的银行换算。", "用银行卡或手机钱包在线支付"], "hi": ["प्लान कैसे लें", "प्लान चुनें, फिर मासिक या वार्षिक, ऑनलाइन भुगतान दबाएँ और सुरक्षित पेज पर कार्ड (Visa या Mastercard) या मोबाइल मनी से भुगतान करें। प्लान कुछ सेकंड में अपने आप शुरू हो जाता है।", "प्लान साथ जुड़ते हैं: आप Diamond और Go एक साथ रख सकते हैं।", "कीमतें इस मुद्रा में दिखाएँ", "अन्य मुद्राओं की राशि केवल अनुमान है। प्लान केन्याई शिलिंग (KSh) में लिए जाते हैं। कार्ड भुगतान आपका बैंक बदलता है।", "Paystack के सुरक्षित पेज पर कार्ड (Visa या Mastercard) से भुगतान करें। राशि केन्याई शिलिंग में कटती है और बैंक उसे बदलता है।", "कार्ड या मोबाइल मनी से ऑनलाइन भुगतान करें"], "bn": ["কীভাবে প্ল্যান নেবেন", "একটি প্ল্যান বেছে নিন, তারপর মাসিক বা বার্ষিক, অনলাইনে পে করুন চাপুন এবং নিরাপদ পেজে কার্ড (Visa বা Mastercard) বা মোবাইল মানি দিয়ে পরিশোধ করুন। কয়েক সেকেন্ডে প্ল্যান নিজেই চালু হয়।", "প্ল্যানগুলো একসাথে যোগ হয়: আপনি Diamond ও Go একই সময়ে রাখতে পারেন।", "যে মুদ্রায় দাম দেখাবে", "অন্য মুদ্রার অঙ্ক শুধু ধারণার জন্য। প্ল্যানের দাম কেনিয়ান শিলিংয়ে (KSh) নেওয়া হয়। কার্ডের টাকা আপনার ব্যাংক রূপান্তর করে।", "Paystack-এর নিরাপদ পেজে কার্ড (Visa বা Mastercard) দিয়ে পরিশোধ করুন। কেনিয়ান শিলিংয়ে কাটা হয়, ব্যাংক রূপান্তর করে।", "কার্ড বা মোবাইল মানি দিয়ে অনলাইনে পে করুন"], "ru": ["Как получить тариф", "Выберите тариф, затем «Помесячно» или «За год», нажмите «Оплатить онлайн» и оплатите картой (Visa или Mastercard) или мобильными деньгами на защищённой странице. Тариф включится сам через несколько секунд.", "Тарифы суммируются: можно иметь Diamond и Go одновременно.", "Показывать цены в", "Суммы в других валютах только для ориентира. Оплата списывается в кенийских шиллингах (KSh). Ваш банк конвертирует платежи по карте.", "Оплатите картой (Visa или Mastercard) на защищённой странице Paystack. Списание в кенийских шиллингах, конвертирует ваш банк.", "Оплатить онлайн картой или мобильными деньгами"], "ja": ["プランの購入方法", "プランを選び、月払いか年払いを選んで「オンラインで支払う」を押し、安全な決済ページでカード（VisaまたはMastercard）かモバイルマネーで支払います。数秒でプランが自動的に始まります。", "プランは併用できます。DiamondとGoを同時に持てます。", "価格の表示通貨", "他の通貨の金額は目安です。請求はケニア・シリング（KSh）で行われ、カード払いは銀行が換算します。", "Paystackの安全なページでカード（VisaまたはMastercard）で支払います。ケニア・シリングで請求され、銀行が換算します。", "カードかモバイルマネーでオンライン支払い"], "ur": ["پلان کیسے حاصل کریں", "پلان چنیں، پھر ماہانہ یا سالانہ، آن لائن ادائیگی دبائیں اور محفوظ صفحے پر کارڈ (Visa یا Mastercard) یا موبائل منی سے ادا کریں۔ پلان چند سیکنڈ میں خود شروع ہو جاتا ہے۔", "پلان ساتھ جمع ہوتے ہیں: آپ Diamond اور Go ایک ساتھ رکھ سکتے ہیں۔", "قیمتیں اس کرنسی میں دکھائیں", "دوسری کرنسیوں کی رقم صرف اندازہ ہے۔ پلان کینیائی شلنگ (KSh) میں وصول ہوتے ہیں۔ کارڈ کی رقم آپ کا بینک تبدیل کرتا ہے۔", "Paystack کے محفوظ صفحے پر کارڈ (Visa یا Mastercard) سے ادا کریں۔ رقم کینیائی شلنگ میں کٹتی ہے اور بینک تبدیل کرتا ہے۔", "کارڈ یا موبائل منی سے آن لائن ادائیگی کریں"], "id": ["Cara mendapatkan paket", "Pilih paket, lalu Bulanan atau Tahunan, ketuk Bayar online dan bayar dengan kartu (Visa atau Mastercard) atau uang seluler di halaman aman. Paket aktif sendiri dalam beberapa detik.", "Paket bisa digabung: kamu bisa punya Diamond dan Go sekaligus.", "Tampilkan harga dalam", "Jumlah dalam mata uang lain hanya perkiraan. Paket ditagih dalam shilling Kenya (KSh). Bank kamu mengonversi pembayaran kartu.", "Bayar dengan kartu (Visa atau Mastercard) di halaman aman Paystack. Ditagih dalam shilling Kenya dan dikonversi oleh bank.", "Bayar online dengan kartu atau uang seluler"], "ko": ["요금제 이용 방법", "요금제를 고르고 월간 또는 연간을 선택한 뒤 온라인 결제를 눌러 안전한 결제 페이지에서 카드(Visa 또는 Mastercard)나 모바일 머니로 결제하세요. 몇 초 안에 자동으로 시작됩니다.", "요금제는 함께 사용할 수 있어 Diamond와 Go를 동시에 가질 수 있습니다.", "가격 표시 통화", "다른 통화 금액은 참고용입니다. 요금은 케냐 실링(KSh)으로 청구되며 카드 결제는 은행에서 환전합니다.", "Paystack 안전 페이지에서 카드(Visa 또는 Mastercard)로 결제하세요. 케냐 실링으로 청구되고 은행이 환전합니다.", "카드나 모바일 머니로 온라인 결제"], "tr": ["Plan nasıl alınır", "Bir plan seçin, sonra Aylık veya Yıllık, Çevrim içi öde’ye dokunun ve güvenli sayfada kartla (Visa veya Mastercard) ya da mobil parayla ödeyin. Planınız birkaç saniyede kendiliğinden başlar.", "Planlar birlikte eklenir: Diamond ve Go aynı anda sizde olabilir.", "Fiyatları şu para biriminde göster", "Diğer para birimlerindeki tutarlar yalnızca fikir verir. Planlar Kenya şilini (KSh) olarak tahsil edilir. Kart ödemelerini bankanız çevirir.", "Güvenli Paystack sayfasında kartla (Visa veya Mastercard) ödeyin. Tutar Kenya şilini olarak çekilir ve bankanız çevirir.", "Kart veya mobil parayla çevrim içi öde"]};
  function tx() { try { return PAYTXT[localStorage.getItem("nestyLang")]; } catch (e) { return null; } }
  function putLang() {
    var t = tx(), body = $("plansBody");
    if (!t || !body) return;
    var top = body.querySelector(".pzTop"), row = $("curRow");
    if (top && cur() !== "KES" && typeof me !== "undefined" && me && me.paystack) { top.setAttribute("translate", "no"); top.innerHTML = "<b>\uD83D\uDCB3 " + t[0] + "</b><br>" + t[1] + " <b>" + t[2] + "</b>"; }
    if (row) { row.querySelector("label").textContent = "\uD83D\uDCB1 " + t[3]; row.querySelector(".st").textContent = t[4]; row.setAttribute("translate", "no"); }
    Array.prototype.forEach.call(body.querySelectorAll(".intlNote"), function (n) {
      n.setAttribute("translate", "no"); n.textContent = t[5];
      var b = n.parentNode.querySelector(".psb b"); if (b) b.textContent = "\uD83D\uDCB3 " + t[6];
    });
    var free = typeof L === "function" ? L("free_price") : "";
    var w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT), n;
    while (free && (n = w.nextNode())) if (n.nodeValue.trim() === "Free") n.nodeValue = free;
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
      try { decoratePlans(); fixPay(); putLang(); } catch (e) {}
      return r;
    };
  }
  document.addEventListener("click", function (e) {
    if (e.target && e.target.closest && e.target.closest("#plansBody")) { setTimeout(fixPay, 30); setTimeout(fixPay, 300); }
  });
})();
