// Windows'ta Node'un tek başına yapamadığı işler: npm bağımlılığı yerine Windows'la gelen PowerShell, win/yardimci.cs dosyasını derleyip çalıştırır.
import os from 'node:os';
import { spawn } from 'node:child_process';
import path, { duz } from './yol.mjs';

// Tam yol verilir: Windows, adı yalın yazılan programı önce çalışılan klasörde arar
export const POWERSHELL = path.join(duz(process.env.SystemRoot || 'C:/Windows'), 'System32/WindowsPowerShell/v1.0/powershell.exe');
const KAYNAK = path.join(import.meta.dirname, 'win/yardimci.cs').replace(/['\u2018-\u201b]/g, '$&$&');   // PowerShell'de tek tırnak iki kez yazılır
const yardimci = (is, secenek) => spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command', `$ErrorActionPreference='Stop'; Add-Type -LiteralPath '${KAYNAK}'; exit [Clue]::${is}()`], { windowsHide: true, ...secenek });

// ---------- terminal ----------
export const CONPTY_VAR = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 17763;   // Windows 10 1809
// Program ve seçenekleri tek satıra yazılır: Windows'ta programa böyle verilir. Kabuk açılmaz, içindeki işaretler komut sayılmaz.
export const komutSatiri = (l) => l.map((x, i) => (i ? '"' + x.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1') + '"' : `"${x}"`)).join(' ');
const parca = (tur, b) => { const bas = Buffer.alloc(5); bas[0] = tur; bas.writeInt32LE(b.length, 1); return Buffer.concat([bas, b]); };
const boy = (sutun, satir) => { const b = Buffer.alloc(4); b.writeInt16LE(sutun, 0); b.writeInt16LE(satir, 2); return b; };
// Sözde terminalde açılmış süreç. stdout terminalin çıktısıdır, girdi yalnız yaz() ile verilir.
export function conpty(komut, { cwd, env, sutun, satir }) {
  const p = yardimci('Terminal', { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  p.stdin.on('error', () => {}); p.stdin.write(parca(2, Buffer.concat([boy(sutun, satir), Buffer.from(komutSatiri(komut))])));
  return Object.assign(p, {
    yaz: (s) => p.stdin.write(parca(0, Buffer.from(s))),
    boyut: (c, r) => p.stdin.write(parca(1, boy(c, r))),
    kapat: () => { p.stdin.end(); setTimeout(() => p.kill(), 8e3).unref(); },   // yardımcı önce içindeki programları kapatır
  });
}

// ---------- açık ajanlar ----------
// [{ pid, ust, basla, klasor, komut: [program, ...] }]. Klasör ve komut yalnız ajanlarda ve onları açabilen programlarda olur. Yardımcı ilk soruda açılır, bir süre sorulmazsa kapanır.
let y = null, cevapsiz = 0;   // hiç cevap vermeden kapanan yardımcılar: PowerShell'i kısıtlı bir bilgisayarda her bakışta yeniden denenmez
const BOS = 20e3, SINIR = 15e3, DENEME = 3;
function islemYardimcisi() {
  const c = yardimci('Islemler', { stdio: ['pipe', 'pipe', 'ignore'] }), x = { c, kalan: '', bekleyen: [], zaman: null };
  const bitti = () => { if (!x.cevap && !x.kapandi) cevapsiz++; x.kapandi = true; if (y === x) y = null; clearTimeout(x.zaman); for (const ok of x.bekleyen.splice(0)) ok([]); };
  c.stdin.on('error', () => {}); c.on('error', bitti); c.on('close', bitti);
  c.stdout.setEncoding('utf8');
  c.stdout.on('data', (d) => { x.kalan += d; const l = x.kalan.split('.\n'); x.kalan = l.pop(); if (l.length) { x.cevap = true; cevapsiz = 0; } for (const s of l) x.bekleyen.shift()?.(ustDuzelt(s.split('\n').filter(Boolean).map(coz))); });   // satırlar base64, içlerinde nokta olmaz
  for (const h of [c, c.stdin, c.stdout]) h.unref();   // Node'u açık tutmaz
  return x;
}
const metin = (s) => Buffer.from(s, 'base64').toString('utf8');
const coz = (s) => { const [pid, ust, basla, klasor, komut] = s.split('\t'), x = { pid: +pid, ust: +ust, basla: +basla }; return komut === undefined ? x : { ...x, klasor: duz(metin(klasor)).replace(/(?<!:)\/$/, ''), komut: metin(komut).split('\0') }; };
// Windows kapanan işlemin numarasını yeniden verir: kendinden sonra başlamış bir işlem üst işlem olamaz
export function ustDuzelt(l) {
  const b = new Map(l.map((x) => [x.pid, x.basla]));
  return l.map((x) => (x.basla && b.get(x.ust) > x.basla ? { ...x, ust: 0 } : x));
}
export function acikIslemler() {
  if (!y && cevapsiz >= DENEME) return Promise.resolve([]);
  const x = y ??= islemYardimcisi(); clearTimeout(x.zaman);
  x.zaman = setTimeout(() => { if (y === x) y = null; x.c.stdin.end(); }, BOS); x.zaman.unref();
  return new Promise((ok) => { const z = setTimeout(() => { ok([]); x.c.kill(); }, SINIR); x.bekleyen.push((l) => { clearTimeout(z); ok(l); }); x.c.stdin.write('\n'); });
}
