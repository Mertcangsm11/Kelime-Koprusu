// Kelime Köprüsü — Akşam Düellosu ve Wordle ile aynı oda kodunu, isimleri ve avatarları kullanır.
// Kendi verisi yalnızca "kopru" altında durur; diğer iki oyunun verisine dokunmaz.
import { firebaseConfig } from "./config.js?v=1";
import { AV, AV_LBL, DEFAULT_AV, EDITOR_TABS, avatarSVG, normalizeAv } from "./avatar.js?v=1";
import { LISTE, ORTAK, HAVUZ } from "./kelimeler.js?v=1";

/* ===== Sabitler ===== */
const ABC = "abcçdefgğhıijklmnoöprsştuüvyz";
const KEYS = ["ertyuıopğü", "asdfghjklşi", "zcvbnmöç"];
const IDS = ["m", "e"], DEFAULT_NAMES = { m: "1. Oyuncu", e: "2. Oyuncu" };
const REACTS = ["😂", "🔥", "😏", "❤️", "🤍", "😘", "💋", "😤", "👀", "🥱"];
const params = new URLSearchParams(location.search);
const LOCAL = params.has("local"), TEST = params.has("test") || LOCAL;
const ROOM_KEY = "duello-room", ME_KEY = "duello-me";
const validRoom = (c) => /^[A-Za-z0-9_-]{6,40}$/.test(c || "");
function getRoom() {
  if (LOCAL) return "yerel-deneme";
  let h = ""; try { h = decodeURIComponent(location.hash.slice(1)).trim(); } catch {}
  if (validRoom(h)) { try { localStorage.setItem(ROOM_KEY, h); } catch {} return h; }
  const s = localStorage.getItem(ROOM_KEY);
  return validRoom(s) ? s : null;
}
const ROOM = getRoom();
const fullPath = (p) => `rooms/${ROOM}/` + (p === "users" || p.startsWith("users/") ? p : `${TEST ? "test" : "live"}/${p}`);
const store = TEST ? sessionStorage : localStorage;
const other = (id) => (id === "m" ? "e" : "m");
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const up = (s) => String(s ?? "").toLocaleUpperCase("tr");
let db = null;
const now = () => (db ? db.now() : Date.now());

/* ===== Veritabanı ===== */
async function makeFirebase(cfg) {
  const V = "10.12.2";
  const A = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-app.js`);
  const F = await import(`https://www.gstatic.com/firebasejs/${V}/firebase-database.js`);
  const d = F.getDatabase(A.initializeApp(cfg));
  let off = 0, connT = null;
  F.onValue(F.ref(d, ".info/serverTimeOffset"), (s) => { off = s.val() || 0; });
  F.onValue(F.ref(d, ".info/connected"), (s) => {
    clearTimeout(connT);
    if (s.val()) setConn(true); else connT = setTimeout(() => setConn(false), 4000);
  });
  const r = (p) => F.ref(d, fullPath(p));
  return {
    now: () => Date.now() + off,
    on: (p, cb) => F.onValue(r(p), (s) => cb(s.val()), () => toast("Bu odanın verisi okunamadı", 6000)),
    get: async (p) => (await F.get(r(p))).val(),
    set: (p, v) => F.set(r(p), v),
    update: (p, v) => F.update(r(p), v),
    remove: (p) => F.remove(r(p)),
    push: (p, v) => F.push(r(p), v),
    tx: (p, fn) => F.runTransaction(r(p), fn),
  };
}
function makeLocal() {
  const KEY = "duello-local-db";
  const clone = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  let tree = load();
  const subs = new Set();
  const split = (p) => fullPath(p).split("/").filter(Boolean);
  const getAt = (p) => { let c = tree; for (const k of split(p)) { if (c == null || typeof c !== "object") return null; c = c[k]; } return c === undefined ? null : c; };
  const setAt = (p, v) => {
    const ks = split(p); let c = tree;
    for (let i = 0; i < ks.length - 1; i++) { if (c[ks[i]] == null || typeof c[ks[i]] !== "object") c[ks[i]] = {}; c = c[ks[i]]; }
    if (v == null) delete c[ks[ks.length - 1]]; else c[ks[ks.length - 1]] = clone(v);
  };
  const notify = () => { for (const s of subs) { const v = clone(getAt(s.p)), j = JSON.stringify(v); if (j !== s.last) { s.last = j; s.cb(v); } } };
  const commit = () => { localStorage.setItem(KEY, JSON.stringify(tree)); notify(); };
  window.addEventListener("storage", (e) => { if (e.key === KEY) { tree = load(); notify(); } });
  return {
    now: () => Date.now(),
    on: (p, cb) => { const s = { p, cb, last: undefined }; subs.add(s); setTimeout(() => { const v = clone(getAt(p)); s.last = JSON.stringify(v); cb(v); }); return () => subs.delete(s); },
    get: async (p) => { tree = load(); return clone(getAt(p)); },
    set: async (p, v) => { tree = load(); setAt(p, v); commit(); },
    update: async (p, o) => { tree = load(); for (const k in o) setAt(p + "/" + k, o[k]); commit(); },
    remove: async (p) => { tree = load(); setAt(p, null); commit(); },
    push: async (p, v) => { tree = load(); setAt(p + "/" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), v); commit(); },
    tx: async (p, fn) => { tree = load(); const nv = fn(clone(getAt(p))); if (nv !== undefined) { setAt(p, nv); commit(); return { committed: true }; } return { committed: false }; },
  };
}

