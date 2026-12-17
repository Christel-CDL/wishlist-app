// Wishlist : page du propriétaire (« / ») et page des proches (« /l/<jeton> »).
// Reprend le design et les fonctions de la version Firebase d'Eloïse, branchés sur l'API du VPS.
// Tout le texte venant des données est inséré avec textContent (jamais innerHTML).
(function () {
  "use strict";

  // Fonds d'écran (repris de la version d'Eloïse). Mêmes identifiants que FONDS dans src/proprietaire.js.
  var WALLPAPERS = [
    { id: "cream",   name: "Crème",           bg: "none" },
    { id: "sunrise", name: "Lever de soleil", bg: "linear-gradient(160deg, #FFC247, #F7708B)" },
    { id: "peach",   name: "Pêche",           bg: "linear-gradient(160deg, #FFD094, #FFE9D6 60%, #FFF6E8)" },
    { id: "mint",    name: "Menthe",          bg: "linear-gradient(160deg, #BFE8D8, #E8F6EE 60%, #FFF6E8)" },
    { id: "sky",     name: "Ciel",            bg: "linear-gradient(160deg, #A3DFFF, #DCEFFA 60%, #FFF6E8)" },
    { id: "vagues",  name: "Vagues",          bg: 'url("/wallpapers/vagues.svg") 0 0 / 200px 200px repeat', thumb: 'url("/wallpapers/vagues.svg") 0 0 / 90px 90px repeat' },
    { id: "fleurs",  name: "Fleurs",          bg: 'url("/wallpapers/fleurs.svg") 0 0 / 300px 300px repeat', thumb: 'url("/wallpapers/fleurs.svg") 0 0 / 120px 120px repeat' },
    { id: "coeurs",  name: "Cœurs",           bg: 'url("/wallpapers/coeurs.svg") 0 0 / 190px 190px repeat', thumb: 'url("/wallpapers/coeurs.svg") 0 0 / 80px 80px repeat' }
  ];
  function applyWallpaper(id) {
    var w = WALLPAPERS.filter(function (x) { return x.id === id; })[0] || WALLPAPERS[0];
    document.documentElement.style.setProperty("--wp", w.bg);
    ecrire("wl-wp", w.id);
    Array.prototype.forEach.call(document.querySelectorAll(".wp-opt"), function (b) {
      var on = b.dataset.id === w.id; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }

  var STAR_OPTS = [["1", "★☆☆"], ["2", "★★☆"], ["3", "★★★"]];
  var LVL_OPTS = [["0", "Toutes"]].concat(STAR_OPTS);
  var PRICE_OPTS = [["all", "Tous"], ["lt25", "Moins de 25 €"], ["mid", "25 à 100 €"], ["gt100", "Plus de 100 €"], ["none", "Sans prix"]];

  var lienProche = location.pathname.match(/^\/l\/([a-f0-9]{48})\/?$/);
  var mode = lienProche ? "proche" : "proprio";
  var jeton = lienProche ? lienProche[1] : null;

  var listeId = null;   // propriétaire : liste affichée
  var sections = [];    // { key, name }
  var items = [];       // { id, section, text, price, link, level, note, idx, taken, prisPar, recue }
  var refs = {};
  var editing = null;   // { id, li } : envie en cours de modification
  var filt = { cat: "all", lvl: "0", price: "all" };
  var flux = null;      // EventSource de la mise à jour instantanée
  var lienPartage = ""; // lien à envoyer aux proches
  var visiteur = { connecte: false, proprietaire: false, prenom: null }; // proche : état de la connexion
  var moiCourant = null; // propriétaire : réponse de /api/moi

  function $(id) { return document.getElementById(id); }
  function status(msg, erreur) { var s = $("status"); s.textContent = msg || ""; s.classList.toggle("erreur", !!erreur); }
  var toastTimer = null;
  function toast(msg) {
    var el = $("toast"); el.textContent = msg; el.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.hidden = true; }, 3500);
  }

  // ——— Stockage local (préférences du navigateur, jamais indispensable) ———
  function lire(cle, defaut) { try { var v = localStorage.getItem(cle); return v === null ? defaut : JSON.parse(v); } catch (e) { return defaut; } }
  function ecrire(cle, v) { try { localStorage.setItem(cle, JSON.stringify(v)); } catch (e) {} }
  // Clés d'annulation des « Je le prends » faits depuis ce navigateur : { id d'envie: clé }
  function mesCles() { return lire("wl_cles", {}); }

  // ——— Appels à l'API ———
  function api(methode, url, corps) {
    var opts = { method: methode, headers: {} };
    if (corps !== undefined) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(corps); }
    return fetch(url, opts).then(function (r) {
      if (r.status === 401 && mode === "proprio") { location.href = "/"; throw new Error("non_connecte"); }
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.erreur || "erreur"); e.status = r.status; throw e; }
        return j;
      });
    });
  }

  function eur(n) {
    return new Intl.NumberFormat("fr-FR", { style: "currency", currency: "EUR", maximumFractionDigits: 2 }).format(n);
  }
  function normLink(v) {
    v = (v || "").trim();
    if (!v) return "";
    return /^https?:\/\//i.test(v) ? v.replace(/^http:\/\//i, "https://") : "https://" + v;
  }

  // Déduit un nom lisible depuis l'adresse (le texte du chemin), sans ouvrir la page.
  function nameFromLink(u) {
    if (!u) return "";
    var url; try { url = new URL(u); } catch (e) { return ""; }
    var host = url.hostname.replace(/^www\./, "");
    var skip = /^(dp|gp|p|product|products|produit|produits|item|items|pd|fr|en|shop|collections|catalogue|article|articles|c|s|ref)$/i;
    var best = "", bestN = 0;
    url.pathname.split("/").forEach(function (seg) {
      if (!seg) return;
      var d = seg; try { d = decodeURIComponent(seg); } catch (e) {}
      d = d.replace(/\.(html?|php|aspx?)$/i, "");
      var words = d.split(/[-_+\s]+/).filter(function (w) {
        return w && !/^\d+$/.test(w) && !(w.length >= 8 && /\d/.test(w)) && !/^[a-z]?\d{5,}/i.test(w);
      });
      if (words.length === 1 && skip.test(words[0])) return;
      if (words.length > bestN) { best = words.join(" "); bestN = words.length; }
    });
    if (!best) return host;
    return best.charAt(0).toUpperCase() + best.slice(1);
  }

  // ——— Actions du propriétaire (chaque action recharge la liste) ———
  var store = {
    add: function (o) { return api("POST", "/api/mes-listes/" + listeId + "/envies", o).then(charger, echec); },
    update: function (id, o) { return api("PATCH", "/api/mes-listes/" + listeId + "/envies/" + id, o).then(charger, echec); },
    remove: function (id) { return api("DELETE", "/api/mes-listes/" + listeId + "/envies/" + id).then(charger, echec); },
    addSection: function (nom) { return api("POST", "/api/mes-listes/" + listeId + "/sections", { nom: nom }).then(charger, echec); },
    removeSection: function (key) { return api("DELETE", "/api/mes-listes/" + listeId + "/sections/" + key).then(charger, echec); },
    setOrder: function (keys) { return api("PUT", "/api/mes-listes/" + listeId + "/ordre", { ordre: keys }).then(charger, echec); },
    setWallpaper: function (id) { return api("PATCH", "/api/mes-listes/" + listeId, { fond: id }).catch(echec); },
    setDate: function (date) { return api("PATCH", "/api/mes-listes/" + listeId, { date_evenement: date || null }).then(charger, echec); }
  };
  function echec(e) {
    var msgs = {
      lien_invalide: "Ce lien n’est pas valable.", texte_invalide: "Le nom de l’envie est vide ou trop long.",
      prix_invalide: "Ce prix n’est pas valable.", nom_invalide: "Ce nom n’est pas valable."
    };
    status(msgs[e && e.message] || "Modification impossible pour l’instant. Réessayez dans un moment.", true);
    charger();
  }

  // ——— « Je le prends » (proches connectés) ———
  function prendre(it, cb) {
    cb.disabled = true;
    api("POST", "/api/listes/" + jeton + "/envies/" + it.id + "/prendre", {}).then(function () {
      status("C’est noté : « " + it.text + " » est réservé pour vous. Les autres proches le voient aussitôt.");
      charger();
    }, function (e) {
      if (e.status === 401) { location.href = "/?liste=" + jeton; return; }
      if (e.message === "prenom_requis") { cb.checked = false; cb.disabled = false; montrerProfil(); return; }
      status(e.status === 409 ? "Quelqu’un vient de prendre cette envie juste avant vous." : "Impossible d’enregistrer pour l’instant. Réessayez dans un moment.", true);
      charger();
    });
  }
  function rendre(it, cb) {
    var cles = mesCles();
    cb.disabled = true;
    // Réservation faite avec un compte : la session suffit. Avant les comptes : la clé gardée dans ce navigateur.
    api("DELETE", "/api/listes/" + jeton + "/envies/" + it.id + "/prendre", cles[it.id] ? { cle: cles[it.id] } : {}).then(function () {
      delete cles[it.id]; ecrire("wl_cles", cles);
      status("Annulé : « " + it.text + " » est de nouveau disponible.");
      charger();
    }, function () {
      status("Impossible d’annuler pour l’instant.", true);
      charger();
    });
  }

  // Prénom du compte : demandé une fois, affiché aux autres proches.
  function montrerProfil() {
    var f = $("profil");
    f.hidden = false;
    $("profilprenom").focus();
    f.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  function brancherProfil() {
    $("profil").addEventListener("submit", function (e) {
      e.preventDefault();
      var p = $("profilprenom").value.trim();
      if (!p) { $("profilprenom").focus(); return; }
      api("PATCH", "/api/moi", { prenom: p.slice(0, 40) }).then(function () { location.reload(); }, function () {
        status("Impossible d’enregistrer votre prénom pour l’instant.", true);
      });
    });
  }

  // ——— Filtres ———
  function passLvl(it) { return filt.lvl === "0" || String(it.level || 1) === filt.lvl; }
  function passPrice(it) {
    var f = filt.price;
    if (f === "all") return true;
    var p = typeof it.price === "number" ? it.price : null;
    if (f === "none") return p === null;
    if (p === null) return false;
    if (f === "lt25") return p < 25;
    if (f === "mid") return p >= 25 && p <= 100;
    if (f === "gt100") return p > 100;
    return true;
  }
  function buildSeg(el, key, opts) {
    var sig = JSON.stringify(opts);
    if (el._sig !== sig) {
      el._sig = sig; el.textContent = "";
      opts.forEach(function (o) {
        var b = document.createElement("button"); b.type = "button"; b.textContent = o[1]; b.dataset.v = o[0];
        b.addEventListener("click", function () { filt[key] = o[0]; render(); });
        el.appendChild(b);
      });
    }
    Array.prototype.forEach.call(el.children, function (b) {
      var on = b.dataset.v === filt[key];
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.classList.toggle("on", on);
    });
  }
  function closeMenus() {
    Array.prototype.forEach.call(document.querySelectorAll(".menu"), function (m) {
      m.querySelector(".panel").hidden = true;
      m.querySelector(".fbtn").setAttribute("aria-expanded", "false");
    });
  }
  function buildMenu(id, key, opts) {
    var m = $(id), btn = m.querySelector(".fbtn"), panel = m.querySelector(".panel");
    if (!m._built) {
      m._built = true;
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var wasClosed = panel.hidden;
        closeMenus();
        if (wasClosed) { panel.hidden = false; btn.setAttribute("aria-expanded", "true"); }
      });
      opts.forEach(function (o) {
        var b = document.createElement("button"); b.type = "button"; b.textContent = o[1]; b.dataset.v = o[0];
        b.setAttribute("role", "menuitemradio");
        b.addEventListener("click", function (e) { e.stopPropagation(); filt[key] = o[0]; closeMenus(); render(); btn.focus(); });
        panel.appendChild(b);
      });
    }
    Array.prototype.forEach.call(panel.children, function (b) {
      var on = b.dataset.v === filt[key];
      b.classList.toggle("on", on); b.setAttribute("aria-checked", on ? "true" : "false");
    });
    var sel = opts.filter(function (o) { return o[0] === filt[key]; })[0];
    btn.querySelector(".fv").textContent = sel ? sel[1] : "";
    btn.classList.toggle("active", key === "lvl" ? filt.lvl !== "0" : filt.price !== "all");
  }

  function moveSection(key, dir) {
    var keys = sections.map(function (s) { return s.key; });
    var i = keys.indexOf(key), j = i + dir;
    if (i < 0 || j < 0 || j >= keys.length) return;
    var tmp = keys[i]; keys[i] = keys[j]; keys[j] = tmp;
    store.setOrder(keys);
  }

  function buildEditRow(it) {
    var row = document.createElement("li"); row.className = "editing";
    var f = document.createElement("form");
    var l = document.createElement("input"); l.type = "text"; l.value = it.link || ""; l.placeholder = "Lien du produit"; l.maxLength = 500; l.inputMode = "url"; l.autocapitalize = "off"; l.setAttribute("aria-label", "Lien du produit");
    var t = document.createElement("input"); t.type = "text"; t.value = it.text || ""; t.placeholder = "Nom du produit"; t.maxLength = 120; t.setAttribute("aria-label", "Nom du produit");
    var cmt = document.createElement("input"); cmt.type = "text"; cmt.value = it.note || ""; cmt.placeholder = "Petit commentaire (taille, couleur…)"; cmt.maxLength = 140; cmt.setAttribute("aria-label", "Commentaire");
    var lv = document.createElement("select"); lv.setAttribute("aria-label", "Niveau d’envie");
    STAR_OPTS.forEach(function (o) {
      var op = document.createElement("option"); op.value = o[0]; op.textContent = o[1]; lv.appendChild(op);
    });
    lv.value = String(it.level || 1);
    var p = document.createElement("input"); p.type = "number"; p.value = typeof it.price === "number" ? String(it.price) : ""; p.placeholder = "Prix €"; p.min = "0"; p.step = "0.01"; p.inputMode = "decimal"; p.setAttribute("aria-label", "Prix en euros");
    var sv = document.createElement("button"); sv.type = "submit"; sv.className = "add"; sv.textContent = "Enregistrer";
    var cx = document.createElement("button"); cx.type = "button"; cx.className = "ghost"; cx.textContent = "Annuler";
    f.addEventListener("submit", function (e) {
      e.preventDefault();
      var link = normLink(l.value);
      var text = (t.value.trim() || nameFromLink(link)).slice(0, 120);
      if (!text) { t.focus(); return; }
      var price = p.value === "" ? null : Math.max(0, parseFloat(p.value) || 0);
      store.update(it.id, { texte: text, lien: link, note: cmt.value.trim().slice(0, 140), niveau: parseInt(lv.value, 10) || 1, prix: price });
      editing = null; render();
    });
    cx.addEventListener("click", function () { editing = null; render(); });
    f.appendChild(l); f.appendChild(t); f.appendChild(cmt); f.appendChild(lv); f.appendChild(p); f.appendChild(sv); f.appendChild(cx);
    row.appendChild(f);
    return row;
  }

  function buildSection(s) {
    var root = $("sections");
    var sec = document.createElement("section");
    var head = document.createElement("div"); head.className = "sec-head";
    var h = document.createElement("h2"); h.textContent = s.name;
    var right = document.createElement("div"); right.className = "sec-right";
    var meta = document.createElement("span"); meta.className = "sec-meta";
    right.appendChild(meta);
    var arrows = document.createElement("span"); arrows.className = "arrows";
    var up = document.createElement("button"); up.type = "button"; up.className = "del edit"; up.textContent = "↑";
    up.setAttribute("aria-label", "Monter la section " + s.name);
    up.addEventListener("click", function () { moveSection(s.key, -1); });
    var down = document.createElement("button"); down.type = "button"; down.className = "del edit"; down.textContent = "↓";
    down.setAttribute("aria-label", "Descendre la section " + s.name);
    down.addEventListener("click", function () { moveSection(s.key, 1); });
    arrows.appendChild(up); arrows.appendChild(down); right.appendChild(arrows);
    var plus = document.createElement("button"); plus.type = "button"; plus.className = "plus"; plus.textContent = "+";
    plus.setAttribute("aria-label", "Ajouter une envie dans " + s.name); plus.setAttribute("aria-expanded", "false");
    right.appendChild(plus);
    function closeForm() {
      form.hidden = true; plus.textContent = "+"; plus.setAttribute("aria-expanded", "false");
      plus.setAttribute("aria-label", "Ajouter une envie dans " + s.name);
    }
    plus.addEventListener("click", function () {
      if (form.hidden) {
        form.hidden = false; plus.textContent = "×"; plus.setAttribute("aria-expanded", "true");
        plus.setAttribute("aria-label", "Fermer le formulaire"); l.focus();
      } else { closeForm(); }
    });
    head.appendChild(h); head.appendChild(right);
    var ul = document.createElement("ul");

    var form = document.createElement("form"); form.hidden = true;
    var l = document.createElement("input"); l.type = "text"; l.placeholder = "Colle le lien du produit"; l.maxLength = 500; l.inputMode = "url"; l.autocapitalize = "off"; l.setAttribute("aria-label", "Lien du produit");
    var t = document.createElement("input"); t.type = "text"; t.placeholder = "Nom du produit (déduit du lien si vide)"; t.maxLength = 120; t.setAttribute("aria-label", "Nouvelle envie dans " + s.name);
    var cmt = document.createElement("input"); cmt.type = "text"; cmt.placeholder = "Petit commentaire (taille, couleur…)"; cmt.maxLength = 140; cmt.setAttribute("aria-label", "Commentaire");
    var lv = document.createElement("select"); lv.setAttribute("aria-label", "Niveau d’envie");
    STAR_OPTS.forEach(function (o) {
      var op = document.createElement("option"); op.value = o[0]; op.textContent = o[1]; if (o[0] === "2") op.selected = true; lv.appendChild(op);
    });
    var p = document.createElement("input"); p.type = "number"; p.placeholder = "Prix €"; p.min = "0"; p.step = "0.01"; p.inputMode = "decimal"; p.setAttribute("aria-label", "Prix en euros");
    var b = document.createElement("button"); b.type = "submit"; b.className = "add"; b.textContent = "Ajouter";

    t.addEventListener("input", function () { t.dataset.manual = t.value ? "1" : ""; });
    l.addEventListener("input", function () { if (!t.dataset.manual) t.value = nameFromLink(normLink(l.value)); });
    var note = document.createElement("p"); note.className = "formnote"; note.setAttribute("role", "status"); note.hidden = true;
    function setNote(msg) { note.textContent = msg || ""; note.hidden = !msg; }
    function resetForm() { t.dataset.manual = ""; t.value = ""; l.value = ""; cmt.value = ""; p.value = ""; lv.value = "2"; setNote(""); }

    form.appendChild(l); form.appendChild(t); form.appendChild(cmt); form.appendChild(note);
    var cancel = document.createElement("button"); cancel.type = "button"; cancel.className = "ghost"; cancel.textContent = "Annuler";
    cancel.addEventListener("click", function () { resetForm(); closeForm(); });
    form.appendChild(lv); form.appendChild(p); form.appendChild(b); form.appendChild(cancel);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var link = normLink(l.value);
      var text = (t.value.trim() || nameFromLink(link)).slice(0, 120);
      if (!text) { setNote("Ajoute un nom ou un lien."); t.focus(); return; }
      var price = p.value === "" ? null : Math.max(0, parseFloat(p.value) || 0);
      var o = { section_id: s.key, texte: text, prix: price, lien: link, niveau: parseInt(lv.value, 10) || 2 };
      var cm = cmt.value.trim(); if (cm) o.note = cm.slice(0, 140);
      store.add(o);
      resetForm(); closeForm();
    });

    sec.appendChild(head); sec.appendChild(ul); sec.appendChild(form);

    // Appui long sur la carte : propose de supprimer la section (propriétaire uniquement, comme chez Eloïse).
    var pressTimer = null, px = 0, py = 0, confirmEl = null;
    function stopPress() { clearTimeout(pressTimer); pressTimer = null; }
    function closeConfirm() { if (confirmEl) { confirmEl.remove(); confirmEl = null; } }
    function askDelete() {
      if (confirmEl || mode !== "proprio") return;
      var n = items.filter(function (i) { return i.section === s.key; }).length;
      confirmEl = document.createElement("div"); confirmEl.className = "confirm"; confirmEl.setAttribute("role", "alertdialog");
      var msg = document.createElement("p"); msg.className = "confirm-msg";
      msg.textContent = "Supprimer la section « " + s.name + " »" + (n ? " et ses " + n + (n > 1 ? " envies" : " envie") : "") + " ?";
      var yes = document.createElement("button"); yes.type = "button"; yes.className = "add"; yes.textContent = "Supprimer";
      var no = document.createElement("button"); no.type = "button"; no.className = "ghost"; no.textContent = "Annuler";
      var dismiss = setTimeout(closeConfirm, 8000);
      no.addEventListener("click", function () { clearTimeout(dismiss); closeConfirm(); });
      yes.addEventListener("click", function () { clearTimeout(dismiss); closeConfirm(); store.removeSection(s.key); });
      confirmEl.appendChild(msg); confirmEl.appendChild(yes); confirmEl.appendChild(no);
      sec.insertBefore(confirmEl, head.nextSibling);
      no.focus();
      if (navigator.vibrate) { try { navigator.vibrate(15); } catch (e) {} }
    }
    sec.addEventListener("pointerdown", function (e) {
      if (mode !== "proprio" || (e.pointerType === "mouse" && e.button !== 0)) return;
      if (e.target.closest && e.target.closest("button, a, input, select, textarea, label, form, .confirm")) return;
      px = e.clientX; py = e.clientY; stopPress();
      pressTimer = setTimeout(function () { pressTimer = null; askDelete(); }, 600);
    });
    sec.addEventListener("pointermove", function (e) { if (pressTimer && (Math.abs(e.clientX - px) > 10 || Math.abs(e.clientY - py) > 10)) stopPress(); });
    ["pointerup", "pointercancel", "pointerleave", "scroll"].forEach(function (ev) { sec.addEventListener(ev, stopPress); });
    sec.addEventListener("contextmenu", function (e) { if (mode === "proprio" && !(e.target.closest && e.target.closest("input, textarea"))) e.preventDefault(); });
    root.appendChild(sec);
    refs[s.key] = { el: sec, title: h, ul: ul, meta: meta, up: up, down: down };
  }

  function syncSections() {
    var keys = sections.map(function (s) { return s.key; });
    Object.keys(refs).forEach(function (k) {
      if (keys.indexOf(k) < 0) { refs[k].el.remove(); delete refs[k]; }
    });
    sections.forEach(function (s) {
      if (!refs[s.key]) buildSection(s);
      else if (refs[s.key].title.textContent !== s.name) refs[s.key].title.textContent = s.name;
    });
    var root = $("sections");
    var want = sections.map(function (s) { return refs[s.key].el; });
    var same = want.every(function (el, i) { return root.children[i] === el; });
    if (!same) want.forEach(function (el) { root.appendChild(el); });
  }

  function etoiles(level) {
    var lvl = Math.min(3, Math.max(1, level || 1));
    var badge = document.createElement("span"); badge.className = "stars"; badge.setAttribute("role", "img");
    badge.setAttribute("aria-label", lvl + (lvl > 1 ? " étoiles" : " étoile") + " sur 3");
    var on = document.createElement("span"); on.className = "on"; on.textContent = "★★★".slice(0, lvl);
    var off = document.createElement("span"); off.className = "off"; off.textContent = "★★★".slice(0, 3 - lvl);
    badge.appendChild(on); badge.appendChild(off);
    return badge;
  }

  function pastille(classe, texte) {
    var s = document.createElement("span"); s.className = classe; s.textContent = texte; return s;
  }

  function caseACocher(libelle, coche, onChange, classe) {
    var lab = document.createElement("label"); lab.className = "take" + (classe ? " " + classe : "");
    var cb = document.createElement("input"); cb.type = "checkbox"; cb.checked = coche;
    cb.addEventListener("change", function () { onChange(cb); });
    lab.appendChild(cb); lab.appendChild(document.createTextNode(libelle));
    return lab;
  }

  function render() {
    if (editing && !items.some(function (i) { return i.id === editing.id; })) editing = null;
    var keys = sections.map(function (s) { return s.key; });
    if (filt.cat !== "all" && keys.indexOf(filt.cat) < 0) filt.cat = "all";
    // Côté proches, les sections vides n'apparaissent pas dans les catégories.
    var visibles = mode === "proche"
      ? sections.filter(function (s) { return items.some(function (i) { return i.section === s.key; }); })
      : sections;
    buildSeg($("flt-cat"), "cat", [["all", "Toutes"]].concat(visibles.map(function (s) { return [s.key, s.name]; })));
    buildMenu("m-lvl", "lvl", LVL_OPTS);
    buildMenu("m-price", "price", PRICE_OPTS);
    var filtering = filt.lvl !== "0" || filt.price !== "all";
    var anyFilter = filtering || filt.cat !== "all";
    var cles = mode === "proche" ? mesCles() : {};

    var total = 0, n = 0, fcount = 0, ftotal = 0;
    sections.forEach(function (s, idx) {
      var r = refs[s.key]; if (!r) return;
      var list = items.filter(function (i) { return i.section === s.key; })
        .sort(function (a, b) { return (b.level || 1) - (a.level || 1) || a.idx - b.idx; });
      var shown = list.filter(function (it) { return passLvl(it) && passPrice(it); });
      var catOK = filt.cat === "all" || filt.cat === s.key;
      r.el.hidden = !(catOK && (!filtering || shown.length > 0 || filt.cat !== "all"));
      // Côté proches, une section vide n'a pas d'intérêt.
      if (mode === "proche" && !list.length) r.el.hidden = true;
      r.up.disabled = idx === 0; r.down.disabled = idx === sections.length - 1;
      r.el.dataset.tint = String(idx % 5);

      r.ul.textContent = "";
      if (!shown.length) {
        var li0 = document.createElement("li");
        var em = document.createElement("p"); em.className = "empty";
        em.textContent = list.length ? "Aucune envie ne correspond aux filtres." : (mode === "proche" ? "Rien ici pour l’instant." : "Rien ici pour l’instant. Touche + pour ajouter une première idée.");
        li0.appendChild(em); r.ul.appendChild(li0);
      }
      var sub = 0, gsub = 0;
      list.forEach(function (it) { if (typeof it.price === "number") gsub += it.price; });
      shown.forEach(function (it) {
        if (typeof it.price === "number") sub += it.price;
        if (editing && editing.id === it.id) {
          if (!editing.li) editing.li = buildEditRow(it);
          r.ul.appendChild(editing.li);
          return;
        }
        var li = document.createElement("li");
        if (it.recue) li.className = "recue"; else if (it.taken) li.className = "taken";
        var tx = document.createElement("span"); tx.className = "txt";
        var hasLink = typeof it.link === "string" && it.link.indexOf("https://") === 0;
        var nm = document.createElement(hasLink ? "a" : "span"); nm.className = "name"; nm.textContent = it.text;
        if (hasLink) { nm.href = it.link; nm.target = "_blank"; nm.rel = "noopener noreferrer"; }
        tx.appendChild(nm);
        if (typeof it.note === "string" && it.note) {
          var cn = document.createElement("span"); cn.className = "comment"; cn.textContent = it.note;
          tx.appendChild(cn);
        }
        var tags = document.createElement("span"); tags.className = "tags";
        tags.appendChild(etoiles(it.level));
        if (hasLink) {
          var host = ""; try { host = new URL(it.link).hostname.replace(/^www\./, ""); } catch (e) {}
          if (host) {
            var hs = document.createElement("a"); hs.href = it.link; hs.target = "_blank"; hs.rel = "noopener noreferrer";
            hs.textContent = host + " ↗"; hs.setAttribute("aria-label", "Ouvrir le lien : " + host);
            tags.appendChild(hs);
          }
        }
        if (mode === "proche") {
          if (visiteur.proprietaire) {
            // Sa propre liste vue par le lien public : rien à réserver, et « déjà pris » n'est pas envoyé.
          } else if (!it.taken) {
            if (visiteur.connecte) tags.appendChild(caseACocher("Je le prends", false, function (cb) { prendre(it, cb); }));
          } else if (it.aMoi || cles[it.id]) {
            tags.appendChild(caseACocher("Je le prends (décocher pour annuler)", true, function (cb) { rendre(it, cb); }, "mine"));
          } else {
            tags.appendChild(pastille("takenpill", it.prisPar ? "Déjà pris par " + it.prisPar : "Déjà pris"));
          }
        } else {
          // Propriétaire : le serveur n'envoie pas « déjà pris » (surprise préservée).
          tags.appendChild(caseACocher(it.recue ? "Reçu ✓" : "Reçu", it.recue, function (cb) { store.update(it.id, { recue: cb.checked }); }));
        }
        tx.appendChild(tags);
        li.appendChild(tx);
        if (typeof it.price === "number") {
          var pr = document.createElement("span"); pr.className = "price"; pr.textContent = eur(it.price);
          li.appendChild(pr);
        }
        var ed = document.createElement("button"); ed.type = "button"; ed.className = "del edit itemact"; ed.textContent = "✎";
        ed.setAttribute("aria-label", "Modifier « " + it.text + " »");
        ed.addEventListener("click", function () {
          editing = { id: it.id, li: null }; render();
          var first = editing && editing.li && editing.li.querySelector("input"); if (first) first.focus();
        });
        li.appendChild(ed);
        var del = document.createElement("button"); del.type = "button"; del.className = "del itemact"; del.textContent = "×";
        del.setAttribute("aria-label", "Supprimer « " + it.text + " »");
        del.addEventListener("click", function () { store.remove(it.id); });
        li.appendChild(del);
        r.ul.appendChild(li);
      });
      var filtered = filtering && shown.length !== list.length;
      r.meta.textContent = list.length
        ? ((filtered ? shown.length + " sur " + list.length : String(list.length)) + (list.length > 1 ? " envies" : " envie") + (sub ? " · " + eur(sub) : ""))
        : "";
      total += gsub; n += list.length;
      if (catOK) { fcount += shown.length; ftotal += sub; }
    });
    $("count").textContent = n;
    $("total").textContent = eur(total);

    $("fsum").hidden = !anyFilter;
    $("fsumtxt").textContent = fcount
      ? fcount + (fcount > 1 ? " envies affichées" : " envie affichée") + (ftotal ? " · " + eur(ftotal) : "")
      : "Aucune envie ne correspond.";
  }

  // Compte à rebours : vers la date de l'événement choisie pour la liste (« AAAA-MM-JJ »), sinon vers Noël.
  var MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  function dateEnFrancais(d, avecAnnee) {
    return (d.getDate() === 1 ? "1er" : d.getDate()) + " " + MOIS[d.getMonth()] + (avecAnnee ? " " + d.getFullYear() : "");
  }
  function countdown(dateEvt) {
    var now = new Date();
    var y = now.getFullYear();
    var today = new Date(y, now.getMonth(), now.getDate());
    var cible, libelle;
    var m = typeof dateEvt === "string" && dateEvt.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (m) {
      cible = new Date(+m[1], +m[2] - 1, +m[3]);
      libelle = "avant le " + dateEnFrancais(cible, cible.getFullYear() !== y);
    } else {
      cible = new Date(y, 11, 25);
      if (today > cible) cible = new Date(y + 1, 11, 25);
      libelle = "avant Noël";
    }
    var n = Math.round((cible - today) / 86400000);
    var avant = $("avant");
    if (n === 0) { $("days").textContent = "C’est aujourd’hui !"; avant.textContent = ""; avant.hidden = true; return; }
    avant.hidden = false;
    if (n < 0) { $("days").textContent = "Le " + dateEnFrancais(cible, cible.getFullYear() !== y); avant.textContent = "est passé"; return; }
    $("days").textContent = n + (n > 1 ? " jours" : " jour");
    avant.textContent = libelle;
  }

  // ——— Chargement des données ———
  function appliquer(d) {
    $("titre").textContent = d.titre;
    document.title = d.titre + " · Wishlist";
    applyWallpaper(d.fond);
    countdown(d.date_evenement);
    if (mode === "proprio") {
      $("datebar").hidden = false;
      if (document.activeElement !== $("dateevt")) $("dateevt").value = d.date_evenement || "";
      $("datenoel").hidden = !d.date_evenement;
    }
    sections = d.sections.map(function (s) { return { key: s.id, name: s.nom }; });
    items = d.envies.map(function (e, i) {
      return {
        id: e.id, section: e.section_id, text: e.texte, price: typeof e.prix === "number" ? e.prix : null,
        link: e.lien || "", level: e.niveau || 1, note: e.note || "", idx: i,
        taken: !!e.pris, prisPar: e.pris_par || "", aMoi: !!e.a_moi, recue: !!e.recue
      };
    });
    if (mode === "proche") majBarreProche(d);
    var proprio = $("proprio"), ligne = "";
    if (mode === "proprio") {
      var avec = d.partagee_avec || [];
      ligne = "Ma liste · " + (avec.length ? "partagée avec " + avec.join(", ") : "pas encore partagée (bouton Partager)");
    } else if (d.proprietaire) {
      ligne = "Ma liste, telle que mes proches la voient";
    } else if (d.de) {
      ligne = "Liste de " + d.de;
    }
    proprio.textContent = ligne; proprio.hidden = !ligne;
    $("meta").hidden = false; $("filters").hidden = false;
    syncSections(); render();
  }

  var chargeEnCours = null;
  function charger() {
    if (chargeEnCours) return chargeEnCours;
    var url = mode === "proche" ? "/api/listes/" + jeton : "/api/mes-listes/" + listeId;
    chargeEnCours = api("GET", url).then(appliquer, function (e) {
      if (e.status === 404) status(mode === "proche" ? "Cette liste n’existe pas ou plus. Vérifiez le lien reçu." : "Liste introuvable.", true);
      else status("Impossible de charger la liste pour l’instant.", true);
    }).then(function () { chargeEnCours = null; });
    return chargeEnCours;
  }

  // Mise à jour instantanée : la page se recharge dès qu'une autre personne modifie la liste.
  function ecouter() {
    if (flux) flux.close();
    if (typeof EventSource === "undefined") return;
    flux = new EventSource(mode === "proche" ? "/api/listes/" + jeton + "/flux" : "/api/mes-listes/" + listeId + "/flux");
    flux.addEventListener("maj", function () { charger(); });
  }

  // ——— Partager (repris d'Eloïse) : feuille de partage du téléphone, sinon copie du lien ———
  function partager() {
    var url = lienPartage || location.href;
    var titre = $("titre").textContent || "Wishlist";
    if (navigator.share) {
      navigator.share({ title: titre, text: titre, url: url }).catch(function (e) {
        if (!e || e.name !== "AbortError") copier(url);
      });
      return;
    }
    copier(url);
  }
  function copier(url) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () { toast("Lien copié : collez-le dans un message à vos proches."); }, function () { toast(url); });
    } else { toast(url); }
  }

  // ——— Partager (propriétaire) : lien + carnet de contacts + invitations par e-mail ———
  var carnet = [];        // contacts du propriétaire
  var envois = [];        // suivi : { liste_id, contact_id, envoyee_le, nombre } pour toutes mes listes
  var ptListe = null;     // liste choisie dans le panneau (par défaut, celle affichée)
  var partageBranche = false;

  function mesListesPartage() { return (moiCourant && moiCourant.listes) || []; }
  function listePartage() {
    return mesListesPartage().filter(function (l) { return l.id === ptListe; })[0] || { id: ptListe, titre: $("titre").textContent, lien: lienPartage };
  }
  function envoiDe(contactId, listeIdVoulue) {
    return envois.filter(function (i) { return i.contact_id === contactId && i.liste_id === listeIdVoulue; })[0];
  }

  function dateCourte(iso) {
    var d = new Date(iso);
    return isNaN(d) ? "" : d.toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  }
  function ptMessage(msg, erreur) { var el = $("pt-msg"); el.textContent = msg || ""; el.classList.toggle("erreur", !!erreur); }
  function cochesPartage() {
    return Array.prototype.map.call(document.querySelectorAll("#pt-contacts input:checked"), function (cb) { return cb.value; });
  }
  function majBoutonEnvoi() {
    var n = cochesPartage().length, b = $("pt-envoyer");
    var titre = listePartage().titre || "la liste";
    b.disabled = n === 0;
    b.textContent = n === 0 ? "Cochez au moins un proche"
      : "Envoyer « " + titre + " » à " + (n > 1 ? n + " proches" : "1 proche");
  }
  function dessinerContacts(cochesAvant) {
    var ul = $("pt-contacts");
    ul.textContent = "";
    $("pt-vide").hidden = carnet.length > 0;
    var listes = mesListesPartage();
    carnet.forEach(function (c) {
      var inv = envoiDe(c.id, ptListe);
      var li = document.createElement("li");
      var lab = document.createElement("label");
      var cb = document.createElement("input"); cb.type = "checkbox"; cb.value = c.id; cb.setAttribute("aria-label", "Inviter " + c.prenom);
      // Par défaut, on coche ceux qui n'ont pas encore reçu cette liste.
      cb.checked = cochesAvant ? cochesAvant.indexOf(c.id) >= 0 : !inv;
      cb.addEventListener("change", majBoutonEnvoi);
      var info = document.createElement("span"); info.className = "cinfo";
      var nom = document.createElement("span"); nom.className = "cnom"; nom.textContent = c.prenom;
      var mail = document.createElement("span"); mail.className = "cmail"; mail.textContent = c.email;
      var etat = document.createElement("span"); etat.className = "cetat" + (inv ? " ok" : "");
      etat.textContent = inv
        ? "« " + listePartage().titre + " » envoyée le " + dateCourte(inv.envoyee_le) + (inv.nombre > 1 ? " (" + inv.nombre + " envois)" : "")
        : "« " + listePartage().titre + " » pas encore envoyée";
      info.appendChild(nom); info.appendChild(mail);
      if (listes.length < 2) info.appendChild(etat); // avec plusieurs listes, les pastilles disent la même chose
      lab.appendChild(cb); lab.appendChild(info);
      var del = document.createElement("button"); del.type = "button"; del.className = "csuppr";
      del.textContent = "✕"; del.setAttribute("aria-label", "Retirer " + c.prenom + " du carnet"); del.title = "Retirer du carnet";
      del.addEventListener("click", function () {
        if (!confirm("Retirer " + c.prenom + " (" + c.email + ") de votre carnet ?")) return;
        api("DELETE", "/api/mes-contacts/" + c.id).then(function () {
          carnet = carnet.filter(function (x) { return x.id !== c.id; });
          envois = envois.filter(function (i) { return i.contact_id !== c.id; });
          dessinerContacts(cochesPartage()); majBoutonEnvoi();
        }, function () { ptMessage("Suppression impossible pour l’instant.", true); });
      });
      li.appendChild(lab); li.appendChild(del);
      // Suivi de toutes mes listes pour ce contact (seulement si j'en ai plusieurs).
      if (listes.length > 1) {
        var chips = document.createElement("div"); chips.className = "cchips";
        listes.forEach(function (l) {
          var e = envoiDe(c.id, l.id);
          var chip = document.createElement("button"); chip.type = "button";
          chip.className = "cchip" + (e ? " ok" : "") + (l.id === ptListe ? " sel" : "");
          chip.textContent = l.titre + (e ? " ✓ " + dateCourte(e.envoyee_le) : " : pas envoyée");
          chip.title = "Choisir la liste « " + l.titre + " »";
          chip.addEventListener("click", function () { choisirListePartage(l.id); });
          chips.appendChild(chip);
        });
        li.appendChild(chips);
      }
      ul.appendChild(li);
    });
    majBoutonEnvoi();
  }
  // Remplace le suivi d'une liste par celui que renvoie le serveur après un envoi.
  function majEnvoisListe(id, liste) {
    envois = envois.filter(function (i) { return i.liste_id !== id; })
      .concat((liste || []).map(function (i) { return { liste_id: id, contact_id: i.contact_id, envoyee_le: i.envoyee_le, nombre: i.nombre }; }));
  }

  // Choisir la liste à partager : lien, état de chaque contact et cases cochées suivent ce choix.
  function choisirListePartage(id) {
    ptListe = id;
    $("pt-liste").value = id;
    $("pt-lien").value = listePartage().lien || "";
    ptMessage("");
    dessinerContacts();
  }

  function ouvrirPartage() {
    var modal = $("partage");
    ptListe = listeId;
    var sel = $("pt-liste"), listes = mesListesPartage();
    sel.textContent = "";
    listes.forEach(function (l) {
      var op = document.createElement("option"); op.value = l.id; op.textContent = l.titre; sel.appendChild(op);
    });
    $("pt-choix").hidden = listes.length < 2;
    sel.value = ptListe;
    $("pt-lien").value = listePartage().lien || lienPartage;
    $("pt-de").value = lire("wl_signature", "") || (moiCourant && moiCourant.prenom) || "";
    ptMessage("");
    modal.hidden = false;
    $("pt-corps").scrollTop = 0;
    $("pt-fermer").focus();
    Promise.all([api("GET", "/api/mes-contacts"), api("GET", "/api/mes-invitations")]).then(function (r) {
      carnet = r[0].contacts; envois = r[1].invitations;
      dessinerContacts();
    }, function () { ptMessage("Impossible de charger vos contacts pour l’instant.", true); });
  }

  function brancherPartage() {
    if (partageBranche) return;
    partageBranche = true;
    var modal = $("partage");
    function fermer() { modal.hidden = true; $("share").focus(); }
    $("pt-fermer").addEventListener("click", fermer);
    modal.addEventListener("click", function (e) { if (e.target === modal) fermer(); });
    document.addEventListener("keydown", function (e) { if (!modal.hidden && e.key === "Escape") fermer(); });

    $("pt-copier").addEventListener("click", function () { copier(listePartage().lien || lienPartage); });
    if (navigator.share) {
      $("pt-autre").hidden = false;
      $("pt-autre").addEventListener("click", function () {
        var l = listePartage();
        navigator.share({ title: l.titre, text: l.titre, url: l.lien }).catch(function (e) { if (!e || e.name !== "AbortError") copier(l.lien); });
      });
    }
    $("pt-liste").addEventListener("change", function (e) { choisirListePartage(e.target.value); });
    // Téléphone : le clavier réduit l'écran ; on fait défiler le panneau pour garder le champ touché visible.
    function montrerChamp() {
      var el = document.activeElement, corps = $("pt-corps");
      if (modal.hidden || !el || !corps.contains(el) || !/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      var r = el.getBoundingClientRect(), z = corps.getBoundingClientRect();
      if (r.top < z.top + 8 || r.bottom > z.bottom - 8) corps.scrollTop += r.top - z.top - Math.max(8, (z.height - r.height) / 2);
    }
    ["pt-de", "pt-mot", "pt-prenom", "pt-email"].forEach(function (id) {
      $(id).addEventListener("focus", function () { montrerChamp(); setTimeout(montrerChamp, 350); });
    });
    window.addEventListener("resize", montrerChamp);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", montrerChamp);

    var form = $("pt-form");
    $("pt-ajouter").addEventListener("click", function () { form.hidden = false; $("pt-ajouter").hidden = true; $("pt-prenom").focus(); });
    function fermerForm() { form.hidden = true; $("pt-ajouter").hidden = false; $("pt-prenom").value = ""; $("pt-email").value = ""; }
    $("pt-annuler").addEventListener("click", fermerForm);
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var prenom = $("pt-prenom").value.trim(), email = $("pt-email").value.trim();
      if (!prenom) { $("pt-prenom").focus(); return; }
      if (!email || !$("pt-email").checkValidity()) { $("pt-email").focus(); ptMessage("Cette adresse e-mail n’est pas valable.", true); return; }
      var avant = cochesPartage();
      api("POST", "/api/mes-contacts", { prenom: prenom, email: email }).then(function (c) {
        carnet.push(c);
        carnet.sort(function (a, b) { return a.prenom.localeCompare(b.prenom, "fr", { sensitivity: "base" }); });
        avant.push(c.id); // le nouveau contact est coché d'office
        dessinerContacts(avant); fermerForm();
        ptMessage(c.prenom + " est ajouté(e) à votre carnet.");
      }, function (err) {
        var msgs = { votre_adresse: "C’est votre propre adresse : vous voyez déjà cette liste comme propriétaire. Pour essayer comme un proche, utilisez une autre adresse.", contact_existant: "Cette adresse est déjà dans votre carnet.", adresse_invalide: "Cette adresse e-mail n’est pas valable.", trop_de_contacts: "Votre carnet est plein (200 contacts)." };
        ptMessage(msgs[err.message] || "Ajout impossible pour l’instant.", true);
      });
    });

    $("pt-de").addEventListener("change", function () { ecrire("wl_signature", $("pt-de").value.trim().slice(0, 40)); });

    $("pt-envoyer").addEventListener("click", function () {
      var ids = cochesPartage();
      var de = $("pt-de").value.trim();
      if (!ids.length) return;
      if (!de) { $("pt-de").focus(); ptMessage("Indiquez votre prénom (« De la part de ») : il apparaît dans l’e-mail.", true); return; }
      if (ids.length > 20) { ptMessage("20 invitations au maximum par envoi.", true); return; }
      ecrire("wl_signature", de.slice(0, 40));
      var b = $("pt-envoyer"); b.disabled = true; b.textContent = "Envoi en cours…";
      ptMessage("");
      var cible = ptListe;
      api("POST", "/api/mes-listes/" + cible + "/invitations", { contacts: ids, de: de, message: $("pt-mot").value }).then(function (r) {
        majEnvoisListe(cible, r.invitations);
        if (cible === listeId) charger(); // met à jour « partagée avec … » sous le titre
        dessinerContacts(r.echecs);
        var n = r.envoyes.length;
        if (r.echecs.length) {
          ptMessage(n + " invitation" + (n > 1 ? "s envoyées" : " envoyée") + ", " + r.echecs.length + " non envoyée" + (r.echecs.length > 1 ? "s" : "") +
            (r.quota_atteint ? " : limite d’e-mails du jour atteinte, réessayez demain." : ". Réessayez dans un moment."), true);
        } else {
          ptMessage(n > 1 ? n + " invitations envoyées ✓" : "Invitation envoyée ✓");
          $("pt-mot").value = "";
        }
      }, function (err) {
        majBoutonEnvoi();
        ptMessage(err.message === "votre_adresse"
          ? "Décochez votre propre adresse : vous êtes la propriétaire de cette liste."
          : err.message === "quota_atteint"
          ? "La limite d’e-mails du jour est atteinte. Réessayez demain, ou copiez le lien."
          : "L’envoi n’a pas fonctionné. Réessayez dans un moment, ou copiez le lien.", true);
      });
    });
  }

  // ——— Démarrage : proche ———
  // Barre du proche : consultation sans compte, réservation avec compte, ou sa propre liste.
  function bouton(classe, href, texte) {
    var a = document.createElement("a"); a.className = classe + " small"; a.href = href; a.textContent = texte; return a;
  }
  // « Changer de compte » : déconnexion puis connexion depuis cette liste.
  function changerDeCompte() {
    var f = document.createElement("form"); f.method = "post"; f.action = "/deconnexion"; f.className = "inline";
    var h = document.createElement("input"); h.type = "hidden"; h.name = "liste"; h.value = jeton;
    var b = document.createElement("button"); b.type = "submit"; b.className = "ghost small"; b.textContent = "Changer de compte";
    f.appendChild(h); f.appendChild(b);
    return f;
  }
  var etatBarre = "";
  function majBarreProche(d) {
    visiteur = { connecte: !!d.connecte, proprietaire: !!d.proprietaire, prenom: d.prenom || null, email: d.email || null };
    var etat = JSON.stringify(visiteur);
    if (etat === etatBarre) return; // inchangé : on ne redessine pas
    etatBarre = etat;
    var msg = $("guestmsg"), act = $("guestact");
    act.textContent = "";
    if (visiteur.proprietaire) {
      msg.textContent = "Vous êtes connecté(e) avec " + d.email + ", le compte propriétaire de cette liste : vous la voyez telle que vos proches la voient, sans ce qu’ils ont déjà pris. Ce n’est pas vous ? Changez de compte.";
      act.appendChild(bouton("ghost", "/", "← Modifier ma liste"));
      act.appendChild(changerDeCompte());
    } else if (visiteur.connecte) {
      msg.textContent = "Bonjour" + (visiteur.prenom ? " " + visiteur.prenom : "") + " (" + d.email + ") ! Cochez « Je le prends » sur ce que vous offrez : les autres le voient aussitôt, sans doublon.";
      act.appendChild(bouton("ghost", "/", "← Toutes mes listes"));
      act.appendChild(changerDeCompte());
      $("profil").hidden = !!visiteur.prenom;
    } else {
      msg.textContent = "Vous consultez cette liste. Pour réserver un cadeau (« Je le prends »), connectez-vous ou créez votre compte gratuit : vous retrouverez toutes les listes partagées avec vous au même endroit.";
      act.appendChild(bouton("add", "/?liste=" + jeton, "Créer mon compte ou me connecter"));
    }
  }

  function demarrerProche() {
    $("guestbar").hidden = false;
    $("share").hidden = false;
    brancherProfil();
    status("");
    charger().then(ecouter);
  }

  // ——— Démarrage : propriétaire ———
  // Initiales affichées dans la barre du haut, déduites de l'adresse (eloise.guerci@… → EG).
  function initiales(email) {
    var parts = String(email || "").split("@")[0].split(/[._\-+]+/).filter(function (w) { return w; });
    if (!parts.length) return "•";
    return (parts[0].charAt(0) + (parts.length > 1 ? parts[parts.length - 1].charAt(0) : "")).toUpperCase();
  }

  function brancherBarreDuHaut(moi) {
    $("topbar").hidden = false;
    // Le prénom du compte (ou, à défaut, les initiales de l'adresse) : on sait toujours avec quel compte on est connecté.
    var ini = moi.prenom ? moi.prenom.trim() : initiales(moi.email);
    var authBtn = $("auth");
    if (moi.prenom) authBtn.classList.add("nom");
    $("authtxt").textContent = ini;
    authBtn.setAttribute("aria-label", "Connecté(e) avec " + moi.email + ". Se déconnecter");
    authBtn.title = moi.email;

    // Déconnexion avec confirmation.
    var modal = $("signout"), soNo = $("so-no"), soYes = $("so-yes");
    function fermer() { modal.hidden = true; authBtn.focus(); }
    authBtn.addEventListener("click", function () { modal.hidden = false; soNo.focus(); });
    soNo.addEventListener("click", fermer);
    modal.addEventListener("click", function (e) { if (e.target === modal) fermer(); });
    document.addEventListener("keydown", function (e) {
      if (modal.hidden) return;
      if (e.key === "Escape") fermer();
      else if (e.key === "Tab") { e.preventDefault(); (document.activeElement === soNo ? soYes : soNo).focus(); }
    });

    // Choix du fond d'écran, enregistré pour la liste : tous les proches le voient.
    var sheet = $("wpsheet"), wpbtn = $("wpbtn");
    WALLPAPERS.forEach(function (w) {
      var b = document.createElement("button"); b.type = "button"; b.className = "wp-opt"; b.dataset.id = w.id;
      var pv = document.createElement("span"); pv.className = "wp-prev"; pv.style.background = w.thumb || (w.bg === "none" ? "var(--bg)" : w.bg);
      var nm = document.createElement("span"); nm.className = "wp-name"; nm.textContent = w.name;
      b.appendChild(pv); b.appendChild(nm);
      b.addEventListener("click", function (e) {
        e.stopPropagation(); applyWallpaper(w.id);
        if (listeId) store.setWallpaper(w.id);
      });
      sheet.appendChild(b);
    });
    applyWallpaper(lire("wl-wp", "cream"));
    function fermerFonds() { sheet.hidden = true; wpbtn.setAttribute("aria-expanded", "false"); }
    wpbtn.addEventListener("click", function (e) {
      e.stopPropagation();
      sheet.hidden = !sheet.hidden; wpbtn.setAttribute("aria-expanded", sheet.hidden ? "false" : "true");
    });
    sheet.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("click", fermerFonds);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") fermerFonds(); });
  }

  function ouvrirListe(id, moi) {
    listeId = id; ecrire("wl_liste", id);
    var l = moi.listes.filter(function (x) { return x.id === id; })[0];
    lienPartage = l ? l.lien : "";
    $("share").hidden = false; $("wpbtn").hidden = false;
    $("start").hidden = true; $("adder").hidden = false;
    var sel = $("choixliste");
    sel.textContent = "";
    var g1 = document.createElement("optgroup"); g1.label = "Mes listes";
    moi.listes.forEach(function (x) {
      var op = document.createElement("option"); op.value = x.id; op.textContent = x.titre; if (x.id === id) op.selected = true; g1.appendChild(op);
    });
    sel.appendChild(g1);
    if (moi.partagees.length) {
      var g2 = document.createElement("optgroup"); g2.label = "Partagées avec moi";
      moi.partagees.forEach(function (x) {
        var op = document.createElement("option"); op.value = "l:" + x.lien; op.textContent = x.titre + " (" + x.de + ")"; g2.appendChild(op);
      });
      sel.appendChild(g2);
    }
    sel.hidden = moi.listes.length + moi.partagees.length < 2;
    status("Vos proches cochent « Je le prends », mais vous ne le voyez pas : la surprise est préservée. Touchez le bouton Partager pour inviter vos proches par e-mail ou copier le lien. Appui long sur une section pour la supprimer.");
    charger().then(ecouter);
  }

  function demarrerProprio() {
    document.body.classList.remove("ro");
    api("GET", "/api/moi").then(function (moi) {
      $("ownerbar").hidden = false;
      brancherBarreDuHaut(moi);

      moiCourant = moi;
      brancherProfil();
      if (!moi.prenom) $("profil").hidden = false;
      $("choixliste").addEventListener("change", function (e) {
        var v = e.target.value;
        if (v.indexOf("l:") === 0) location.href = v.slice(2); else ouvrirListe(v, moi);
      });
      // Date de l'événement : vide = compte à rebours vers Noël.
      $("dateevt").addEventListener("change", function (e) {
        var v = e.target.value;
        if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
        if (listeId) store.setDate(v);
      });
      $("datenoel").addEventListener("click", function () { $("dateevt").value = ""; if (listeId) store.setDate(""); });
      $("nouvelleliste").addEventListener("click", function () { $("formliste").hidden = false; $("nomliste").focus(); });
      $("annulerliste").addEventListener("click", function () { $("formliste").hidden = true; $("nomliste").value = ""; });
      $("formliste").addEventListener("submit", function (e) {
        e.preventDefault();
        var nom = $("nomliste").value.trim(); if (!nom) { $("nomliste").focus(); return; }
        api("POST", "/api/mes-listes", { titre: nom }).then(function (l) { ecrire("wl_liste", l.id); location.reload(); }, echec);
      });

      if (!moi.listes.length) {
        $("start").hidden = false;
        $("importbloc").hidden = !moi.import_possible;
        if (moi.partagees.length) {
          $("partageesbloc").hidden = false;
          var ul = $("partageesliste");
          moi.partagees.forEach(function (x) {
            var li = document.createElement("li"), a = document.createElement("a"), de = document.createElement("span");
            a.href = x.lien; a.textContent = x.titre; de.textContent = "de " + x.de;
            a.appendChild(de); li.appendChild(a); ul.appendChild(li);
          });
        }
        $("ownerbar").hidden = true;
        $("wpbtn").hidden = true; // pas de liste, pas de fond à enregistrer
        status("");
        $("formpremiere").addEventListener("submit", function (e) {
          e.preventDefault();
          var nom = $("nompremiere").value.trim() || "Ma liste";
          api("POST", "/api/mes-listes", { titre: nom }).then(function (l) { ecrire("wl_liste", l.id); location.reload(); }, echec);
        });
        $("importer").addEventListener("click", function () {
          var b = $("importer"); b.disabled = true; b.textContent = "Reprise en cours…";
          api("POST", "/api/mes-listes/import-firebase", { titre: "Ma liste de Noël" }).then(function (r) {
            ecrire("wl_liste", r.id); location.reload();
          }, function () {
            b.disabled = false; b.textContent = "Reprendre ma liste de l'ancienne version";
            status("La reprise n’a pas fonctionné. Réessayez dans un moment.", true);
          });
        });
        return;
      }
      var voulue = lire("wl_liste", null);
      var existe = moi.listes.some(function (x) { return x.id === voulue; });
      ouvrirListe(existe ? voulue : moi.listes[0].id, moi);
    }).catch(function () {});
  }

  function wireStatic() {
    var btn = $("newsec"), form = $("secform"), input = $("secname");
    btn.addEventListener("click", function () { btn.hidden = true; form.hidden = false; input.focus(); });
    $("seccancel").addEventListener("click", function () { form.hidden = true; btn.hidden = false; input.value = ""; });
    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var name = input.value.trim();
      if (!name) { input.focus(); return; }
      store.addSection(name.slice(0, 30));
      input.value = ""; form.hidden = true; btn.hidden = false;
    });
    $("share").addEventListener("click", function () {
      if (mode === "proprio" && listeId) { brancherPartage(); ouvrirPartage(); } else partager();
    });
    $("freset").addEventListener("click", function () { filt = { cat: "all", lvl: "0", price: "all" }; render(); });
    document.addEventListener("click", closeMenus);
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenus(); });
    // Revenir sur l'onglet recharge la liste (au cas où le flux aurait été coupé).
    document.addEventListener("visibilitychange", function () { if (!document.hidden && (listeId || jeton)) charger(); });
  }

  function init() {
    applyWallpaper(lire("wl-wp", "cream")); // dernier fond vu, en attendant celui de la liste
    wireStatic(); countdown();
    if (mode === "proche") demarrerProche(); else demarrerProprio();
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(function () {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
