// Kızıl Elma / Swarm paneli: solda hedef küresi ve etrafındaki ajanlar, sağda kurulum, yönlendirme ve canlı akış.
import { cevir, LOKAL } from './dil.js';
import { h, doldur, api, tost, dene, ikon, md, motorIkon } from './ortak.js';
import { stil } from './stiller/index.js';
import { stilKazan, gezginYap } from './stilli.js';
import { motorAdi } from './devir.js';

const NS = 'http://www.w3.org/2000/svg';
const MAX_UYE = 24;
const DURUM_AD = {
  calisiyor: 'swStatusRunning',
  tamam: 'swStatusDone',
  durdu: 'swStatusStopped',
  hata: 'swStatusPausedError',
  hazir: 'swStatusIdle',
};

let durum = { aktifId: null, gorevler: [] };
let hedefler = [{ id: 'claude', ad: 'Claude', var: true }];
let modeller = { claude: [], gemini: [] };
let sahne = null;

function motorModelleri(motor) {
  if (motor === 'claude') return (modeller.claude || []).map((m) => ({ id: m.id, ad: m.ad || m.id }));
  if (motor === 'gemini') {
    const out = [];
    for (const m of modeller.gemini || []) {
      const sv = m.seviye || [];
      if (sv.length && m.harita) {
        for (const s of sv) if (m.harita[s]) out.push({ id: m.harita[s], ad: `${m.ad} (${s})` });
      } else {
        out.push({ id: m.cozum || m.id, ad: m.ad || m.id });
      }
    }
    return out;
  }
  return [];
}

function modelEtiketi(motor, id) {
  if (!id) return '';
  return motorModelleri(motor).find((x) => x.id === id)?.ad || id;
}