/* ===== Kelime yolları ===== */
function* komsular(w, izin) {
  for (let i = 0; i < 4; i++) for (const c of ABC) if (c !== w[i]) { const x = w.slice(0, i) + c + w.slice(i + 1); if (izin(x)) yield x; }
}
// a'dan b'ye en kısa yol (a dahil dizi) ya da null. "yasak": bu turda yazılmış kelimeler.
function yolBul(a, b, yasak = new Set(), liste = LISTE) {
  if (a === b) return [a];
  const once = new Map([[a, null]]), q = [a];
  for (let k = 0; k < q.length; k++) for (const x of komsular(q[k], (x) => x === b || (liste.has(x) && !yasak.has(x)))) {
    if (once.has(x)) continue;
    once.set(x, q[k]);
    if (x === b) { const y = []; for (let c = b; c; c = once.get(c)) y.unshift(c); return y; }
    q.push(x);
  }
  return null;
}
// "bas" kelimesine herkesin bildiği kelimelerle 3–5 adım uzaklıktaki havuz kelimelerinden biri
function uygunEs(bas, haric) {
  const u = new Map([[bas, 0]]), q = [bas];
  for (let k = 0; k < q.length; k++) { const d = u.get(q[k]); if (d < 5) for (const x of komsular(q[k], (x) => ORTAK.has(x))) if (!u.has(x)) { u.set(x, d + 1); q.push(x); } }
  const s = HAVUZ.filter((w) => u.get(w) >= 3 && w !== haric);
  return s.length ? rast(s) : null;
}
const rast = (a) => a[Math.floor(Math.random() * a.length)];
function rastgeleCift() { for (;;) { const a = rast(HAVUZ), b = uygunEs(a); if (b) return { a, b }; } }

/* ===== Durum =====
   kopru/kurulum : { a, b, ilk: "m"|"e", tek, son }   — ikisi de canlı görür ve değiştirir
   kopru/oyun    : { id, a, b, ilk, tek, h: [{ w, by, i }], ip: { t: "h"|"k", i, w, ts }, son: { k: "tamam"|"bitti", by } }
   kopru/gecmis  : { [oyun id]: { a, b, n, k } }   — yalnızca son turlar listesi için */
const S = { me: null, users: {}, usersLoaded: false, kur: null, oyun: null, gecmis: {}, yuk: {}, page: "oyun", ed: null, sec: -1, harf: "", emin: false, yeni: "", tray: false, pop: false, ip: null, ipT: null, seenReact: null, draft: null, avTab: "yuz", editNames: false, bot: false, botT: null, mesgul: false, kutlanan: null };
const name = (id) => S.users?.[id]?.name || DEFAULT_NAMES[id];
const avOf = (id) => normalizeAv(S.users?.[id]?.av, DEFAULT_AV[id]);
const avHTML = (id, size, cls = "") => `<span class="av ${cls}">${avatarSVG(avOf(id), size)}</span>`;
const namesSet = () => !!(S.users?.m?.name && S.users?.e?.name);
const hamleler = (o) => Object.values(o?.h || {});
const suan = (o) => hamleler(o).at(-1)?.w || o.a;
const sirada = (o) => (hamleler(o).length % 2 ? other(o.ilk) : o.ilk);
const yazilan = (o) => new Set([o.a, ...hamleler(o).map((x) => x.w)]);
const banaMi = (o) => o.tek || sirada(o) === S.me;
let kalanC = {};   // aynı konum için yolu bir kez hesapla
function kalanYol(o) {
  const k = o.id + hamleler(o).map((x) => x.w).join();
  if (kalanC.k !== k) kalanC = { k, y: yolBul(suan(o), o.b, yazilan(o)) };
  return kalanC.y;
}
// İpucu: önce herkesin bildiği kelimelerden geçen yol, yoksa tüm liste
const ipucuYolu = (o) => yolBul(suan(o), o.b, yazilan(o), ORTAK) || kalanYol(o);
// Geri alma: son yazan (tek telefonda herkes); hedefe yol kalmadıysa herkes.
function geriAlinir(o) {
  const s = hamleler(o).at(-1);
  if (!s || o.son) return false;
  return o.tek || s.by === S.me || !kalanYol(o);
}

/* ===== Görünümler ===== */
const logo = `<div class="logo">Kelime Köprüsü</div>`;
const giris = (ic) => `<div class="center" style="padding-top:8vh">${logo}${ic}</div>`;
const viewRoom = () => giris(`<div class="card" style="margin-top:24px;text-align:left"><h2>Oyun kodu</h2>
  <p class="mut small" style="margin-top:6px">Akşam Düellosu'nda kullandığınız kodu gir. İsimler ve avatarlar oradan gelir.</p>
  <form data-act="roomform"><label class="field"><input id="roomin" aria-label="Oyun kodu" autocomplete="off" autocapitalize="off" placeholder="Oyun kodu"></label>
  <p class="small hata" id="roomerr"></p><button class="btn" type="submit">Devam</button></form></div>`);
const viewNames = () => giris(`<div class="card" style="margin-top:24px;text-align:left"><h2>Oyuncuların isimleri</h2>
  <p class="mut small" style="margin-top:6px">Diğer oyunlarda da aynı isimler görünür.</p>
  <form data-act="namesform">${IDS.map((id) => `<label class="field"><span>${DEFAULT_NAMES[id]}</span><input id="nm-${id}" maxlength="20" value="${esc(S.users?.[id]?.name || "")}" placeholder="İsim"></label>`).join("")}
  <p class="small hata" id="nmerr"></p><button class="btn" type="submit">Kaydet</button></form></div>`);
const viewSelect = () => giris(`<h2 style="margin-top:28px">Kullanıcını seç</h2><p class="mut small">Bu seçim bu telefonda hatırlanır.</p>
  <div class="pick">${IDS.map((id) => `<button data-act="pick" data-id="${id}">${avHTML(id, 96)}<span>${esc(name(id))}</span></button>`).join("")}</div>
  <button class="btn ghost" style="margin-top:18px" data-act="editnames">İsimleri düzenle</button>`);

