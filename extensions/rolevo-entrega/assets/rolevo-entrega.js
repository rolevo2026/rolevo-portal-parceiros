/* ROLEVO — seletor de entrega no carrinho (DPD ou parceiro ROLEVO).
 * - Troca a variante "Entrega" dos kits no carrinho; cada variante pertence a um perfil de envio
 *   diferente, por isso o checkout só mostra as tarifas da escolha feita.
 * - Grava na encomenda: rolevo_entrega (dpd|parceiro), rolevo_parceiro (código) e o nome do ponto.
 * - Só usa as APIs públicas do carrinho (/cart.js, /cart/change.js, /cart/add.js, /cart/update.js).
 * - Texto do servidor é sempre inserido com textContent (sem HTML).
 */
(function () {
  "use strict";
  var root = document.querySelector("[data-rolevo-entrega]");
  if (!root || root.getAttribute("data-ready") === "1") return;
  root.setAttribute("data-ready", "1");

  var cfg = {
    option: (root.dataset.optionName || "Entrega").trim(),
    dpd: (root.dataset.valueDpd || "Envio DPD").trim(),
    partner: (root.dataset.valuePartner || "Levantamento em parceiro ROLEVO").trim(),
    pointsUrl: root.dataset.pointsUrl || "/apps/parceiros/pontos.json",
    blockCheckout: root.dataset.blockCheckout === "true",
  };
  var KEY_MODE = "rolevo_entrega";
  var KEY_PARTNER = "rolevo_parceiro";
  var KEY_PARTNER_NAME = "rolevo_parceiro_nome";

  var state = { cart: null, points: null, busy: false };

  function el(tag, attrs, text) {
    var n = document.createElement(tag);
    if (attrs) for (var k in attrs) if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]);
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function eq(a, b) { return String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase(); }

  function api(url, body) {
    var opts = body
      ? { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(body), credentials: "same-origin" }
      : { headers: { Accept: "application/json" }, credentials: "same-origin" };
    return fetch(url, opts).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }
  var rootUrl = (window.Shopify && window.Shopify.routes && window.Shopify.routes.root) || "/";
  function cartUrl(p) { return rootUrl.replace(/\/$/, "") + p; }

  /** Valor da opção "Entrega" numa linha do carrinho (null se o produto não tiver essa opção). */
  function lineMode(item) {
    var o = (item.options_with_values || []).filter(function (x) { return eq(x.name, cfg.option); })[0];
    if (!o) return null;
    if (eq(o.value, cfg.dpd)) return "dpd";
    if (eq(o.value, cfg.partner)) return "parceiro";
    return "outro";
  }
  function kitLines() { return (state.cart.items || []).filter(function (i) { return lineMode(i) !== null; }); }
  function attrs() { return state.cart.attributes || {}; }
  function currentMode() {
    var m = String(attrs()[KEY_MODE] || "").toLowerCase();
    return m === "dpd" || m === "parceiro" ? m : null;
  }
  function currentPartner() { return String(attrs()[KEY_PARTNER] || "").trim(); }

  /** A escolha está completa e todas as linhas de kit têm a variante certa? */
  function choiceProblem() {
    var lines = kitLines();
    if (!lines.length) return null;
    var mode = currentMode();
    if (!mode) return "Escolha como quer receber o kit: envio DPD ou levantamento num parceiro ROLEVO.";
    if (mode === "parceiro" && !currentPartner()) return "Escolha o parceiro ROLEVO onde vai levantar o kit.";
    for (var i = 0; i < lines.length; i++) {
      if (lineMode(lines[i]) !== mode) return "A atualizar a forma de entrega no carrinho. Volte a escolher a opção, por favor.";
    }
    return null;
  }

  // --- troca de variantes ---------------------------------------------------------------------

  var productCache = {};
  function product(handle) {
    if (!productCache[handle]) productCache[handle] = api(cartUrl("/products/" + encodeURIComponent(handle) + ".js"));
    return productCache[handle];
  }

  /** Variante irmã: mesmas opções, exceto "Entrega" = valor desejado. */
  function siblingVariant(item, wanted) {
    return product(item.handle).then(function (p) {
      var idx = -1;
      (p.options || []).forEach(function (o, i) { if (eq(o.name || o, cfg.option)) idx = i; });
      if (idx < 0) return null;
      var current = (p.variants || []).filter(function (v) { return v.id === item.variant_id; })[0];
      if (!current) return null;
      var target = (p.variants || []).filter(function (v) {
        if (!eq(v.options[idx], wanted)) return false;
        for (var i = 0; i < v.options.length; i++) if (i !== idx && v.options[i] !== current.options[i]) return false;
        return true;
      })[0];
      return target || null;
    });
  }

  function swapLines(mode) {
    var wanted = mode === "dpd" ? cfg.dpd : cfg.partner;
    var todo = kitLines().filter(function (i) { return lineMode(i) !== mode; });
    var chain = Promise.resolve();
    var failed = [];
    todo.forEach(function (item) {
      chain = chain.then(function () {
        return siblingVariant(item, wanted).then(function (v) {
          if (!v) { failed.push(item.product_title); return; }
          if (!v.available) { failed.push(item.product_title + " (sem disponibilidade)"); return; }
          return api(cartUrl("/cart/change.js"), { id: item.key, quantity: 0 }).then(function () {
            return api(cartUrl("/cart/add.js"), { items: [{ id: v.id, quantity: item.quantity, properties: item.properties || {} }] });
          });
        });
      });
    });
    return chain.then(function () { return failed; });
  }

  function choose(mode, point) {
    if (state.busy) return;
    state.busy = true;
    message("A atualizar o carrinho…");
    var attributes = {};
    attributes[KEY_MODE] = mode;
    attributes[KEY_PARTNER] = mode === "parceiro" && point ? point.code : "";
    attributes[KEY_PARTNER_NAME] = mode === "parceiro" && point ? point.name + " — " + point.city : "";
    api(cartUrl("/cart/update.js"), { attributes: attributes })
      .then(function () { return swapLines(mode); })
      .then(function (failed) {
        if (failed.length) {
          state.busy = false;
          message("Não foi possível mudar a entrega de: " + failed.join(", ") + ". Contacte a ROLEVO.", "err");
          return;
        }
        window.location.reload(); // o tema volta a desenhar o carrinho com as novas variantes/preços
      })
      .catch(function () {
        state.busy = false;
        message("Não foi possível atualizar o carrinho. Tente novamente.", "err");
      });
  }

  // --- interface --------------------------------------------------------------------------------

  var msgBox = el("p", { class: "rolevo-entrega__msg", role: "status", hidden: "" });
  function message(text, tone) {
    msgBox.className = "rolevo-entrega__msg" + (tone ? " rolevo-entrega__msg--" + tone : "");
    msgBox.textContent = text || "";
    if (text) msgBox.removeAttribute("hidden"); else msgBox.setAttribute("hidden", "");
  }

  function postalDistance(a, b) {
    var x = parseInt(String(a || "").replace(/\D/g, "").slice(0, 4), 10);
    var y = parseInt(String(b || "").replace(/\D/g, "").slice(0, 4), 10);
    if (isNaN(x) || isNaN(y)) return 1e9;
    return Math.abs(x - y);
  }

  function renderPartners(container) {
    container.textContent = "";
    var search = el("div", { class: "rolevo-entrega__search" });
    var input = el("input", { type: "text", inputmode: "numeric", autocomplete: "postal-code", placeholder: "Código postal (ex.: 1000-001)", "aria-label": "Código postal" });
    var btn = el("button", { type: "button" }, "Procurar");
    search.appendChild(input);
    search.appendChild(btn);
    var list = el("ul", { class: "rolevo-entrega__list" });
    container.appendChild(el("p", null, "Procure os parceiros ROLEVO mais próximos pelo seu código postal."));
    container.appendChild(search);
    container.appendChild(list);

    function draw() {
      list.textContent = "";
      var pts = (state.points || []).slice();
      var cp = input.value.trim();
      if (cp) pts.sort(function (a, b) { return postalDistance(a.postalCode, cp) - postalDistance(b.postalCode, cp); });
      if (!pts.length) { list.appendChild(el("li", null, "Ainda não há parceiros disponíveis. Escolha o envio DPD.")); return; }
      pts.slice(0, cp ? 10 : 50).forEach(function (p) {
        var li = el("li", { "aria-current": p.code === currentPartner() ? "true" : "false" });
        li.appendChild(el("strong", null, p.name));
        li.appendChild(el("div", null, p.address));
        li.appendChild(el("div", null, p.postalCode + " " + p.city));
        if (p.instructions) li.appendChild(el("small", null, p.instructions));
        var b;
        if (p.code === currentPartner()) b = el("button", { type: "button", disabled: "" }, "Escolhido");
        else if (!p.hasStock) b = el("button", { type: "button", disabled: "" }, "Sem kits disponíveis de momento");
        else {
          b = el("button", { type: "button" }, "Levantar aqui");
          b.addEventListener("click", function () { choose("parceiro", p); });
        }
        li.appendChild(el("br"));
        li.appendChild(b);
        list.appendChild(li);
      });
    }
    btn.addEventListener("click", draw);
    input.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); draw(); } });

    if (state.points) draw();
    else {
      list.appendChild(el("li", null, "A carregar parceiros…"));
      api(state.pointsUrl || cfg.pointsUrl)
        .then(function (r) { state.points = (r && r.points) || []; draw(); })
        .catch(function () { list.textContent = ""; list.appendChild(el("li", null, "Não foi possível carregar os parceiros. Tente mais tarde ou escolha o envio DPD.")); });
    }
  }

  function render() {
    root.querySelector("[data-status]") && root.querySelector("[data-status]").remove();
    var old = root.querySelector(".rolevo-entrega__body");
    if (old) old.remove();
    var body = el("div", { class: "rolevo-entrega__body" });
    root.appendChild(body);
    if (!kitLines().length) { root.setAttribute("hidden", ""); return; }
    root.removeAttribute("hidden");

    var mode = currentMode();
    var fs = el("fieldset");
    fs.appendChild(el("legend", { class: "rolevo-entrega__sr" }, "Forma de entrega"));
    [
      { v: "dpd", t: "Envio DPD", d: "Entrega em casa ou num ponto DPD Pickup. Escolhe no checkout." },
      { v: "parceiro", t: "Levantar num parceiro ROLEVO", d: "Levanta o kit numa loja parceira. A devolução é feita no mesmo ponto." },
    ].forEach(function (o) {
      var label = el("label", { class: "rolevo-entrega__opt" });
      var radio = el("input", { type: "radio", name: "rolevo-entrega", value: o.v });
      if (mode === o.v) radio.checked = true;
      radio.addEventListener("change", function () {
        if (o.v === "dpd") choose("dpd");
        else { partners.removeAttribute("hidden"); renderPartners(partners); message(""); }
      });
      var txt = el("span");
      txt.appendChild(el("strong", null, o.t));
      txt.appendChild(el("small", null, o.d));
      label.appendChild(radio);
      label.appendChild(txt);
      fs.appendChild(label);
    });
    body.appendChild(fs);

    var partners = el("div", { class: "rolevo-entrega__partners", hidden: "" });
    body.appendChild(partners);
    if (mode === "parceiro") { partners.removeAttribute("hidden"); renderPartners(partners); }
    if (mode === "parceiro" && currentPartner()) {
      var name = attrs()[KEY_PARTNER_NAME] || currentPartner();
      body.insertBefore(el("p", { class: "rolevo-entrega__msg rolevo-entrega__msg--ok" }, "Ponto escolhido: " + name), partners);
    }
    body.appendChild(msgBox);
    var problem = choiceProblem();
    if (problem && mode) message(problem);
  }

  // --- bloqueio do checkout sem escolha ---------------------------------------------------------------

  function guard(e) {
    if (!cfg.blockCheckout || !state.cart) return;
    var t = e.target;
    var isCheckout =
      (t.closest && t.closest('[name="checkout"], a[href*="/checkout"]')) ||
      (e.type === "submit" && t.querySelector && t.querySelector('[name="checkout"]') && e.submitter && e.submitter.name === "checkout");
    if (!isCheckout) return;
    var problem = choiceProblem();
    if (!problem) return;
    e.preventDefault();
    e.stopPropagation();
    message(problem, "err");
    root.scrollIntoView({ behavior: "smooth", block: "center" });
  }
  document.addEventListener("click", guard, true);
  document.addEventListener("submit", guard, true);

  api(cartUrl("/cart.js"))
    .then(function (cart) { state.cart = cart; render(); })
    .catch(function () {
      var s = root.querySelector("[data-status]");
      if (s) s.textContent = "Não foi possível carregar as opções de entrega. Atualize a página.";
    });
})();
