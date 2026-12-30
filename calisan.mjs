// Şu an kim çalışıyor: Clue'nun dışında açılmış Gemini ve ChatGPT, bir de Claude'un arkada süren komutları (onları arkaplan.mjs bulur).
// Yalnız işlem listesi ve programların klasörü okunur. Komut satırları istek metni taşıyabildiği için bu dosyadan dışarı çıkmaz.
import fsp from 'node:fs/promises';
import { execFile } from 'node:child_process';
import path, { WINDOWS, duz } from './yol.mjs';
import { EV } from './sistem.mjs';
import { acikIslemler } from './win.mjs';

const MOTOR = { agy: 'gemini', gemini: 'gemini', codex: 'codex' };
const HIZMET = /^(app-server|mcp|mcp-server|acp|mic-serve|login|logout|models|help|install|update|plugins?|agents?|changelog|conversations)$/;
const ANTIGRAVITY = /Antigravity(?:\.app\/Contents\/MacOS\/Antigravity|\.exe)(?:\s|$)|--override_ide_name[=\s]+antigravity/i;
const BRAIN_YERI = path.join(EV, '.gemini/antigravity/brain');

// `ps` satırı -> { pid, ust, motor, durum, model }
export function islemCoz(satir) {
  const m = /^\s*(\d+)\s+(\d+)\s+(.+)$/.exec(satir); return m && islemTani(+m[1], +m[2], m[3].trim().split(/\s+/));
}
// l: program ve seçenekleri. Tek seferlik istek çalışıyordur, terminalde açık duran yalnız açıktır.
function islemTani(pid, ust, l) {
  const ad = (s) => duz(s || '').split('/').at(-1).replace(/\.(m?js|exe)$/, '');
  if (/^(node|bun)$/.test(ad(l[0]))) l = l.slice(1);
  const motor = Object.hasOwn(MOTOR, ad(l[0])) ? MOTOR[ad(l[0])] : null, arg = l.slice(1);
  if (!motor || HIZMET.test(arg[0] || '') || arg.some((x) => /^--(hub|version|help)$/.test(x))) return null;
  const tek = motor === 'codex' ? /^(exec|e|review)$/.test(arg[0] || '') : arg.some((x) => /^(-p|--print|--prompt)(=|$)/.test(x));
  const model = arg.slice(0, 40).flatMap((x, i) => (/^(--model|-m)$/.test(x) ? arg[i + 1] : /^(?:--model|-m)=(.*)$/.exec(x)?.[1]) ?? []).find((x) => /^[\w.:-]{2,60}$/.test(x)) || null;
  return { pid, ust, motor, durum: tek ? 'calisiyor' : 'acik', model };
}
// Bir işlemi başlatan en yakın Claude. ata: pid -> { ust, claude }. Claude, Gemini'yi geçici bir klasörde başlatabilir, o zaman yerini Claude'unki söyler.
const CLAUDE = /^(?:\S*\/)?(?:(?:node|bun)\s+)?(?:\/(?:(?! -).)*\/)?claude(?:\.exe)?(?=\s|$)/;
export const claudeMu = (komut) => CLAUDE.test(komut);
// Windows'ta masaüstü uygulamasının programı da claude.exe'dir, Claude Code'dan yeriyle ayrılır
export function claudeMuWin([p, ...arg]) {
  const kucuk = (s = '') => s.replace(/\\/g, '/').toLowerCase(), yol = kucuk(p), ad = yol.split('/').at(-1);
  if (/^(node|bun)(\.exe)?$/.test(ad)) return /\/claude-code\/cli\.m?js$/.test(kucuk(arg[0]));
  return /^claude(\.exe)?$/.test(ad) && !/\/(windowsapps|anthropicclaude)\//.test(yol) && !arg.some((x) => x.startsWith('--type='));
}
export function baslatan(pid, ata) {
  for (let p = ata.get(pid)?.ust, n = 0; p > 1 && n < 40; p = ata.get(p)?.ust, n++) if (ata.get(p)?.claude) return p;
  return null;
}
// `lsof -Fan`: yazmak için açık dosyalar
export function yazilanDosyalar(cikti) {
  const out = new Set(); let yaz = false;
  for (const s of cikti.split('\n')) if (s[0] === 'a') yaz = /[wu]/.test(s[1] || ''); else if (s[0] === 'n' && yaz) out.add(s.slice(1));
  return out;
}
const kos = (k, a) => new Promise((ok) => execFile(k, a, { timeout: 5000, maxBuffer: 16 << 20 }, (e, c) => ok(c || '')));
async function klasorler(pidler) {
  const out = new Map(); if (!pidler.length) return out;
  if (process.platform === 'linux') { await Promise.all(pidler.map(async (p) => { try { out.set(p, await fsp.readlink(`/proc/${p}/cwd`)); } catch {} })); return out; }
  let p = 0; for (const s of (await kos('lsof', ['-w', '-a', '-d', 'cwd', '-p', pidler.join(','), '-Fpn'])).split('\n')) if (s[0] === 'p') p = +s.slice(1); else if (s[0] === 'n') out.set(p, s.slice(1));
  return out;
}
export const antigravityAcikMi = (satirlar) => satirlar.some((s) => ANTIGRAVITY.test(s));
const agyOnbellek = new Map();
// Masaüstü Antigravity uygulamasının (Antigravity.app) son 10 dakikada güncellenen oturumlarını okur.
// Yalnız eşleşen proje klasörü ve model adı döner; sohbet metni dışarı çıkmaz.
export async function antigravityDurumu(brainDir, alanlar, simdi = Date.now()) {
  if (!brainDir || !alanlar?.length) return [];
  let girdiler;
  try { girdiler = await fsp.readdir(brainDir, { withFileTypes: true }); } catch { return []; }
  const kokler = alanlar.filter((a) => a.kok && a.id !== 'genel').sort((a, b) => b.kok.length - a.kok.length);
  if (!kokler.length) return [];
  const es = (s) => (WINDOWS ? s.toLowerCase() : s);
  const kokAnahtar = kokler.map((a) => es(duz(a.kok))).join('\0');
  const gorulen = new Set();
  const out = [];
  await Promise.all(girdiler.map(async (g) => {
    if (!g.isDirectory()) return;
    const p = path.join(brainDir, g.name, '.system_generated/logs/transcript.jsonl');
    gorulen.add(p);
    let st;
    try { st = await fsp.stat(p); } catch { agyOnbellek.delete(p); return; }
    if (simdi - st.mtimeMs > 6e5) { agyOnbellek.delete(p); return; }
    let kayit = agyOnbellek.get(p);
    if (!kayit || kayit.mtimeMs !== st.mtimeMs || kayit.size !== st.size || kayit.kokAnahtar !== kokAnahtar) {
      let metin = '';
      try {
        const fh = await fsp.open(p, 'r');
        try {
          const boy = Math.min(st.size, 32768), buf = Buffer.alloc(boy);
          await fh.read(buf, 0, boy, Math.max(0, st.size - boy));
          metin = buf.toString('utf8');
        } finally { await fh.close(); }
      } catch { agyOnbellek.delete(p); return; }
      const norm = es(metin.replace(/\\\\/g, '/').replace(/\\/g, '/'));
      const alan = kokler.find((a) => norm.includes(es(duz(a.kok))));
      const modeller = [...metin.matchAll(/"model"\s*:\s*"([\w.:-]{2,60})"/g)];
      const model = modeller.at(-1)?.[1] || null;
      const sonuc = alan ? { motor: 'gemini', model, bizim: false, klasor: alan.kok, sahip: null } : null;
      kayit = { mtimeMs: st.mtimeMs, size: st.size, kokAnahtar, sonuc };
      agyOnbellek.set(p, kayit);
    }
    if (!kayit.sonuc) return;
    out.push({ ...kayit.sonuc, durum: simdi - st.mtimeMs < 9e4 ? 'calisiyor' : 'acik' });
  }));
  const onek = duz(brainDir).replace(/\/$/, '') + '/';
  for (const k of agyOnbellek.keys()) if (duz(k).startsWith(onek) && !gorulen.has(k)) agyOnbellek.delete(k);
  return out;
}