function header() {
  const t = TEST ? `<div class="testbar">🧪 TEST, gerçek oyunu etkilemez <button data-act="bot">🤖 Bot: ${S.bot ? "Açık" : "Kapalı"}</button><button data-act="reset">♻️ Sıfırla</button><button data-act="switch">👥 Değiştir</button></div>` : "";
  return `${t}<div class="ust"><button class="ic" data-act="tray" aria-label="Emoji gönder" aria-expanded="${S.tray}">😊</button><div class="ttl">Kelime Köprüsü</div>
  <button class="ic" data-act="page" data-p="profil" aria-label="Profilim">${avHTML(S.me, 36)}</button>
  <div class="emo ${S.tray ? "open" : ""}">${REACTS.map((e) => `<button data-act="react" data-e="${e}" aria-label="${e} gönder">${e}</button>`).join("")}</div></div>`;
}
function klavye(yaz, pasif, ok) {
  const b = (c) => `<button data-k="${c}">${up(c)}</button>`;
  return `<div class="kb ${pasif ? "pasif" : ""}"><div class="kr">${[...KEYS[0]].map(b).join("")}</div><div class="kr">${[...KEYS[1]].map(b).join("")}</div>
  <div class="kr"><button class="w" data-k="back">Sil</button>${[...KEYS[2]].map(b).join("")}<button class="w yazb" data-k="enter" ${ok ? "" : 'style="opacity:.5"'}>${yaz}</button></div></div>`;
}
// Yazılan kelimeler: değişen harf, onu yazanın renginde
function izler(o) {
  return `<div class="izler">${[{ w: o.a, i: -1 }, ...hamleler(o)].map((x, n) => `${n ? '<span class="ok">➜</span>' : ""}<span class="iz">${[...x.w].map((c, i) => (i === x.i ? `<span class="k-${x.by}">${up(c)}</span>` : up(c))).join("")}</span>`).join("")}</div>`;
}
const duz = (y) => y.map((w) => `<span class="iz">${up(w)}</span>`).join(' <span class="ok">➜</span> ');

