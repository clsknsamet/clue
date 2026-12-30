// Clue'nun kendi sohbet kayıtları: sağ panel ve haritadaki pencereler. Yalnız Clue'nun veri klasörüne yazılır.
import fs from 'node:fs';
import path from './yol.mjs';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GORSEL = /^[0-9a-f-]{36}\.(png|jpg|gif|webp)$/;
const yerGecerli = (s) => typeof s === 'string' && (s === 'panel' || (/^ajan:[^/\0\\]{1,120}$/.test(s) && s !== 'ajan:__proto__' && s !== 'ajan:constructor'));
const motorGecerli = (m) => ['claude', 'gemini', 'codex'].includes(m);
const metin = (s, sinir) => (typeof s === 'string' ? s.slice(0, sinir) : '');
const json = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };

function gorselListesi(l) {
  if (!Array.isArray(l)) return [];
  return l.filter((x) => x && typeof x === 'object' && GORSEL.test(x.id)).slice(0, 10).map((x) => ({ id: x.id, ad: metin(x.ad, 120) }));
}

function ogeTemizle(x) {
  if (!x || typeof x !== 'object') return null;
  if (x.t === 'ben') {
    const gorseller = gorselListesi(x.gorseller);
    return { t: 'ben', metin: metin(x.metin, 200000), ...(gorseller.length ? { gorseller } : {}) };
  }
  if (x.t === 'o') return { t: 'o', metin: metin(x.metin, 500000) };
  if (x.t === 'arac') {
    const ey = x.ey && typeof x.ey === 'object' ? {
      ne: ['oku', 'yaz', 'sil'].includes(x.ey.ne) ? x.ey.ne : 'oku',
      arti: Math.max(0, Math.round(Number(x.ey.arti) || 0)),
      eksi: Math.max(0, Math.round(Number(x.ey.eksi) || 0)),
    } : null;
    return {
      t: 'arac',
      ad: metin(x.ad, 80),
      yol: typeof x.yol === 'string' ? x.yol.slice(0, 500) : null,
      ne: typeof x.ne === 'string' ? x.ne.slice(0, 200) : null,
      ey,
    };
  }
  if (x.t === 'dal') return { t: 'dal', ad: metin(x.ad, 120) };
  if (x.t === 'devir') {
    return {
      t: 'devir',
      ad: metin(x.ad, 40),
      oto: !!x.oto,
      sohbetsiz: !!x.sohbetsiz,
      adet: Math.max(0, Math.round(Number(x.adet) || 0)),
      token: Math.max(0, Math.round(Number(x.token) || 0)),
    };
  }
  if (x.t === 'izin') {
    return {
      t: 'izin',
      ad: metin(x.ad, 80),
      komut: metin(x.komut, 2000),
      not: metin(x.not, 300),
      yanit: typeof x.yanit === 'boolean' ? x.yanit : null,
    };
  }
  if (x.t === 'yeniAjan') return { t: 'yeniAjan', ad: metin(x.ad, 120) };
  if (x.t === 'hata') return { t: 'hata', metin: metin(x.metin, 2000) };
  if (x.t === 'token') return { t: 'token', n: Math.max(0, Math.round(Number(x.n) || 0)) };
  return null;
}

function gorselSeti(o) {
  const s = new Set();
  for (const g of o.bekleyenGorseller || []) if (GORSEL.test(g.id)) s.add(g.id);
  for (const x of o.kayit || []) if (x.t === 'ben') for (const g of x.gorseller || []) if (GORSEL.test(g.id)) s.add(g.id);
  return s;
}

function ozetYap(o) {
  return {
    id: o.id,
    yer: o.yer,
    alan: o.alan || null,
    motor: motorGecerli(o.motor) ? o.motor : 'claude',
    baslik: metin(o.baslik, 120),
    guncelleme: Number(o.guncelleme) || 0,
    adet: Array.isArray(o.kayit) ? o.kayit.filter((x) => x.t === 'ben').length : 0,
  };
}