async function motorlar(alanlar) {
  const win = WINDOWS && await acikIslemler(), satirlar = win ? [] : (await kos('ps', ['-axo', 'pid=,ppid=,command='])).split('\n');
  const l = (win ? win.map((x) => x.komut && islemTani(x.pid, x.ust, x.komut)) : satirlar.map(islemCoz)).filter(Boolean), hepsi = new Set(l.map((x) => x.pid));
  const kok = l.filter((x) => !hepsi.has(x.ust));
  const agyMasaustu = (!win && antigravityAcikMi(satirlar)) ? await antigravityDurumu(BRAIN_YERI, alanlar) : [];
  if (!kok.length) return agyMasaustu;
  const ata = new Map(win ? win.map((x) => [x.pid, { ust: x.ust, claude: !!x.komut && claudeMuWin(x.komut) }]) : satirlar.flatMap((s) => { const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(s); return m ? [[+m[1], { ust: +m[2], claude: claudeMu(m[3]) }]] : []; }));
  for (const x of kok) x.claude = baslatan(x.pid, ata);
  const yer = win ? new Map(win.map((x) => [x.pid, x.klasor])) : await klasorler([...new Set(kok.flatMap((x) => (x.claude ? [x.pid, x.claude] : [x.pid])))]);   // `codex` kendini ikinci kez başlatır, bir kez sayılır
  return [...kok.flatMap(({ pid, ust, motor, durum, model, claude }) => (yer.has(pid) ? [{ motor, durum, model, bizim: ust === process.pid, klasor: yer.get(pid), sahip: yer.get(claude) || null }] : [])), ...agyMasaustu];
}
// alanlar: [{ id, kok, slug }], arka: arka planda süren her komutun proje klasörü (arkaplan.mjs bulur)
// -> { alanlar: { ajan: { motorlar, arka: adet } }, disarda: [{ motor, durum, model, alan, klasor }] }
// motorlar Clue'nun kendi başlattıklarıdır. Dışarıda açılanlar haritada kendi başına birer ajandır, bilinmeyen klasörde olsalar da.
export function dagit(alanlar, motorlar, arka) {
  const es = (s) => (WINDOWS ? s.toLowerCase() : s), icinde = (k, kok) => es(k) === es(kok) || es(k).startsWith(es(kok) + '/');   // Windows büyük küçük harf ayırmaz
  const out = { alanlar: {}, disarda: [] }, al = (id) => (out.alanlar[id] ??= { motorlar: [], arka: 0 });
  const bul = (k) => k && alanlar.filter((q) => icinde(k, q.kok)).sort((p, q) => q.kok.length - p.kok.length)[0];
  for (const { klasor, sahip, bizim, ...x } of motorlar) {
    const alan = bul(klasor) || bul(sahip); if (bizim && !alan) continue;
    const y = bizim ? x : { ...x, alan: alan?.id || null, klasor: ((!bul(klasor) && sahip) || klasor).split('/').at(-1) || '/' }, l = bizim ? al(alan.id).motorlar : out.disarda;
    const eski = l.find((q) => q.motor === y.motor && q.alan === y.alan && (y.alan || q.klasor === y.klasor));
    if (!eski) l.push(y); else if (eski.durum === 'acik' && y.durum === 'calisiyor') Object.assign(eski, y);
  }
  for (const s of arka) { const alan = alanlar.find((x) => x.slug === s); if (alan) al(alan.id).arka++; }
  return out;
}
export const kimCalisiyor = async (alanlar, arka) => dagit(alanlar, await motorlar(alanlar), arka);