function viewKurulum() {
  const k = S.kur;
  const satir = (f, ad) => {
    const ed = S.ed?.f === f, w = ed ? S.ed.t : k[f] || "";
    return `<div class="lb"><span>${ad}</span><button class="zar" data-act="zar" data-f="${f}" aria-label="${ad} için rastgele seç">🎲</button></div>
    <button class="hk" data-act="duzenle" data-f="${f}" aria-label="${ad}: ${up(w) || "boş"}. Değiştirmek için dokun">${[0, 1, 2, 3].map((i) => `<span class="sl ${w[i] ? "" : "bos"} ${ed && i === w.length ? "imlec" : ""}">${up(w[i] || "")}</span>`).join("")}</button>`;
  };
  const sorun = kurSorun(k);
  const y = sorun ? null : yolBul(k.a, k.b);
  const yok = [k.a, k.b].filter((w) => w && !LISTE.has(w));
  const uyari = [yok.length && `⚠️ ${yok.map(up).join(" ve ")} sözlükte yok.`, !sorun && !y && `${yok.length ? "" : "⚠️ "}Bu ikisi arasında yol yok, bitiremeyebilirsiniz.`].filter(Boolean).join("<br>");
  const bilgi = [uyari && `<p class="bilgi uyari">${uyari}</p>`, (sorun || y) && `<p class="bilgi">${sorun || `En kısa yol ${y.length - 1} adım`}</p>`].filter(Boolean).join("");
  const seg = (f, l) => `<div class="seg">${l.map(([v, t]) => `<button class="${k[f] === v ? "on" : ""}" aria-pressed="${k[f] === v}" data-act="ayar" data-f="${f}" data-v="${v}">${t}</button>`).join("")}</div>`;
  const tahta = `<div class="tahta kur">${satir("a", "İlk kelime")}<div class="as">↓</div>${satir("b", "Gidilecek kelime")}</div>`;
  if (S.ed) return `${header()}${tahta}<p class="bilgi">4 harfli kelimeyi yaz</p>${klavye("Tamam", false, S.ed.t.length === 4)}`;
  return `${header()}${tahta}${bilgi}
  <button class="btn ghost ara" data-act="rastgele">🎲 Rastgele kelimeler</button>
  <div class="card ayar">${k.tek ? "" : `<span>İlk yazan</span>${seg("ilk", IDS.map((id) => [id, esc(name(id))]))}`}
  <span>Telefon</span>${seg("tek", [[false, "Ayrı ayrı"], [true, "Tek telefon"]])}</div>
  <p class="bilgi">Sırayla birer harf değiştirip hedefe birlikte ulaşın.</p>
  <button class="btn ara" data-act="baslat" ${sorun ? "disabled" : ""}>Başlat</button>${sonTurlar()}`;
}
function kurSorun(k) {
  if (!k.a || !k.b) return "İki kelimeyi de seç";
  return k.a === k.b ? "İki kelime aynı olamaz" : "";
}
function sonTurlar() {
  const l = Object.entries(S.gecmis).filter(([, g]) => !g.sil).sort((x, y) => (x[0] < y[0] ? 1 : -1)).slice(0, 6); if (!l.length) return "";
  return `<div class="card"><h3>Son turlar</h3>${l.map(([id, g]) => `<div class="kay"><button class="sil" data-act="tursil" data-id="${id}" aria-label="${up(g.a)} ${up(g.b)} turunu sil">Sil</button><div class="ge"><span class="iz">${up(g.a)} ➜ ${up(g.b)}</span><span>${g.k === "tamam" ? `${g.n} adım` : "Yarım kaldı"}</span></div></div>`).join("")}</div>`;
}
const ETIKET = { geri: "↩︎ Geri al", bitir: "Turu bitir" };
function eminIptal() {   // başka yere dokununca "Emin misin?" eski haline döner
  const b = $(".alet .emin"); if (b) { b.classList.remove("emin"); b.textContent = ETIKET[S.emin]; }
  S.emin = false;
}
function altYazi(o) {
  const ip = S.ip, y = kalanYol(o), n = hamleler(o).length, ben = banaMi(o);
  return ip ? `<b class="ipy">İpucu: ${ip.t === "k" ? up(ip.w) : `${ip.i + 1}. harfi değiştir`}</b>` : !y ? (n && yolBul(o.a, o.b) ? "Buradan hedefe yol yok, son kelimeyi geri alın" : "Bu ikisi arasında yol yok, bitiremeyebilirsiniz") : !ben ? `${n} adım atıldı` : S.sec < 0 ? "Değiştireceğin harfe dokun" : !S.harf ? "Şimdi yeni harfi seç" : `${up(yeniKelime(o))} için Yaz'a bas`;
}
function viewOyun() {
  const o = S.oyun, w = suan(o), sr = sirada(o), ben = banaMi(o), y = kalanYol(o), n = hamleler(o).length, ip = S.ip;
  const alt = altYazi(o);
  const ust = o.tek ? IDS.map((id) => esc(name(id))).join(" ❤️ ") : ben ? "Sıra sende" : `${esc(name(sr))} düşünüyor<span class="dots"></span>`;
  const sl = [0, 1, 2, 3].map((i) => {
    const s = S.sec === i, c = s && S.harf ? S.harf : w[i];
    return `<button class="sl ${s ? "sec" : ""} ${c === o.b[i] ? "tam" : ""} ${ip?.i === i ? "ipucu" : ""} ${S.yeni === o.id + n && hamleler(o).at(-1)?.i === i ? "yaz" : ""} ${s && S.harf ? "k-" + sr : ""}" data-act="sec" data-i="${i}" aria-label="${i + 1}. harf ${up(c)}" ${ben ? "" : "disabled"}>${up(c)}</button>`;
  }).join("");
  S.yeni = "";
  return `${header()}<div class="sira">${o.tek ? `<span class="ikili">${IDS.map((id) => avHTML(id, 42)).join("")}</span>` : avHTML(sr, 42, ben ? "" : "pulse")}<div class="g">${ust}<small>${alt}</small></div></div>
  <div class="tahta"><div class="yol"><b>${up(o.a)}</b> ➜ <b>${up(o.b)}</b></div><div class="hk" id="hk">${sl}</div>${izler(o)}</div>
  <div class="alet"><div class="ipk"><button data-act="ipucu" aria-haspopup="true" ${ben && y ? "" : "disabled"}>💡 İpucu<small>basılı tut: seçenekler</small></button>
  <div class="pop-i ${S.pop && ben && y ? "open" : ""}"><button data-act="ipsec" data-t="h">🔠 Harf ipucusu</button><button data-act="ipsec" data-t="k">ℹ️ Kelime ipucusu</button></div></div><button data-act="geri" class="${S.emin === "geri" ? "emin" : ""}" ${geriAlinir(o) ? "" : "disabled"}>${S.emin === "geri" ? "Emin misin?" : ETIKET.geri}</button>
  <button data-act="bitir" class="${S.emin === "bitir" ? "emin" : ""}">${S.emin === "bitir" ? "Emin misin?" : ETIKET.bitir}</button></div>
  ${klavye("Yaz", !ben, S.sec >= 0 && S.harf)}`;
}
function viewSonuc() {
  const o = S.oyun, n = hamleler(o).length, ok = o.son.k === "tamam", y = yolBul(o.a, o.b), bil = yolBul(o.a, o.b, undefined, ORTAK);
  const bas = ok ? `<div>${avHTML("m", 70)} ${avHTML("e", 70)}</div><h2>${n} adımda ulaştınız!</h2><p class="mut">${y && n <= y.length - 1 ? "En kısa yolu buldunuz" : y ? `En kısa yol ${y.length - 1} adımdı` : ""}</p>`
    : `<h2>Tur yarım kaldı</h2><p class="mut">${n} adım atıldı</p>`;
  return `${header()}<div class="son">${bas}</div><div class="tahta"><div class="yol" style="margin-bottom:8px"><b>${up(o.a)}</b> ➜ <b>${up(o.b)}</b></div>${izler(o)}</div>
  ${y && (!ok || n > y.length - 1) ? `<div class="card center kisa"><h3>En kısa yollardan biri</h3>${duz(bil?.length === y.length ? bil : y)}</div>` : ""}
  <button class="btn" style="margin-top:14px" data-act="yenitur">Yeni tur</button>${sonTurlar()}`;
}
function viewProfile() {
  if (!S.draft) S.draft = { name: name(S.me), av: avOf(S.me) };
  const d = S.draft, a = d.av, tab = EDITOR_TABS.find((t) => t.id === S.avTab) || EDITOR_TABS[0];
  const swatches = (f, none) => `<div class="opts-row">${none ? `<button class="sty none ${!Number.isInteger(a[f]) ? "on" : ""}" data-act="av" data-f="${f}" data-v="-1" data-n="1"><span>${none}</span></button>` : ""}${AV[f].map((c, i) => `<button class="sw ${a[f] === i ? "on" : ""}" style="background:${c}" data-act="av" data-f="${f}" data-v="${i}" data-n="1"></button>`).join("")}</div>`;
  const styles = (f) => `<div class="opts-row">${AV[f].map((v) => `<button class="sty ${a[f] === v ? "on" : ""}" data-act="av" data-f="${f}" data-v="${v}">${avatarSVG({ ...a, [f]: v }, 54)}<span>${AV_LBL[v]}</span></button>`).join("")}</div>`;
  return `<button class="geri" data-act="page" data-p="oyun">‹ Oyuna dön</button>
  <div class="prof-head"><span class="av">${avatarSVG(a, 112)}</span><div class="avtabs">${EDITOR_TABS.map((t) => `<button class="${t.id === tab.id ? "on" : ""}" data-act="avtab" data-t="${t.id}">${t.label}</button>`).join("")}</div></div>
  <div class="card">${tab.id === "yuz" ? `<label class="field" style="margin-top:0"><span>Kullanıcı adı</span><input id="nm" maxlength="20" value="${esc(d.name)}"></label>` : ""}
  ${tab.sections.map(([t, f, kind, none]) => `<div class="sec-b"><h3>${t}</h3>${kind === "color" ? swatches(f, none) : styles(f)}</div>`).join("")}
  <button class="btn" style="margin-top:18px" data-act="save">Kaydet</button><p class="mut small center" id="saved" style="min-height:18px;margin-top:6px"></p></div>`;
}

