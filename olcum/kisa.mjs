// Kısa mod gerçekten çıktı token'ı azaltıyor mu? Aynı sorular mod kapalı ve açıkken sorulur.
// Açık olan Clue'ya bağlanır ve GERÇEK Claude'u çağırır: kullanım hakkından yer. Sohbetler salt okunur açılır.
// Çalıştır: node olcum/kisa.mjs "<ajan klasörünün adı>" [tekrar=2] [model]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [alan, tekrarHam = '2', model = ''] = process.argv.slice(2), tekrar = Number(tekrarHam);
if (!alan || !Number.isInteger(tekrar) || tekrar < 1) { console.error('node olcum/kisa.mjs "<ajan>" [tekrar=2] [model]'); process.exit(1); }
const U = `http://127.0.0.1:${process.env.DEFTER_PORT || 8791}`;
const SORULAR = [
  'Bu klasördeki kurallar ne diyor, anlat.',
  'Kurallarda birbiriyle çelişen veya eskimiş bir şey var mı?',
  'Git rebase ile merge arasındaki fark ne, hangisini ne zaman kullanayım?',
  'Yeni gelen birine bu klasörü nasıl tanıtırsın?',
  'JavaScript\'te bir dizideki tekrar eden öğeleri silen bir fonksiyon yaz.',
];
const sayfa = await fetch(U).then((r) => r.text()).catch(() => { console.error(`Clue açık değil: ${U}`); process.exit(1); });
const anahtar = /name="anahtar" content="(\w+)"/.exec(sayfa)[1];

async function sor(mesaj, kisa) {
  const r = await fetch(U + '/api/sohbet', { method: 'POST', headers: { 'x-anahtar': anahtar, 'x-dil': 'tr', 'content-type': 'application/json' }, body: JSON.stringify({ alan, mesaj, kisa, mod: 'oku', model }) });
  const olaylar = (await r.text()).trim().split('\n').map((x) => JSON.parse(x)), son = olaylar.at(-1);
  if (!r.ok || son.hata) throw new Error(son.hata);
  if (olaylar.some((x) => x.t === 'devir')) throw new Error('Sohbet başka araca devredildi, ölçüm geçersiz.');
  if (!(son.token > 0)) throw new Error('Token sayısı gelmedi. Clue\'yu kapatıp yeniden aç.');
  return { token: son.token, metin: olaylar.map((x) => (x.t === 'metin' ? x.s : x.t === 'yeni' ? '\n\n' : '')).join('').trim() };
}
const ortanca = (l) => { const s = [...l].sort((a, b) => a - b), i = s.length >> 1; return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
const yuzde = (once, sonra) => `${sonra <= once ? '-' : '+'}%${Math.abs(Math.round((1 - sonra / once) * 100))}`;

const satirlar = [], rapor = ['# Kısa mod ölçümü', '', `${new Date().toISOString()} · ${alan} · ${model || 'varsayılan model'} · soru başına ${tekrar} tekrar`];
console.log(`${SORULAR.length * tekrar * 2} çağrı yapılacak.`);
for (const [i, soru] of SORULAR.entries()) {
  const l = { false: [], true: [] };
  // Sıra her turda değişir: önbellek ve ısınma hep aynı tarafa yaramasın
  for (let t = 0; t < tekrar; t++) for (const kisa of (i + t) % 2 ? [true, false] : [false, true]) {
    const c = await sor(soru, kisa); l[kisa].push(c.token); console.log(`${i + 1}. soru, ${kisa ? 'kısa  ' : 'normal'}: ${c.token}`);
    rapor.push('', `## Soru ${i + 1}, ${kisa ? 'kısa' : 'normal'}, ${c.token} token`, '', `> ${soru}`, '', c.metin);
  }
  satirlar.push({ soru: i + 1, normal: ortanca(l.false), kisa: ortanca(l.true), fark: yuzde(ortanca(l.false), ortanca(l.true)) });
}
const topla = (k) => satirlar.reduce((t, x) => t + x[k], 0), n = topla('normal'), k = topla('kisa');
console.table(satirlar);
console.log(`Toplam (ortancalar): normal ${n}, kısa ${k}, fark ${yuzde(n, k)}`);
const dosya = path.join(os.tmpdir(), `clue-kisa-olcum-${Date.now()}.md`);
fs.writeFileSync(dosya, rapor.join('\n') + '\n');
console.log(`Cevaplar burada, doğruluğu karşılaştır: ${dosya}`);
