// logik.js – reine Rechenlogik der AutoApp, ohne Firebase.
// Alle Datumswerte sind JavaScript-Date-Objekte, Beträge in Euro.

export function letzterKm(fahrten, tankungen) {
  let m = 0;
  for (const f of fahrten) m = Math.max(m, Number(f.kmEnde) || 0);
  for (const t of tankungen) m = Math.max(m, Number(t.km) || 0);
  return m;
}

export function monatVon(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function ueberlappung(a1, a2, b1, b2) {
  return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1));
}

function summe(liste, feld) {
  return liste.reduce((s, x) => s + (Number(x[feld]) || 0), 0);
}

function gleichVerteilen(betrag, personen) {
  const anteile = {};
  if (!personen.length) return anteile;
  for (const p of personen) anteile[p] = betrag / personen.length;
  return anteile;
}

// Kilometer je Person zwischen zwei Kilometerständen (aus dem Fahrtenbuch).
export function kmJePerson(fahrten, von, bis, personen) {
  const km = {};
  for (const p of personen) km[p] = 0;
  for (const f of fahrten) {
    const o = ueberlappung(Number(f.kmStart), Number(f.kmEnde), von, bis);
    if (o > 0) km[f.uid] = (km[f.uid] || 0) + o;
  }
  return km;
}

// Tank-zu-Tank: Jede Volltankung schließt einen Abschnitt.
// Ihr Betrag (plus Teiltankungen dazwischen) wird nach den gefahrenen km
// im Abschnitt verteilt. Km ohne Fahrtenbuch-Eintrag („Lücke“) werden
// gleichmäßig auf alle Personen verteilt.
// Alles bis einschließlich der ersten Volltankung ist die „Startfüllung“
// und wird gleichmäßig geteilt.
export function tankAbschnitte(tankungen, fahrten, personen) {
  const ts = [...tankungen].sort((a, b) => a.km - b.km || a.datum - b.datum);
  const vollIdx = [];
  ts.forEach((t, i) => { if (t.voll) vollIdx.push(i); });

  const abschnitte = [];
  const verrechnet = new Set();
  let startfuellung = null;

  if (vollIdx.length > 0) {
    const erste = vollIdx[0];
    const teile = ts.slice(0, erste + 1);
    const betrag = summe(teile, "betrag");
    startfuellung = {
      km: ts[erste].km,
      datum: ts[erste].datum,
      monat: monatVon(ts[erste].datum),
      betrag,
      anteile: gleichVerteilen(betrag, personen),
      ids: teile.map((t) => t.id),
    };
    teile.forEach((t) => verrechnet.add(t.id));

    for (let k = 1; k < vollIdx.length; k++) {
      const a = ts[vollIdx[k - 1]];
      const b = ts[vollIdx[k]];
      const teileK = ts.slice(vollIdx[k - 1] + 1, vollIdx[k] + 1);
      const betragK = summe(teileK, "betrag");
      const liter = summe(teileK, "liter");
      const strecke = b.km - a.km;
      const km = kmJePerson(fahrten, a.km, b.km, personen);
      const erfasst = Object.values(km).reduce((s, x) => s + x, 0);
      const luecke = Math.max(0, strecke - erfasst);
      let anteile = {};
      if (strecke <= 0 || erfasst + luecke <= 0) {
        anteile = gleichVerteilen(betragK, personen);
      } else {
        const basis = Math.max(strecke, erfasst); // doppelt erfasste km abfangen
        const n = personen.length || 1;
        const alle = new Set([...personen, ...Object.keys(km)]);
        for (const p of alle) {
          const eigen = (km[p] || 0) + (personen.includes(p) ? luecke / n : 0);
          anteile[p] = (eigen / basis) * betragK;
        }
      }
      abschnitte.push({
        von: a.km,
        bis: b.km,
        datum: b.datum,
        monat: monatVon(b.datum),
        betrag: betragK,
        liter,
        strecke,
        km,
        luecke,
        doppelt: Math.max(0, erfasst - strecke),
        ctProKm: strecke > 0 ? (betragK / strecke) * 100 : 0,
        anteile,
        ids: teileK.map((t) => t.id),
      });
      teileK.forEach((t) => verrechnet.add(t.id));
    }
  }

  // Offener Abschnitt seit der letzten Volltankung
  const letzteVoll = vollIdx.length ? ts[vollIdx[vollIdx.length - 1]] : null;
  const offeneTankungen = ts.filter((t) => !verrechnet.has(t.id));
  const startKm = letzteVoll ? letzteVoll.km : null;
  const endKm = letzterKm(fahrten, tankungen);
  const offen = {
    abKm: startKm,
    km: startKm !== null ? kmJePerson(fahrten, startKm, Math.max(endKm, startKm), personen) : {},
    tankungen: offeneTankungen,
    betrag: summe(offeneTankungen, "betrag"),
  };

  return { abschnitte, startfuellung, offen, verrechnet };
}