/* ===== Çizim ===== */
let last = "";
function render(force = false) {
  const app = $("#app"); let html, sayfa;
  if (!S.usersLoaded) return;
  if (S.editNames || !namesSet()) { if (!force && last === "names") return; sayfa = "names"; html = viewNames(); }
  else if (!S.me) { sayfa = "select"; html = viewSelect(); }
  else if (S.page === "profil") { if (!force && last === "profil") return; sayfa = "profil"; html = viewProfile(); }
  else {
    if (!S.yuk.oyun || !S.yuk.kur || (!S.oyun && !S.kur)) return;
    sayfa = S.oyun ? (S.oyun.son ? "sonuc" : "oyun") : "kurulum";
    html = sayfa === "oyun" ? viewOyun() : sayfa === "sonuc" ? viewSonuc() : viewKurulum();
  }
  const y = sayfa === last ? scrollY : 0;
  last = sayfa; app.className = sayfa === "oyun" ? "oyun" : ""; app.innerHTML = html; scrollTo(0, y);
  const iz = $("#app.oyun .izler"); if (iz) iz.scrollTop = iz.scrollHeight;
}
function toast(t, ms = 2200) {
  const fx = $("#fx"); $$(".toast", fx).forEach((x) => x.remove());
  const d = document.createElement("div"); d.className = "toast"; d.setAttribute("role", "status"); d.textContent = t; d.style.animationDuration = ms + "ms";
  fx.appendChild(d); setTimeout(() => d.remove(), ms);
}
function olmaz(msg, h = $("#hk")) {   // videodaki gibi: ekran kırmızı yanar, kelime sallanır
  toast(msg);
  const d = document.createElement("div"); d.className = "kirmizi"; $("#fx").appendChild(d); setTimeout(() => d.remove(), 650);
  if (h) { h.classList.remove("shake"); void h.offsetWidth; h.classList.add("shake"); }
}
let connEl = null;
function setConn(ok) {
  if (ok) { connEl?.remove(); connEl = null; return; }
  if (!connEl) { connEl = document.createElement("div"); connEl.className = "conn"; connEl.textContent = "Bağlantı yok, tekrar bağlanıyor…"; document.body.appendChild(connEl); }
}

/* ===== Oyun ===== */
const temizle = () => { S.sec = -1; S.harf = ""; S.emin = false; S.pop = false; S.ip = null; clearTimeout(S.ipT); };
const yeniKelime = (o) => { const w = suan(o); return w.slice(0, S.sec) + S.harf + w.slice(S.sec + 1); };
function press(k) {
  if (!S.me || S.page !== "oyun" || S.editNames) return;
  if (S.ed) {
    if (k === "back") S.ed.t = S.ed.t.slice(0, -1);
    else if (k === "enter") { if (S.ed.t.length < 4) { if (S.ed.t) return olmaz("4 harf yazmalısın"); S.ed = null; } else return edBitir(); }
    else if (S.ed.t.length < 4 && ABC.includes(k)) S.ed.t += k;
    return render();
  }
  const o = S.oyun; if (!o || o.son || !banaMi(o) || S.mesgul) return;
  if (k === "enter") return yaz();
  if (k === "back") { if (S.harf) S.harf = ""; else S.sec = -1; return render(); }
  if (!ABC.includes(k)) return;
  if (S.sec < 0) return toast("Önce değiştireceğin harfe dokun");
  S.harf = k; render();
}
async function edBitir() {
  const { f, t } = S.ed; S.ed = null;
  S.kur = { ...S.kur, [f]: t }; render();
  if (!LISTE.has(t)) olmaz(`${up(t)} sözlükte yok`, $(`.hk[data-f="${f}"]`));   // uyarır ama engellemez: kelime seçimi serbest
  await dene(() => db.set(`kopru/kurulum/${f}`, t));
}
async function dene(fn) { try { return await fn(); } catch { toast("Kaydedilemedi, tekrar dene", 3000); } }