export function sohbetKayitDefteri({ veri, hata }) {
  const dizin = path.join(veri, 'sohbetler');
  const acikDosya = path.join(dizin, 'acik.json');
  const dosyaYolu = (id) => path.join(dizin, `${id}.json`);
  const ozetler = new Map();
  const gorseller = new Map();
  const acik = Object.create(null);

  function yaz(p, o) {
    fs.mkdirSync(dizin, { recursive: true, mode: 0o700 });
    fs.writeFileSync(p + '.yeni', JSON.stringify(o), { mode: 0o600 });
    fs.renameSync(p + '.yeni', p);
  }

  function yukle() {
    let l;
    try { l = fs.readdirSync(dizin); } catch { return; }
    for (const f of l) {
      if (!f.endsWith('.json') || f === 'acik.json') continue;
      const id = f.slice(0, -5);
      if (!ID.test(id)) continue;
      const o = json(path.join(dizin, f));
      if (!o || o.id !== id || !yerGecerli(o.yer) || !Array.isArray(o.kayit)) continue;
      ozetler.set(id, ozetYap(o));
      gorseller.set(id, gorselSeti(o));
    }
    const a = json(acikDosya);
    if (a && typeof a === 'object') {
      for (const [k, v] of Object.entries(a)) {
        if (yerGecerli(k) && typeof v === 'string' && ID.test(v) && ozetler.has(v)) acik[k] = v;
      }
    }
  }
  yukle();

  function temizle(g) {
    if (!g || typeof g !== 'object') throw hata(400, 'errBadRequest');
    if (typeof g.id !== 'string' || !ID.test(g.id)) throw hata(400, 'errChat');
    if (!yerGecerli(g.yer)) throw hata(400, 'errBadRequest');
    const kayit = Array.isArray(g.kayit) ? g.kayit.slice(0, 2000).map(ogeTemizle).filter(Boolean) : [];
    const kaynakBaslik = metin(g.kaynakBaslik, 200);
    const ilkBen = kayit.find((x) => x.t === 'ben' && x.metin.trim())?.metin.trim().replace(/\s+/g, ' ').slice(0, 90) || '';
    const baslik = metin(g.baslik, 120).trim() || ilkBen || kaynakBaslik.slice(0, 90) || '';
    const onceki = json(dosyaYolu(g.id));
    return {
      id: g.id,
      yer: g.yer,
      alan: typeof g.alan === 'string' ? g.alan.slice(0, 120) : null,
      oturumAlan: typeof g.oturumAlan === 'string' ? g.oturumAlan.slice(0, 120) : null,
      motor: motorGecerli(g.motor) ? g.motor : 'claude',
      oturum: typeof g.oturum === 'string' && ID.test(g.oturum) ? g.oturum : null,
      catalla: !!g.catalla,
      claude: typeof g.claude === 'string' && ID.test(g.claude) ? g.claude : null,
      disarida: typeof g.disarida === 'string' ? g.disarida.slice(-24000) : '',
      mod: g.mod === 'duzenle' ? 'duzenle' : 'oku',
      yerMod: ['burada', 'dal', 'bulut'].includes(g.yerMod) ? g.yerMod : 'burada',
      dalKopya: typeof g.dalKopya === 'string' && /^clue-[a-z0-9]{4,12}$/.test(g.dalKopya) ? g.dalKopya : null,
      dalAdi: metin(g.dalAdi, 120),
      baslik,
      kaynakBaslik,
      taslak: metin(g.taslak, 50000),
      bekleyenGorseller: gorselListesi(g.bekleyenGorseller),
      olusturma: Number(onceki?.olusturma) || Number(g.olusturma) || Date.now(),
      guncelleme: Date.now(),
      kayit,
    };
  }

  function liste() {
    return {
      acik: { ...acik },
      liste: [...ozetler.values()].sort((a, b) => b.guncelleme - a.guncelleme),
    };
  }

  function oku(id) {
    if (typeof id !== 'string' || !ID.test(id)) throw hata(400, 'errChat');
    const o = json(dosyaYolu(id));
    if (!o || o.id !== id || !yerGecerli(o.yer)) throw hata(404, 'errChatNotFound');
    return o;
  }

  function kaydet(g) {
    const o = temizle(g);
    if (JSON.stringify(o).length > 4e6) throw hata(413, 'errTooLarge');
    yaz(dosyaYolu(o.id), o);
    const ozet = ozetYap(o);
    ozetler.set(o.id, ozet);
    gorseller.set(o.id, gorselSeti(o));
    if (g.aktif !== false) {
      acik[o.yer] = o.id;
      yaz(acikDosya, acik);
    }
    return ozet;
  }

  function aktifSec(yer, id) {
    if (!yerGecerli(yer)) throw hata(400, 'errBadRequest');
    if (id !== null && id !== undefined) {
      if (typeof id !== 'string' || !ID.test(id) || !ozetler.has(id)) throw hata(404, 'errChatNotFound');
      acik[yer] = id;
    } else delete acik[yer];
    yaz(acikDosya, acik);
    return { acik: { ...acik } };
  }

  function sil(id) {
    if (typeof id !== 'string' || !ID.test(id)) throw hata(400, 'errChat');
    fs.rmSync(dosyaYolu(id), { force: true });
    ozetler.delete(id);
    gorseller.delete(id);
    let degisti = false;
    for (const [k, v] of Object.entries(acik)) {
      if (v === id) { delete acik[k]; degisti = true; }
    }
    if (degisti) yaz(acikDosya, acik);
    return {};
  }

  function gorselKullanimda(ad) {
    for (const s of gorseller.values()) if (s.has(ad)) return true;
    return false;
  }

  return { liste, oku, kaydet, aktifSec, sil, gorselKullanimda };
}