const saat = (z) => new Date(z).toLocaleTimeString(LOKAL, { hour: '2-digit', minute: '2-digit' });
const tarih = (z) => new Date(z).toLocaleString(LOKAL, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

function durumMetni(g) {
  if (!g) return cevir('swStatusIdle');
  if (g.durum === 'duraklatildi') {
    if (g.duraklamaNedeni === 'sinir') return cevir('swStatusPausedLimit');
    if (g.duraklamaNedeni === 'hata') return cevir('swStatusPausedError');
    return cevir('swStatusPaused');
  }
  return cevir(DURUM_AD[g.durum] || 'swStatusIdle');
}

function turMetni(g) {
  if (!g) return '';
  return g.ayar?.turSiniri > 0 ? cevir('swRoundOf', { n: g.tur, max: g.ayar.turSiniri }) : cevir('swRound', { n: g.tur });
}

function uyeDurumMetni(u) {
  if (u.durum === 'calisiyor') return u.sonIslem || cevir('working');
  if (u.durum === 'tamam') return cevir('swAgentDone');
  if (u.durum === 'hata') return cevir('swAgentError');
  if (u.durum === 'durdu') return cevir('stopped');
  return u.sonIslem || cevir('swAgentWaiting');
}

export function suruOlay(o) {
  if (o.e === 'durum' && o.gorev) {
    durum.aktifId = o.aktifId ?? durum.aktifId;
    const i = durum.gorevler.findIndex((g) => g.id === o.gorev.id);
    if (i >= 0) durum.gorevler[i] = o.gorev;
    else durum.gorevler.unshift(o.gorev);
  } else if (o.e === 'akis' && o.oge) {
    const g = durum.gorevler.find((x) => x.id === o.id);
    if (g) {
      g.akis ??= [];
      if (!g.akis.some((a) => a.id === o.oge.id)) {
        g.akis.push(o.oge);
        if (g.akis.length > 250) g.akis.splice(0, g.akis.length - 250);
      }
    }
  } else if (o.e === 'metin') {
    const g = durum.gorevler.find((x) => x.id === o.id);
    const u = g?.uyeler.find((x) => x.id === o.uyeId);
    if (u) {
      u.sonMetin = o.metin || '';
      if (o.sonIslem) u.sonIslem = o.sonIslem;
    }
  } else if (o.e === 'pano' && o.kayit) {
    const g = durum.gorevler.find((x) => x.id === o.id);
    if (g) {
      g.pano ??= [];
      g.pano.push(o.kayit);
      if (g.pano.length > 200) g.pano.splice(0, g.pano.length - 200);
    }
  } else if (o.e === 'izin' && o.izin) {
    const g = durum.gorevler.find((x) => x.id === o.id);
    if (g) {
      g.izinler ??= [];
      if (!g.izinler.some((x) => x.no === o.izin.no)) g.izinler.push(o.izin);
    }
  } else if (o.e === 'sil') {
    durum.gorevler = durum.gorevler.filter((g) => g.id !== o.id);
    if (durum.aktifId === o.id) durum.aktifId = null;
  }
  sahne?.ciz();
}

export function suruHaritasi(tuval, ctx) {
  let acik = true, bekle = false, seciliId = null, kurulumAcik = false, ekleAcik = false, sekme = 'akis', suzUye = null;
  let hedefTaslak = '', yonTaslak = '';
  let ekleTaslak = { alan: '', motor: 'claude', model: '', rol: '' };
  let mod = 'duzenle', calisma = 'paralel', turSiniri = 5, bekleme = 5, dal = false, kisa = false;
  // Seçili işçiler: [{ uid, alan, motor, model, rol }]
  const ilkAjanlar = ctx.ajanlar().slice(0, 2);
  let seciliUyeler = ilkAjanlar.map((a, i) => ({ uid: `u-${i}`, alan: a.id, motor: 'claude', model: '', rol: '' }));
  let uidSayac = seciliUyeler.length;
  const sonrakiAjan = (mevcut) => ctx.ajanlar().find((a) => !mevcut.includes(a.id)) || ctx.ajanlar()[0] || null;

  const arena = h('div.surusahne');
  const panel = h('aside.dtpanel.surupanel', { 'aria-label': cevir('swarm') });
  doldur(tuval, h('div.suru', arena, panel));

  const seciliGorev = () => {
    if (seciliId) return durum.gorevler.find((g) => g.id === seciliId) || null;
    if (durum.aktifId) return durum.gorevler.find((g) => g.id === durum.aktifId) || null;
    return durum.gorevler[0] || null;
  };

  const bagBul = (ref) => {
    const d = ctx.D().dosyalar.find((x) => x.yol === ref || x.yol.endsWith('/' + ref.replace(/^~\/|^\.\//, '')));
    return d ? { hedef: d.yol } : null;
  };

  const kuruluMotorlar = () => {
    const l = [{ id: 'claude', ad: 'Claude' }];
    for (const t of hedefler) if (t.id !== 'claude' && t.var) l.push({ id: t.id, ad: t.ad });
    return l;
  };

  function ipler() {
    const iz = arena.querySelector('.suruizgara');
    if (!iz) return;
    iz.querySelector(':scope>svg.hip')?.remove();
    const hedefEl = iz.querySelector('.kizilelma');
    if (!hedefEl) return;
    const r = iz.getBoundingClientRect();
    const hr = hedefEl.getBoundingClientRect();
    const cx = hr.left + hr.width / 2 - r.left;
    const cy = hr.top + hr.height / 2 - r.top;
    const g = document.createElementNS(NS, 'svg');
    g.setAttribute('class', 'hip');
    g.setAttribute('aria-hidden', 'true');
    for (const el of iz.querySelectorAll('.suruajan')) {
      const br = el.getBoundingClientRect();
      const bx = br.left + br.width / 2 - r.left;
      const by = br.top + br.height / 2 - r.top;
      const my = (cy + by) / 2;
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', `M${cx} ${cy}C${cx} ${my} ${bx} ${my} ${bx} ${by}`);
      const sinif = el.classList.contains('calisiyor') ? 'yanik' : el.classList.contains('tamam') ? 'secili' : '';
      if (sinif) p.setAttribute('class', sinif);
      g.append(p);
    }
    iz.prepend(g);
  }

  function arenaCiz() {
    const g = kurulumAcik ? null : seciliGorev();
    const aktifMi = g && g.durum === 'calisiyor';
    const gosterUyeler = g ? g.uyeler : seciliUyeler.map((u) => ({
      id: u.uid,
      alan: u.alan,
      ad: ctx.alan(u.alan)?.ad || u.alan,
      rol: u.rol,
      motor: u.motor,
      model: u.model || null,
      durum: 'bekliyor',
      sonIslem: cevir('swAgentWaiting'),
      dokunulan: [],
    }));

    const merkez = h('div.kizilelma' + (aktifMi ? '.calisiyor' : g ? '.' + g.durum : ''),
      h('div.kizilikon', ikon('hedef')),
      h('div.kizilmetin',
        h('span.kizilrozet', g ? durumMetni(g) : cevir('swStatusIdle'), g && g.tur > 0 ? ' · ' + turMetni(g) : ''),
        h('h2', g ? g.hedef : (hedefTaslak.trim() || cevir('swarm'))),
        !g && h('p', cevir('swEmptyArena'))));

    const kartlar = gosterUyeler.map((u) => {
      const kz = stilKazan(u.motor);
      kz.motor(u.motor, [u.motor]);
      const sec = g && suzUye === u.id;
      const kart = h('div.suruajan.hub' + (u.durum === 'calisiyor' ? '.calisiyor' : u.durum === 'tamam' ? '.tamam' : u.durum === 'hata' ? '.hata' : '') + (sec ? '.secili' : ''),
        h('button.suruajantik', {
          'aria-pressed': String(!!sec),
          onclick: () => {
            if (!g) return;
            suzUye = suzUye === u.id ? null : u.id;
            sekme = 'akis';
            simdiCiz();
          },
        },
          h('div.top', kz),
          stil().gezgin && gezginYap(u.durum === 'calisiyor' ? 'yaz' : 'bekliyor', u.motor),
          h('b', u.ad),
          u.rol && h('span.sururol', u.rol),
          h('span.surumotor', motorIkon(u.motor), motorAdi(u.motor)),
          u.model && h('span.surumodel', { title: u.model }, modelEtiketi(u.motor, u.model)),
          h('div.huby', uyeDurumMetni(u)),
          (u.dokunulan?.length > 0) && h('small.surudok', cevir('swTouched', { n: u.dokunulan.length }))),
        g && h('button.ikd.surudetay', {
          title: cevir('dtOpen'),
          'aria-label': cevir('dtOpen'),
          onclick: (e) => { e.stopPropagation(); ctx.detay(u.alan); },
        }, ikon('dagit')),
        g && g.durum !== 'tamam' && g.uyeler.length > 1 && h('button.ikd.suruayril', {
          title: cevir('swRemoveAgent'),
          'aria-label': cevir('swRemoveAgent'),
          onclick: dene(async (e) => {
            e.stopPropagation();
            const r = await api('suru-uye-cikar', { id: g.id, uyeId: u.id });
            if (suzUye === u.id) suzUye = null;
            suruOlay({ e: 'durum', gorev: r.gorev, aktifId: durum.aktifId });
          }),
        }, ikon('carpi')));
      kart.dataset.motor = u.motor;
      return kart;
    });

    const ekleKart = (!g || (g.durum !== 'tamam' && g.uyeler.length < MAX_UYE)) && ctx.ajanlar().length > 0 && h('button.suruajan.suruajanekle', {
      type: 'button',
      onclick: () => {
        if (!g) {
          const a = sonrakiAjan(seciliUyeler.map((x) => x.alan));
          if (!a || seciliUyeler.length >= MAX_UYE) return;
          seciliUyeler.push({ uid: `u-${++uidSayac}`, alan: a.id, motor: 'claude', model: '', rol: '' });
          simdiCiz(true);
          return;
        }
        ekleAcik = true;
        ekleTaslak.alan = sonrakiAjan(g.uyeler.map((x) => x.alan))?.id || '';
        simdiCiz(true);
        panel.querySelector('.suruekleform input')?.focus();
      },
    }, ikon('arti'), h('span', cevir('swAddWorker')));

    doldur(arena, h('div.suruizgara', merkez, h('div.suruajanlar', kartlar, ekleKart)));
    ipler();
  }

  function kurulumCiz() {
    const ajanlar = ctx.ajanlar();
    const motorlar = kuruluMotorlar();
    let basliyor = false;
    const baslat = dene(async () => {
      if (basliyor) return;
      const hedef = hedefTaslak.trim();
      if (!hedef) { hedefAlan.focus(); return tost(cevir('errSwarmGoal')); }
      if (!seciliUyeler.length) return tost(cevir('errSwarmAgents'));
      basliyor = true;
      baslaDugme.disabled = true;
      try {
        const r = await api('suru-basla', {
          hedef,
          uyeler: seciliUyeler.map((u) => ({ alan: u.alan, motor: u.motor, ...(u.model ? { model: u.model } : {}), rol: u.rol })),
          ayar: { mod, calisma, turSiniri: Number(turSiniri), bekleme: Number(bekleme), dal, kisa },
        });
        kurulumAcik = false;
        seciliId = r.gorev.id;
        suzUye = null;
        sekme = 'akis';
        hedefTaslak = '';
        suruOlay({ e: 'durum', gorev: r.gorev, aktifId: r.gorev.id });
      } finally {
        basliyor = false;
        baslaDugme.disabled = false;
      }
    });
    const hedefAlan = h('textarea.suruhedef', {
      placeholder: cevir('swGoalPlaceholder'),
      'aria-label': cevir('swGoal'),
      value: hedefTaslak,
      oninput: (e) => {
        hedefTaslak = e.target.value;
        const bas = arena.querySelector('.kizilmetin h2');
        if (bas) bas.textContent = hedefTaslak.trim() || cevir('swarm');
      },
      onkeydown: (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); baslat(); }
      },
    });
    const baslaDugme = h('button.dugme.ana.surubasla', { onclick: baslat }, ikon('hedef'), cevir('swStart'));

    return h('div.suruform',
      h('div.suruformbas',
        h('h3', cevir('swConfig')),
        durum.gorevler.length > 0 && h('button.dugme', { onclick: () => { kurulumAcik = false; simdiCiz(); } }, cevir('cancel'))),
      h('label.surulabel', cevir('swGoal'), hedefAlan),
      h('div.suruuyebas',
        h('span', `${cevir('swSelectAgents')} (${seciliUyeler.length})`),
        ajanlar.length > 0 && h('div.surusayac',
          h('button.suruekle', {
            type: 'button',
            disabled: seciliUyeler.length <= 1,
            'aria-label': cevir('swRemoveAgent'),
            onclick: () => { if (seciliUyeler.length > 1) { seciliUyeler.pop(); simdiCiz(true); } },
          }, '−'),
          h('button.suruekle', {
            type: 'button',
            disabled: seciliUyeler.length >= MAX_UYE,
            onclick: () => {
              const a = sonrakiAjan(seciliUyeler.map((x) => x.alan));
              if (!a || seciliUyeler.length >= MAX_UYE) return;
              seciliUyeler.push({ uid: `u-${++uidSayac}`, alan: a.id, motor: 'claude', model: '', rol: '' });
              simdiCiz(true);
            },
          }, ikon('arti'), cevir('swAddWorker')))),
      ajanlar.some((a) => !seciliUyeler.some((u) => u.alan === a.id)) && h('div.suruhizli',
        ajanlar.filter((a) => !seciliUyeler.some((u) => u.alan === a.id)).map((a) => h('button', {
          type: 'button',
          onclick: () => {
            if (seciliUyeler.length >= MAX_UYE) return;
            seciliUyeler.push({ uid: `u-${++uidSayac}`, alan: a.id, motor: 'claude', model: '', rol: '' });
            simdiCiz(true);
          },
        }, ikon('arti'), a.ad))),
      h('div.suruuyeler',
        seciliUyeler.map((u) => {
          const mlist = motorModelleri(u.motor);
          return h('div.suruuyesat',
            h('div.suruuyeust',
              h('select', {
                'aria-label': cevir('whichAgent'),
                onchange: (e) => { u.alan = e.target.value; simdiCiz(); },
              }, ajanlar.map((a) => h('option', { value: a.id, selected: a.id === u.alan }, a.ad))),
              motorlar.length > 1 && h('select', {
                'aria-label': cevir('chooseEngine'),
                onchange: (e) => { u.motor = e.target.value; u.model = ''; simdiCiz(true); },
              }, motorlar.map((m) => h('option', { value: m.id, selected: m.id === u.motor }, m.ad))),
              seciliUyeler.length > 1 && h('button.ikd', {
                type: 'button',
                title: cevir('close'),
                'aria-label': cevir('close'),
                onclick: () => { seciliUyeler = seciliUyeler.filter((x) => x.uid !== u.uid); simdiCiz(); },
              }, ikon('carpi'))),
            mlist.length > 0 && h('select.surumodelsec', {
              'aria-label': cevir('chooseModel'),
              onchange: (e) => { u.model = e.target.value; simdiCiz(); },
            }, [h('option', { value: '', selected: !u.model }, cevir('swModelDefault')), ...mlist.map((m) => h('option', { value: m.id, selected: m.id === u.model }, m.ad))]),
            h('input.sururolgiris', {
              type: 'text',
              value: u.rol,
              placeholder: cevir('swRolePlaceholder'),
              oninput: (e) => { u.rol = e.target.value; },
            }));
        }),
        !ajanlar.length && h('p.dtnot', cevir('errSwarmAgents'))),
      h('div.suruayar',
        h('label', cevir('swMode'),
          h('select', { onchange: (e) => { calisma = e.target.value; } },
            [['paralel', cevir('swParallel')], ['sirali', cevir('swSequential')]].map(([v, t]) => h('option', { value: v, selected: v === calisma }, t)))),
        h('label', cevir('swRounds'),
          h('select', { onchange: (e) => { turSiniri = Number(e.target.value); } },
            [[3, '3'], [5, '5'], [10, '10'], [0, cevir('swContinuous')]].map(([v, t]) => h('option', { value: String(v), selected: v === turSiniri }, t)))),
        h('label', cevir('permission'),
          h('select', { onchange: (e) => { mod = e.target.value; } },
            [['duzenle', cevir('swPermEdits')], ['komut', cevir('swPermCommands')], ['oku', cevir('swPermRead')]].map(([v, t]) => h('option', { value: v, selected: v === mod }, t)))),
        h('label', cevir('swCooldown'),
          h('select', { onchange: (e) => { bekleme = Number(e.target.value); } },
            [[0, '0 s'], [5, '5 s'], [15, '15 s'], [30, '30 s']].map(([v, t]) => h('option', { value: String(v), selected: v === bekleme }, t))))),
      h('label.suruonay', h('input', { type: 'checkbox', checked: dal, onchange: (e) => { dal = e.target.checked; } }), h('span', cevir('swBranch'))),
      h('label.suruonay', h('input', { type: 'checkbox', checked: kisa, onchange: (e) => { kisa = e.target.checked; } }), h('span', cevir('shortModeHint'))),
      baslaDugme);
  }

  function akisCiz(g) {
    const l = (g.akis || []).filter((x) => !suzUye || !x.uyeId || x.uyeId === suzUye).slice().reverse();
    const canliMetin = g.uyeler.filter((u) => u.durum === 'calisiyor' && u.sonMetin && (!suzUye || u.id === suzUye));
    return h('div.suruakis',
      suzUye && h('button.surusuzgec', { onclick: () => { suzUye = null; simdiCiz(); } }, cevir('swAllMembers'), ikon('carpi')),
      canliMetin.map((u) => h('div.suruog.canli',
        h('div.suruogbas', h('b', u.ad), h('span', cevir('workingDots'))),
        h('div.o.md', { html: md(u.sonMetin.slice(-1500), bagBul) }))),
      l.length ? l.map((x) => {
        if (x.t === 'tur') return h('div.surutur', h('span', x.metin));
        if (x.t === 'yon') return h('div.suruog.yon', h('div.suruogbas', ikon('gonder'), h('b', cevir('swSteerSend')), h('time', saat(x.zaman))), h('p', x.metin));
        if (x.t === 'uyeEkle') return h('div.suruog.arac', ikon('arti'), h('span', x.metin), h('time', saat(x.zaman)));
        if (x.t === 'uyeCikar') return h('div.suruog.arac', ikon('carpi'), h('span', x.metin), h('time', saat(x.zaman)));
        if (x.t === 'devir') return h('div.suruog.yon', h('div.suruogbas', ikon('simsek'), h('b', x.ad || ''), h('time', saat(x.zaman))), h('p', x.metin));
        if (x.t === 'dal') return h('div.suruog.arac', ikon('dal'), h('span', x.metin));
        if (x.t === 'hata') return h('div.suruog.hata', h('div.suruogbas', h('b', x.ad || ''), h('time', saat(x.zaman))), h('p', x.metin));
        if (x.t === 'arac') {
          const dosyaVar = x.yol && ctx.dosya(x.yol);
          return h('div.suruog.arac', h('time', saat(x.zaman)), h('b', x.ad || ''), ' ',
            dosyaVar ? h('button.surudosya', { onclick: () => ctx.ac(x.yol) }, x.ne || dosyaVar.rel) : h('span', x.arac + (x.ne ? ': ' + x.ne : '')));
        }
        return h('div.suruog.metin' + (x.hedefTamam ? '.tamam' : ''),
          h('div.suruogbas', h('b', x.ad || ''), x.hedefTamam && h('span.surutik', cevir('swAgentDone')), h('time', saat(x.zaman))),
          h('div.o.md', { html: md(x.metin || '', bagBul) }));
      }) : !canliMetin.length && h('p.dtnot', cevir('swEmptyFeed')));
  }

  function panoCiz(g) {
    const l = [...(g.pano || [])].reverse();
    if (!l.length) return h('p.dtnot', cevir('swEmptyBoard'));
    return h('div.surupano', l.map((p) => h('article.surupanokart' + (p.hata ? '.hata' : p.hedefTamam ? '.tamam' : ''),
      h('div.suruogbas',
        motorIkon(p.motor),
        h('b', `${p.ad}${p.rol ? ' · ' + p.rol : ''}`),
        p.model && h('span.surumodel', modelEtiketi(p.motor, p.model)),
        h('span', cevir('swRound', { n: p.tur })),
        p.hedefTamam && h('span.surutik', cevir('swAgentDone')),
        h('time', saat(p.zaman))),
      h('p', p.ozet),
      p.dosyalar?.length > 0 && h('div.surudosyalar', p.dosyalar.map((yol) => (ctx.dosya(yol)
        ? h('button.surudosya', { onclick: () => ctx.ac(yol) }, yol.split('/').at(-1))
        : h('span', yol.split('/').at(-1))))))));
  }

  function gecmisCiz() {
    if (!durum.gorevler.length) return h('p.dtnot', cevir('swEmptyHistory'));
    return h('div.surugecmis', durum.gorevler.map((g) => h('div.surugecsat' + (seciliGorev()?.id === g.id ? '.secili' : ''),
      h('button.surugecsec', { onclick: () => { seciliId = g.id; kurulumAcik = false; suzUye = null; sekme = 'akis'; simdiCiz(); } },
        h('b', g.hedef),
        h('small', `${durumMetni(g)} · ${turMetni(g)} · ${tarih(g.guncelleme)}`)),
      durum.aktifId !== g.id && h('button.ikd.surugecsil', {
        title: cevir('swDeleteMission'),
        'aria-label': cevir('swDeleteMission'),
        onclick: dene(async () => {
          await api('suru-sil', { id: g.id });
          suruOlay({ e: 'sil', id: g.id });
          if (seciliId === g.id) seciliId = null;
          simdiCiz();
        }),
      }, ikon('cop')))));
  }

  function panelCiz() {
    const kay = panel.scrollTop;
    const g = seciliGorev();
    const gosterKurulum = kurulumAcik || !g;

    const ust = h('div.suruust',
      g && !gosterKurulum && g.durum === 'calisiyor' && h('button.dugme', { onclick: dene(() => api('suru-duraklat', { id: g.id })) }, ikon('dur'), cevir('swPause')),
      g && !gosterKurulum && ['duraklatildi', 'durdu', 'hata', 'tamam'].includes(g.durum) && !durum.aktifId && h('button.dugme.ana', { onclick: dene(() => api('suru-devam', { id: g.id })) }, ikon('oynat'), cevir('swResume')),
      g && !gosterKurulum && g.durum === 'calisiyor' && h('button.dugme', { onclick: dene(() => api('suru-dur', { id: g.id })) }, cevir('swStop')),
      g && !gosterKurulum && g.durum !== 'tamam' && g.uyeler.length < MAX_UYE && h('button.dugme', {
        onclick: () => {
          ekleAcik = !ekleAcik;
          if (ekleAcik) ekleTaslak.alan = sonrakiAjan(g.uyeler.map((x) => x.alan))?.id || '';
          simdiCiz(true);
        },
      }, ikon('arti'), cevir('swAddWorker')),
      !gosterKurulum && h('button.dugme', { onclick: () => { kurulumAcik = true; ekleAcik = false; simdiCiz(true); } }, ikon('arti'), cevir('swNewMission')));

    const ajanlar = ctx.ajanlar();
    const motorlar = kuruluMotorlar();
    if (g && ekleAcik && (!ekleTaslak.alan || !ajanlar.some((a) => a.id === ekleTaslak.alan))) {
      ekleTaslak.alan = sonrakiAjan(g.uyeler.map((x) => x.alan))?.id || '';
    }
    const ekleModeller = motorModelleri(ekleTaslak.motor);
    const ekleForm = g && !gosterKurulum && ekleAcik && g.durum !== 'tamam' && h('form.suruekleform', {
      onsubmit: dene(async (e) => {
        e.preventDefault();
        if (!ekleTaslak.alan) return;
        const r = await api('suru-uye-ekle', { id: g.id, alan: ekleTaslak.alan, motor: ekleTaslak.motor, ...(ekleTaslak.model ? { model: ekleTaslak.model } : {}), rol: ekleTaslak.rol });
        ekleAcik = false;
        ekleTaslak.rol = '';
        ekleTaslak.model = '';
        suruOlay({ e: 'durum', gorev: r.gorev, aktifId: durum.aktifId });
        tost(cevir('swAgentAdded', { name: r.uye.rol ? `${r.uye.ad} (${r.uye.rol})` : r.uye.ad }));
        simdiCiz(true);
      }),
    },
      h('div.suruuyeust',
        h('select', {
          'aria-label': cevir('whichAgent'),
          onchange: (e) => { ekleTaslak.alan = e.target.value; },
        }, ajanlar.map((a) => h('option', { value: a.id, selected: a.id === ekleTaslak.alan }, a.ad))),
        motorlar.length > 1 && h('select', {
          'aria-label': cevir('chooseEngine'),
          onchange: (e) => { ekleTaslak.motor = e.target.value; ekleTaslak.model = ''; simdiCiz(true); },
        }, motorlar.map((m) => h('option', { value: m.id, selected: m.id === ekleTaslak.motor }, m.ad)))),
      ekleModeller.length > 0 && h('select.surumodelsec', {
        'aria-label': cevir('chooseModel'),
        onchange: (e) => { ekleTaslak.model = e.target.value; },
      }, [h('option', { value: '', selected: !ekleTaslak.model }, cevir('swModelDefault')), ...ekleModeller.map((m) => h('option', { value: m.id, selected: m.id === ekleTaslak.model }, m.ad))]),
      h('input.sururolgiris', {
        type: 'text',
        value: ekleTaslak.rol,
        placeholder: cevir('swRolePlaceholder'),
        oninput: (e) => { ekleTaslak.rol = e.target.value; },
      }),
      h('div.surueklealt',
        h('button.dugme', { type: 'button', onclick: () => { ekleAcik = false; simdiCiz(true); } }, cevir('cancel')),
        h('button.dugme.ana', { type: 'submit' }, cevir('swAdd'))));

    const izinler = g && !gosterKurulum ? (g.izinler || []).filter((i) => i.yanit === null).map((i) => h('div.izin',
      h('p', `${i.ad}: `, cevir('askCommand', { name: i.arac })),
      i.not && h('p.arac', i.not),
      h('pre', h('code', i.komut)),
      h('p.izindugme',
        h('button.evet', { onclick: dene(async () => { i.yanit = true; simdiCiz(); await api('suru-izin', { no: i.no, evet: true }); }) }, cevir('allowCommand')),
        h('button', { onclick: dene(async () => { i.yanit = false; simdiCiz(); await api('suru-izin', { no: i.no, evet: false }); }) }, cevir('denyCommand'))))) : [];

    const yonlendirme = g && !gosterKurulum && ['calisiyor', 'duraklatildi'].includes(g.durum) && h('form.suruyon', {
      onsubmit: dene(async (e) => {
        e.preventDefault();
        const metin = yonTaslak.trim();
        if (!metin) return;
        await api('suru-yonlendir', { id: g.id, metin });
        yonTaslak = '';
        tost(cevir('swSteered'));
        simdiCiz(true);
      }),
    },
      h('input', { type: 'text', value: yonTaslak, placeholder: cevir('swSteerPlaceholder'), oninput: (e) => { yonTaslak = e.target.value; } }),
      h('button.dugme', { type: 'submit' }, cevir('swSteerSend')));

    const sekmeler = !gosterKurulum && h('div.sekme.surusekme',
      [['akis', cevir('swTabFeed')], ['pano', cevir('swTabBoard')], ['gecmis', cevir('swTabHistory')]].map(([k, t]) =>
        h('button', { 'aria-pressed': String(sekme === k), onclick: () => { sekme = k; simdiCiz(); } }, t)));

    const icerik = gosterKurulum
      ? [kurulumCiz(), durum.gorevler.length > 0 && h('div.suruayrac', h('h3', cevir('swTabHistory')), gecmisCiz())]
      : [ekleForm, izinler, yonlendirme, sekmeler, h('div.surusekmekap', sekme === 'pano' ? panoCiz(g) : sekme === 'gecmis' ? gecmisCiz() : akisCiz(g))];

    doldur(panel, ust.childNodes.length ? ust : null, icerik);
    panel.scrollTop = kay;
  }

  function simdiCiz(zorla = false) {
    if (!acik) return;
    // Yazı yazarken odak kaybolmasın, ama canlı akış/pano güncel kalsın
    const od = document.activeElement;
    if (!zorla && panel.contains(od) && (od.tagName === 'TEXTAREA' || od.tagName === 'INPUT')) {
      arenaCiz();
      const kap = panel.querySelector('.surusekmekap'), g = !kurulumAcik && seciliGorev();
      if (kap && g) doldur(kap, sekme === 'pano' ? panoCiz(g) : sekme === 'gecmis' ? gecmisCiz() : akisCiz(g));
      return;
    }
    arenaCiz();
    panelCiz();
  }

  function ciz() {
    if (bekle) return;
    bekle = true;
    setTimeout(() => { bekle = false; simdiCiz(); }, 40);
  }

  const boyut = new ResizeObserver(ipler);
  boyut.observe(arena);
  sahne = { ciz, guncelle: ciz };
  simdiCiz();

  Promise.all([
    api('suru').catch(() => null),
    api('devir').catch(() => null),
    api('modeller').catch(() => null),
  ]).then(([s, d, m]) => {
    if (!acik) return;
    if (s) {
      durum = s;
      if (!seciliId && s.aktifId) seciliId = s.aktifId;
    }
    if (d?.hedefler) hedefler = [{ id: 'claude', ad: 'Claude', var: true }, ...d.hedefler];
    if (m) modeller = { claude: m.modeller || [], gemini: m.gemini?.modeller || [] };
    simdiCiz();
  });

  return {
    guncelle: ciz,
    kapat: () => {
      acik = false;
      boyut.disconnect();
      if (sahne?.ciz === ciz) sahne = null;
    },
  };
}