// Kuralları işlemin içinde de denetler: aynı anda iki hamle gelirse yalnızca ilki geçer.
async function hamle(kim, i, harf) {
  const id = S.oyun.id, n = hamleler(S.oyun).length;
  return db.tx("kopru/oyun", (o) => {
    if (o === null) return null;
    if (o.id !== id || o.son || hamleler(o).length !== n || sirada(o) !== kim) return undefined;
    const e = suan(o), w = e.slice(0, i) + harf + e.slice(i + 1);
    if (yazilan(o).has(w) || (w !== o.b && !LISTE.has(w))) return undefined;
    o.h = [...hamleler(o), { w, by: kim, i }]; delete o.ip;
    if (w === o.b) o.son = { k: "tamam", by: kim };
    return o;
  });
}
async function yaz() {
  const o = S.oyun;
  if (S.sec < 0) return toast("Önce değiştireceğin harfe dokun");
  if (!S.harf) return toast("Yeni harfi seç");
  const w = yeniKelime(o);
  if (w === suan(o)) return olmaz("Bu harf zaten orada");
  if (yazilan(o).has(w)) return olmaz(`${up(w)} bu turda yazıldı`);
  if (w !== o.b && !LISTE.has(w)) return olmaz(`${up(w)} sözlükte yok`);
  const i = S.sec, h = S.harf; S.mesgul = true; temizle();
  await dene(() => hamle(sirada(o), i, h)); S.mesgul = false; render();
}
function onOyun(v) {
  const e = S.oyun; S.oyun = v; S.yuk.oyun = true;
  const ayni = e && v && e.id === v.id, n = hamleler(v).length;
  if (!ayni || n !== hamleler(e).length || v.son) temizle();
  if (v) S.ed = null;
  if (ayni && !v.son && v.ip && v.ip.ts !== e.ip?.ts) ipucuGoster(v.ip);
  if (ayni && n > hamleler(e).length) S.yeni = v.id + n;
  if (v?.son) {
    if (S.yuk.gecmis && !S.gecmis[v.id]) kaydet(v);   // iki telefon da aynı anahtara yazar, tur bir kez görünür
    if (ayni && !e.son && v.son.k === "tamam" && S.kutlanan !== v.id) { S.kutlanan = v.id; floatEmoji("🎉"); }
  }
  render(); runBot();
}
function kaydet(o) { dene(() => db.set(`kopru/gecmis/${o.id}`, { a: o.a, b: o.b, n: hamleler(o).length, k: o.son.k })); }
// İpucu oyuna yazılır, iki telefonda da 2 saniye görünür; her dokunuşta yeniden çıkar.
const IPUCU_MS = 2000;
function ipucuGoster(ip) {
  S.ip = ip; clearTimeout(S.ipT);
  S.ipT = setTimeout(() => {      // ekranı baştan çizmeden sil: o sırada basılan düğme kaybolmasın
    S.ip = null; const el = $(".sira small"); if (!el || !S.oyun || S.oyun.son) return;
    el.innerHTML = altYazi(S.oyun); $(".sl.ipucu")?.classList.remove("ipucu");
  }, IPUCU_MS);
}
async function ipucu(t) {
  const o = S.oyun; if (!o || o.son || !banaMi(o)) return;
  const y = ipucuYolu(o), e = suan(o), n = hamleler(o).length; if (!y) return;
  const ip = { t: t || "h", i: [0, 1, 2, 3].find((i) => y[1][i] !== e[i]), ts: now() }; if (t === "k") ip.w = y[1];
  await dene(() => db.tx("kopru/oyun", (c) => { if (c === null) return null; if (c.id !== o.id || c.son || hamleler(c).length !== n) return undefined; c.ip = ip; return c; }));
}
const popAc = (a) => { S.pop = a; $(".pop-i")?.classList.toggle("open", a); };
function onKur(v) {
  S.kur = v; S.yuk.kur = true;
  if (!v) { S.kur = { ...rastgeleCift(), ilk: "m", tek: false }; dene(() => db.tx("kopru/kurulum", (c) => (c ? undefined : S.kur))); }
  else S.kur.tek = !!v.tek;
  render();
}
async function baslat() {
  const k = S.kur; if (kurSorun(k)) return;
  const o = { id: Math.round(now()).toString(36), a: k.a, b: k.b, ilk: k.ilk, tek: !!k.tek };
  await dene(() => db.tx("kopru/oyun", (c) => (c ? undefined : o)));
}
async function yeniTur() {
  const o = S.oyun; if (!o?.son) return;
  const yeni = { ...rastgeleCift(), ilk: other(o.ilk), tek: !!o.tek, son: o.id };
  await dene(async () => {
    await db.tx("kopru/kurulum", (c) => (c?.son === o.id ? undefined : yeni));   // ikiniz de basarsanız kelimeler bir kez değişir
    await db.tx("kopru/oyun", (c) => (c === null || c.id === o.id ? null : undefined));
  });
}
function runBot() {
  const o = S.oyun; if (!TEST || !S.bot || S.botT || !o || o.son || o.tek || !S.me || sirada(o) === S.me) return;
  S.botT = setTimeout(async () => {
    S.botT = null; const p = S.oyun; if (!p || p.son || sirada(p) === S.me) return;
    const e = suan(p), y = kalanYol(p); if (!y) return;
    const i = [0, 1, 2, 3].find((i) => y[1][i] !== e[i]); await hamle(other(S.me), i, y[1][i]); runBot();
  }, 1200);
}

/* ===== Emojiler ===== */
function floatEmoji(e, from) {
  const fx = $("#fx");
  for (let k = 0; k < (from ? 5 : 4); k++) {
    const d = document.createElement("div"); d.className = "fly"; d.textContent = e;
    d.style.left = 10 + Math.random() * 80 + "%"; d.style.animationDelay = k * 0.15 + "s";
    fx.appendChild(d); setTimeout(() => d.remove(), 3400);
  }
  if (from) toast(`${from}: ${e}`, 2600);
}
function onReact(r) {
  r = r || {};
  if (!S.seenReact) { S.seenReact = new Set(Object.keys(r)); return; }
  for (const [k, v] of Object.entries(r)) {
    if (S.seenReact.has(k)) continue;
    S.seenReact.add(k);
    if (S.me && v?.f === other(S.me) && REACTS.includes(v.em)) floatEmoji(v.em, name(v.f));
  }
}

