import { createHash } from 'node:crypto';
import { modelGecerli } from './modeller.mjs';

function modelAdi(ad) {
  return ad.toLowerCase().replace(/\[1m\]$/, '').replace(/^.*[./]anthropic\./, '')
    .replace(/-v\d+(:\d+)?$/, '').replace(/[-@]\d{8}$/, '').replace(/-latest$/, '');
}

function ayniModel(a, b) {
  const x = modelAdi(a), y = modelAdi(b);
  const takma = (kisa, uzun) => /^(opus|sonnet|haiku|fable)$/.test(kisa) && uzun.split('-').includes(kisa);
  return x === y || takma(x, y) || takma(y, x);
}

// Bir istek boyunca yalnızca ilk ad farkını göster. Sunucudaki modeli doğrulayamayız.
function modelIzle(secilen, bildir) {
  let once, kaynak, gosterildi = false;
  function kaydet(ad, yeniKaynak) {
    if (gosterildi || !modelGecerli(ad) || /^(default|best|opusplan|unknown)$/i.test(ad)) return;
    if (once && !ayniModel(once, ad)) {
      bildir({ t: 'uyari', neden: 'model', once, sonra: ad, kaynak, yeniKaynak });
      gosterildi = true;
    }
    once = ad;
    kaynak = yeniKaynak;
  }
  kaydet(secilen, 'secim');
  return kaydet;
}

// Komutun kendisini saklama. Uyarıya komut, özet veya çıktı ekleme.
function tekrarIzle(bildir) {
  const gorulen = new Set(), bekleyen = new Set();
  let aday = null, son = null, tekrar = 0;

  function baslat(b) {
    if (!b.id || gorulen.has(b.id)) return;
    gorulen.add(b.id);
    bekleyen.add(b.id);
    const komut = b.input?.command;
    // Paralel işler ve araya giren düzenlemeler önceki diziyi keser.
    if (bekleyen.size > 1 || !['Bash', 'PowerShell'].includes(b.name) || typeof komut !== 'string' || !komut.trim()) {
      aday = son = null;
      return;
    }
    aday = createHash('sha256').update(b.name).update('\0').update(komut).digest('hex');
  }

  function bitir(b) {
    if (!bekleyen.delete(b.tool_use_id) || !aday) return;
    if (b.is_error === true) {
      tekrar = aday === son ? tekrar + 1 : 1;
      son = aday;
      if (tekrar === 3) bildir({ t: 'uyari', neden: 'tekrar' });
    } else son = null;
    aday = null;
  }

  // Claude, Clue'da reddedilen bir isteği de hatalı araç sonucu olarak bildirir.
  function izinReddedildi() {
    aday = son = null;
  }

  return { baslat, bitir, izinReddedildi };
}

export function turIzle(secilen, bildir) {
  const model = modelIzle(secilen, bildir), tekrar = tekrarIzle(bildir);
  function izle(o) {
    if (o.parent_tool_use_id) return;
    if (o.type === 'system' && o.subtype === 'init') model(o.model, 'oturum');
    if (o.type === 'assistant') model(o.message?.model, 'yanit');
    if (!Array.isArray(o.message?.content)) return;
    for (const b of o.message.content) {
      if (o.type === 'assistant' && b?.type === 'tool_use') tekrar.baslat(b);
      if (o.type === 'user' && b?.type === 'tool_result') tekrar.bitir(b);
    }
  }
  izle.izinReddedildi = tekrar.izinReddedildi;
  return izle;
}