// Saldo je Person: positiv = bekommt Geld, negativ = schuldet Geld.
// Offene (noch nicht verrechnete) Tankungen zählen erst, wenn ihr Abschnitt
// mit einer Volltankung abgeschlossen ist.
export function salden(personen, daten, ergebnis) {
  const { tankungen, ausgaben, zahlungen } = daten;
  const s = {};
  for (const p of personen) s[p] = 0;
  const add = (u, v) => { s[u] = (s[u] || 0) + v; };

  for (const t of tankungen) if (ergebnis.verrechnet.has(t.id)) add(t.uid, Number(t.betrag) || 0);
  if (ergebnis.startfuellung) for (const [u, v] of Object.entries(ergebnis.startfuellung.anteile)) add(u, -v);
  for (const a of ergebnis.abschnitte) for (const [u, v] of Object.entries(a.anteile)) add(u, -v);

  for (const a of ausgaben) {
    const b = Number(a.betrag) || 0;
    add(a.uid, b);
    for (const p of personen) add(p, -b / (personen.length || 1));
  }
  for (const z of zahlungen) {
    const b = Number(z.betrag) || 0;
    add(z.von, b);
    add(z.an, -b);
  }
  for (const k of Object.keys(s)) s[k] = Math.round(s[k] * 100) / 100;
  return s;
}

// Wer zahlt wem, mit möglichst wenigen Überweisungen.
export function ausgleich(saldo) {
  const schuldner = [];
  const glaeubiger = [];
  for (const [u, v] of Object.entries(saldo)) {
    if (v < -0.005) schuldner.push({ u, v: -v });
    else if (v > 0.005) glaeubiger.push({ u, v });
  }
  schuldner.sort((a, b) => b.v - a.v);
  glaeubiger.sort((a, b) => b.v - a.v);
  const ergebnis = [];
  let i = 0, j = 0;
  while (i < schuldner.length && j < glaeubiger.length) {
    const b = Math.min(schuldner[i].v, glaeubiger[j].v);
    if (b >= 0.01) ergebnis.push({ von: schuldner[i].u, an: glaeubiger[j].u, betrag: Math.round(b * 100) / 100 });
    schuldner[i].v -= b;
    glaeubiger[j].v -= b;
    if (schuldner[i].v < 0.005) i++;
    if (glaeubiger[j].v < 0.005) j++;
  }
  return ergebnis;
}

export function ueberschneidung(buchungen, start, ende, ohneId) {
  return buchungen.filter((b) => b.id !== ohneId && start < b.ende && ende > b.start);
}

// Monatsübersicht: Spritanteile nach km, Anteile an der Startfüllung (nach Abschlussdatum der Abschnitte), Ausgaben, km.
export function monatsUebersicht(personen, daten, ergebnis) {
  const monate = {};
  const get = (m) => (monate[m] ||= { monat: m, abschnitte: [], ausgaben: [], sprit: {}, startanteil: {}, fix: {}, km: {} });
  const add = (o, u, v) => { o[u] = (o[u] || 0) + v; };

  if (ergebnis.startfuellung) {
    const m = get(ergebnis.startfuellung.monat);
    for (const [u, v] of Object.entries(ergebnis.startfuellung.anteile)) add(m.startanteil, u, v);
    m.start = ergebnis.startfuellung;
  }
  for (const a of ergebnis.abschnitte) {
    const m = get(a.monat);
    m.abschnitte.push(a);
    for (const [u, v] of Object.entries(a.anteile)) add(m.sprit, u, v);
  }
  for (const a of daten.ausgaben) {
    const m = get(monatVon(a.datum));
    m.ausgaben.push(a);
    for (const p of personen) add(m.fix, p, (Number(a.betrag) || 0) / (personen.length || 1));
  }
  for (const f of daten.fahrten) {
    const m = get(monatVon(f.datum));
    add(m.km, f.uid, Math.max(0, f.kmEnde - f.kmStart));
  }
  return Object.values(monate).sort((a, b) => (a.monat < b.monat ? 1 : -1));
}

// Eine Tankung gilt als abgerechnet, sobald nach ihrem Eintragen eine
// Ausgleichszahlung erfasst wurde. Bis dahin darf sie geändert werden.
export function tankungGesperrt(t, zahlungen) {
  if (!(t.erstellt instanceof Date)) return false;
  return zahlungen.some((z) => z.datum instanceof Date && z.datum > t.erstellt);
}