/* ===== Etkileşim ===== */
document.addEventListener("pointerdown", (ev) => { const b = ev.target.closest("[data-k]"); if (b) { ev.preventDefault(); press(b.dataset.k); } });
document.addEventListener("keydown", (ev) => {
  if (ev.ctrlKey || ev.metaKey || ev.altKey || ev.target.closest?.("input")) return;
  if (ev.key === "Enter") { if (S.ed || S.harf) { ev.preventDefault(); press("enter"); } }
  else if (ev.key === "Backspace") press("back");
  else if (ev.key.length === 1) press(ev.key.toLocaleLowerCase("tr"));
});
// Son turlar: satırı sola kaydırınca sağdan "Sil" çıkar
const SIL_W = 84;
let kay = null, acikKay = null;
function kaydir(el, x, anim) {
  const g = $(".ge", el); g.style.transition = anim ? "transform .22s ease-out" : "none"; g.style.transform = x ? `translateX(${x}px)` : "";
  if (x) el.classList.add("ac"); else setTimeout(() => { if (!g.style.transform) el.classList.remove("ac"); }, 230);
}
document.addEventListener("pointerdown", (ev) => {
  const el = ev.target.closest(".kay");
  if (acikKay && acikKay !== el) { kaydir(acikKay, 0, true); acikKay = null; }
  kay = el && ev.target.closest(".ge") ? { el, id: ev.pointerId, x: ev.clientX, y: ev.clientY, bas: acikKay === el ? -SIL_W : 0, yon: 0, son: 0 } : null;
});
document.addEventListener("pointermove", (ev) => {
  if (!kay || ev.pointerId !== kay.id) return;
  const dx = ev.clientX - kay.x, dy = ev.clientY - kay.y;
  if (!kay.yon) { if (Math.hypot(dx, dy) < 8) return; if (Math.abs(dy) > Math.abs(dx)) { kay = null; return; } kay.yon = 1; }
  const x = kay.bas + dx; kay.son = x > 0 ? 0 : x < -SIL_W ? -SIL_W + (x + SIL_W) * 0.25 : x;   // sınırı geçince ağırlaşır
  kaydir(kay.el, kay.son, false);
});
for (const t of ["pointerup", "pointercancel"]) document.addEventListener(t, (ev) => {
  if (!kay || ev.pointerId !== kay.id) return;
  const { el, bas, yon, son } = kay; kay = null;
  const ac = yon ? son < (bas ? -SIL_W * 0.7 : -SIL_W * 0.4) : false;   // açık satıra dokunmak kapatır
  if (yon || bas) kaydir(el, ac ? -SIL_W : 0, true);
  acikKay = ac ? el : null;
});
async function turSil(id, el) {
  acikKay = null;
  el.style.height = el.offsetHeight + "px"; void el.offsetHeight; el.classList.add("gidiyor"); el.style.height = "0";
  await new Promise((r) => setTimeout(r, 220));
  // Ekrandaki turu tamamen silersek telefonlar yeniden kaydeder; onu "silindi" diye işaretle.
  await dene(() => (S.oyun?.id === id ? db.set(`kopru/gecmis/${id}`, { sil: true }) : db.remove(`kopru/gecmis/${id}`)));
  render();
}

// İpucu düğmesi: dokunmak harf ipucusunu gösterir, basılı tutmak seçenekleri açar
let basT = null, basildi = false;
const ipBtn = (ev) => ev.target.closest?.('[data-act="ipucu"]:not([disabled])');
const basili = () => { clearTimeout(basT); basildi = true; popAc(true); };
document.addEventListener("pointerdown", (ev) => { clearTimeout(basT); basildi = false; if (ipBtn(ev) && !ev.button) basT = setTimeout(basili, 500); });
for (const t of ["pointerup", "pointercancel"]) document.addEventListener(t, () => clearTimeout(basT));
document.addEventListener("contextmenu", (ev) => { if (ev.target.closest?.(".ipk")) { ev.preventDefault(); if (ipBtn(ev)) basili(); } });
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-act]"), act = b?.dataset.act;
  if (basildi) { basildi = false; return; }                   // basılı tutup bırakmak dokunma sayılmaz
  if (S.pop) { popAc(false); if (act !== "ipsec") return; }    // dışarı dokununca yalnızca kapanır
  if (S.tray && act !== "tray" && act !== "react") { S.tray = false; $(".emo")?.classList.remove("open"); }
  if (S.emin && act !== S.emin) eminIptal();
  if (!b || b.tagName === "FORM") return;
  const o = S.oyun, f = b.dataset.f;
  switch (act) {
    case "pick": S.me = b.dataset.id; store.setItem(ME_KEY, S.me); S.draft = null; render(true); break;
    case "tray": S.tray = !S.tray; $(".emo")?.classList.toggle("open", S.tray); b.setAttribute("aria-expanded", S.tray); break;
    case "react": { const e = b.dataset.e; floatEmoji(e); dene(() => db.push("kopru/tepki", { f: S.me, em: e, ts: now() })); break; }
    // kurulum
    case "duzenle": S.ed = { f, t: "" }; render(); break;
    case "rastgele": S.ed = null; await dene(() => db.update("kopru/kurulum", rastgeleCift())); break;
    case "zar": {
      S.ed = null; const diger = S.kur[f === "a" ? "b" : "a"];
      const w = (diger && uygunEs(diger, S.kur[f])) || rast(HAVUZ.filter((x) => x !== diger));
      await dene(() => db.set(`kopru/kurulum/${f}`, w)); render(); break;
    }
    case "ayar": { const v = b.dataset.v; await dene(() => db.set(`kopru/kurulum/${f}`, f === "tek" ? v === "true" : v)); break; }
    case "baslat": b.disabled = true; await baslat(); render(); break;
    // oyun
    case "sec": if (o && !o.son && banaMi(o)) { S.sec = Number(b.dataset.i); S.harf = ""; render(); } break;
    case "ipucu": await ipucu(); break;
    case "ipsec": await ipucu(b.dataset.t); break;
    case "geri": {
      const n = hamleler(o).length; if (!geriAlinir(o)) break;
      if (S.emin !== "geri") { S.emin = "geri"; render(); break; }
      S.emin = false;
      await dene(() => db.tx("kopru/oyun", (c) => { if (c === null) return null; if (c.id !== o.id || c.son || hamleler(c).length !== n) return undefined; c.h = hamleler(c).slice(0, -1); delete c.ip; return c; })); break;
    }
    case "bitir":
      if (S.emin !== "bitir") { S.emin = "bitir"; render(); break; }
      S.emin = false;
      await dene(() => db.tx("kopru/oyun", (c) => { if (c === null) return null; if (c.id !== o.id || c.son) return undefined; c.son = { k: "bitti", by: c.tek ? sirada(c) : S.me }; return c; })); break;
    case "tursil": await turSil(b.dataset.id, b.closest(".kay")); break;
    case "yenitur": b.disabled = true; await yeniTur(); render(); break;
    // profil
    case "editnames": S.editNames = true; render(true); break;
    case "page": S.page = b.dataset.p; S.draft = null; render(true); scrollTo(0, 0); break;
    case "avtab": { const nm = $("#nm"); if (nm) S.draft.name = nm.value; S.avTab = b.dataset.t; render(true); break; }
    case "av": {
      const v = b.dataset.n ? Number(b.dataset.v) : b.dataset.v, nm = $("#nm"); if (nm) S.draft.name = nm.value;
      S.draft.av = { ...S.draft.av, [f]: v }; if (v === -1) delete S.draft.av[f];
      const rows = $$(".opts-row").map((r) => r.scrollLeft); render(true); $$(".opts-row").forEach((r, i) => (r.scrollLeft = rows[i] || 0)); break;
    }
    case "save": {
      const nmEl = $("#nm"), nm = ((nmEl ? nmEl.value : S.draft.name) || "").trim().slice(0, 20) || name(S.me);
      S.draft.name = nm;
      await dene(async () => { await db.update(`users/${S.me}`, { name: nm, av: { ...S.draft.av, v: 2 } }); const s = $("#saved"); if (s) s.textContent = "✅ Kaydedildi, diğer oyunlarda da güncellendi"; }); break;
    }
    // test
    case "bot": S.bot = !S.bot; render(true); runBot(); break;
    case "reset": if (!TEST) return; clearTimeout(S.botT); S.botT = null; await db.remove("kopru"); break;
    case "switch": store.removeItem(ME_KEY); S.me = null; S.page = "oyun"; temizle(); render(true); break;
  }
});
document.addEventListener("submit", async (ev) => {
  ev.preventDefault();
  if (ev.target.dataset.act === "roomform") {
    const c = ($("#roomin")?.value || "").trim();
    if (!validRoom(c)) { $("#roomerr").textContent = "En az 6 karakter; sadece harf, rakam, - ve _"; return; }
    localStorage.setItem(ROOM_KEY, c); location.hash = encodeURIComponent(c); location.reload(); return;
  }
  if (ev.target.dataset.act === "namesform") {
    const v = {}; for (const id of IDS) v[id] = ($("#nm-" + id)?.value || "").trim().slice(0, 20);
    if (!v.m || !v.e) { $("#nmerr").textContent = "İki ismi de yaz"; return; }
    if (v.m === v.e) { $("#nmerr").textContent = "İsimler farklı olmalı"; return; }
    await dene(() => db.update("users", { "m/name": v.m, "e/name": v.e })); S.editNames = false; render(true);
  }
});
document.addEventListener("input", (ev) => { if (ev.target.id === "nm" && S.draft) S.draft.name = ev.target.value; });

/* ===== Başlangıç ===== */
async function init() {
  const app = $("#app");
  if (!ROOM) { app.innerHTML = viewRoom(); return; }
  if (!LOCAL && !location.hash) history.replaceState(null, "", location.pathname + location.search + "#" + encodeURIComponent(ROOM));
  if (LOCAL) db = makeLocal();
  else {
    try { db = await makeFirebase(firebaseConfig); }
    catch { app.innerHTML = `<div class="card center" style="margin-top:20vh">Bağlanılamadı. İnterneti kontrol edip sayfayı yenile.</div>`; return; }
  }
  S.me = store.getItem(ME_KEY); if (!IDS.includes(S.me)) S.me = null;
  db.on("users", (v) => { S.users = v || {}; S.usersLoaded = true; render(); });
  db.on("kopru/gecmis", (v) => { S.gecmis = v || {}; S.yuk.gecmis = true; if (S.oyun?.son && !S.gecmis[S.oyun.id]) kaydet(S.oyun); if (!S.ed && last !== "oyun") render(); });
  db.on("kopru/kurulum", onKur);
  db.on("kopru/oyun", onOyun);
  db.on("kopru/tepki", onReact);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) render(); });
  try { const o = await db.get("kopru/oyun"), g = await db.get("kopru/gecmis"); for (const [k, v] of Object.entries(g || {})) if (v.sil && k !== o?.id) db.remove(`kopru/gecmis/${k}`); } catch {}
  try { const t = await db.get("kopru/tepki"); for (const [k, v] of Object.entries(t || {})) if (now() - v.ts > 864e5) db.remove(`kopru/tepki/${k}`); } catch {}
}
init();
