// AutoApp – gemeinsames Auto: Buchung, Fahrtenbuch, Tanken, Abrechnung.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  initializeFirestore, persistentLocalCache, collection, addDoc, deleteDoc, doc, setDoc, updateDoc,
  onSnapshot, Timestamp, serverTimestamp,
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  letzterKm, monatVon, tankAbschnitte, salden, ausgleich, ueberschneidung, monatsUebersicht, tankungGesperrt,
} from "./logik.js?v=2";

const firebaseConfig = {
  apiKey: "AIzaSyA2kiMl1CWibE03_Fhq1JULIaSGjBBxz-g",
  authDomain: "autoapp-4136b.firebaseapp.com",
  projectId: "autoapp-4136b",
  storageBucket: "autoapp-4136b.firebasestorage.app",
  messagingSenderId: "1090799687006",
  appId: "1:1090799687006:web:b3b655f9fdebc59b42abcf",
};

const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
let db;
try {
  db = initializeFirestore(fb, { localCache: persistentLocalCache() });
} catch {
  db = initializeFirestore(fb, {});
}

const SAMMLUNGEN = ["buchungen", "fahrten", "tankungen", "ausgaben", "zahlungen"];
const DATUMSFELDER = ["start", "ende", "datum", "erstellt"];
const FARBEN = ["#0f766e", "#c2410c", "#7c3aed", "#2563eb"];
const WOCHENTAGE = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

const S = {
  user: null,
  personen: {},
  buchungen: [], fahrten: [], tankungen: [], ausgaben: [], zahlungen: [],
  geladen: new Set(),
  tab: "start",
  tag: heute0(),
  monat: monatsErster(heute0()),
  bearbeite: null,
  meldung: null,
  fehler: null,
  abos: [],
};

const app = document.getElementById("app");
const eur = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const zahl = new Intl.NumberFormat("de-DE");
const zeitFmt = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const tagFmt = new Intl.DateTimeFormat("de-DE", { weekday: "short", day: "numeric", month: "numeric" });
const datumFmt = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
const tagLangFmt = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
const monatFmt =new Intl.DateTimeFormat("de-DE", { month: "long", year: "numeric" });

// ---------- Hilfen ----------
function heute0() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }
function monatsErster(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function komma(v) { return v === null || v === undefined ? "" : String(v).replace(".", ","); }
function farbe(uid) { const i = personenListe().indexOf(uid); return FARBEN[Math.max(0, i) % FARBEN.length]; }
function punkt(uid) { return `<i class="farbe" style="background:${farbe(uid)}"></i>`; }
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function pad(n) { return String(n).padStart(2, "0"); }
function alsDatumZeit(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`; }
function alsDatum(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function ausDatum(v) { return new Date(`${v}T12:00`); }
function nummer(v) { return Number(String(v).replace(/\s/g, "").replace(",", ".")); }
function name(uid) { return S.personen[uid]?.name || "Unbekannt"; }
function personenListe() { return Object.keys(S.personen).sort((a, b) => name(a).localeCompare(name(b), "de")); }
function ich() { return S.user?.uid; }
function geld(v) { return eur.format(v || 0); }
function saldoText(v) {
  if (v > 0.005) return `<span class="plus">bekommt ${geld(v)}</span>`;
  if (v < -0.005) return `<span class="minus">schuldet ${geld(-v)}</span>`;
  return `<span class="leise">ausgeglichen</span>`;
}
function monatName(m) { const [j, mo] = m.split("-").map(Number); return monatFmt.format(new Date(j, mo - 1, 1)); }
function zeigeMeldung(text) { S.meldung = text; S.fehler = null; render(true); setTimeout(() => { if (S.meldung === text) { S.meldung = null; render(); } }, 3500); }
function zeigeFehler(text) { S.fehler = text; S.meldung = null; render(true); }

function wandeln(snap) {
  return snap.docs.map((d) => {
    const x = { id: d.id, ...d.data() };
    for (const f of DATUMSFELDER) if (x[f] instanceof Timestamp) x[f] = x[f].toDate();
    return x;
  });
}

// ---------- Anmeldung und Daten ----------
onAuthStateChanged(auth, (user) => {
  S.abos.forEach((u) => u());
  S.abos = [];
  S.user = user;
  S.geladen = new Set();
  if (!user) { render(true); return; }
  S.abos.push(onSnapshot(collection(db, "personen"), (snap) => {
    S.personen = {};
    for (const d of snap.docs) S.personen[d.id] = d.data();
    S.geladen.add("personen");
    render();
  }, datenFehler));
  for (const c of SAMMLUNGEN) {
    S.abos.push(onSnapshot(collection(db, c), (snap) => {
      S[c] = wandeln(snap);
      S.geladen.add(c);
      render();
    }, datenFehler));
  }
  render(true);
});

function keinZugriffText() {
  return `Kein Zugriff für ${S.user?.email || "diese Adresse"}. Die Adresse muss in den Firebase-Regeln stehen, genau so geschrieben und klein.`;
}

function datenFehler(e) {
  console.error(e);
  zeigeFehler(e.code === "permission-denied"
    ? keinZugriffText()
    : `Fehler beim Laden: ${e.message}`);
}

// ---------- Rendern ----------
let aufgeschoben = false;
function render(sofort = false) {
  const fokus = document.activeElement;
  if (!sofort && fokus && ["INPUT", "TEXTAREA", "SELECT"].includes(fokus.tagName)) {
    if (!aufgeschoben) { aufgeschoben = true; fokus.addEventListener("blur", () => { aufgeschoben = false; setTimeout(render, 0); }, { once: true }); }
    return;
  }
  const werte = {};
  app.querySelectorAll("input[id], textarea[id], select[id]").forEach((el) => { werte[el.id] = el.type === "checkbox" ? el.checked : el.value; });

  if (!S.user) { app.innerHTML = anmeldeSeite(); verbinden(); return; }
  const fertig = S.geladen.has("personen") && SAMMLUNGEN.every((c) => S.geladen.has(c));
  if (!fertig) { app.innerHTML = `<div class="laden">Lädt …${S.fehler ? `<div class="fehler">${esc(S.fehler)}</div>` : ""}</div>`; return; }
  if (!S.personen[ich()]) { app.innerHTML = nameSeite(); verbinden(); return; }

  const seiten = { start: startSeite, buchen: buchenSeite, fahrt: fahrtSeite, tanken: tankenSeite, abrechnung: abrechnungSeite };
  const titel = { start: "Übersicht", buchen: "Buchen", fahrt: "Fahrt", tanken: "Tanken", abrechnung: "Abrechnung" };
  app.innerHTML = `
    <header><h1>${titel[S.tab]}</h1><span class="wer">${esc(name(ich()))}</span></header>
    <main>
      ${S.meldung ? `<div class="hinweis">${esc(S.meldung)}</div>` : ""}
      ${S.fehler ? `<div class="fehler">${esc(S.fehler)}</div>` : ""}
      ${seiten[S.tab]()}
    </main>
    <nav class="tabs">
      ${[["start", "🏠", "Übersicht"], ["buchen", "📅", "Buchen"], ["fahrt", "🚗", "Fahrt"], ["tanken", "⛽", "Tanken"], ["abrechnung", "💶", "Abrechnung"]]
        .map(([k, s, t]) => `<button data-tab="${k}" class="${S.tab === k ? "aktiv" : ""}"><span class="sym">${s}</span>${t}</button>`).join("")}
    </nav>`;
  for (const [id, v] of Object.entries(werte)) {
    const el = document.getElementById(id);
    if (!el || el.dataset.frisch) continue;
    if (el.type === "checkbox") el.checked = v; else el.value = v;
  }
  verbinden();
}

function anmeldeSeite() {
  return `<div class="anmelden">
    <h1>AutoApp</h1><p class="leise">Unser gemeinsames Auto</p>
    <form id="f-login" class="karte">
      <label for="l-mail">E-Mail</label><input id="l-mail" type="email" autocomplete="username" required>
      <label for="l-pw">Passwort</label><input id="l-pw" type="password" autocomplete="current-password" required>
      ${S.fehler ? `<div class="fehler">${esc(S.fehler)}</div>` : ""}
      ${S.meldung ? `<div class="hinweis">${esc(S.meldung)}</div>` : ""}
      <button class="haupt" type="submit">Anmelden</button>
      <button class="link" type="button" data-aktion="pw-vergessen">Passwort vergessen?</button>
    </form></div>`;
}

function nameSeite() {
  return `<div class="anmelden">
    <h1>Willkommen</h1><p class="leise">Wie sollen dich die anderen in der App sehen?</p>
    <form id="f-name" class="karte">
      <label for="n-name">Dein Name</label><input id="n-name" required maxlength="30" placeholder="z. B. Philipp">
      ${S.fehler ? `<div class="fehler">${esc(S.fehler)}</div>` : ""}
      <button class="haupt" type="submit">Weiter</button>
      <p class="leise">Angemeldet als ${esc(S.user?.email)}</p>
      <button class="link" type="button" data-aktion="abmelden">Abmelden</button>
    </form></div>`;
}

function aktuelleBuchung() {
  const jetzt = new Date();
  return S.buchungen.find((b) => b.start <= jetzt && b.ende > jetzt);
}
function kommendeBuchungen() {
  const jetzt = new Date();
  return S.buchungen.filter((b) => b.ende > jetzt).sort((a, b) => a.start - b.start);
}
function berechnen() {
  const personen = personenListe();
  const erg = tankAbschnitte(S.tankungen, S.fahrten, personen);
  const saldo = salden(personen, S, erg);
  return { personen, erg, saldo };
}

function startSeite() {
  const jetzt = aktuelleBuchung();
  const naechste = kommendeBuchungen().filter((b) => b !== jetzt);
  const km = letzterKm(S.fahrten, S.tankungen);
  const { personen, erg, saldo } = berechnen();
  const meine = naechste.filter((b) => b.uid === ich()).slice(0, 3);
  const offenKm = Object.entries(erg.offen.km).filter(([, v]) => v > 0);
  return `
    <div class="status ${jetzt ? "belegt" : "frei"}">
      ${jetzt
        ? `<div class="gross">${esc(name(jetzt.uid))} hat das Auto</div><div>bis ${tagFmt.format(jetzt.ende)}, ${zeitFmt.format(jetzt.ende)}</div>`
        : `<div class="gross">Das Auto ist frei</div>`}
      ${naechste[0] ? `<div class="leise">Nächste Buchung: ${esc(name(naechste[0].uid))}, ${tagFmt.format(naechste[0].start)} ${zeitFmt.format(naechste[0].start)}</div>` : ""}
    </div>
    ${jetzt && jetzt.uid === ich() ? `<button class="haupt" data-tab="fahrt">Fahrt eintragen</button><div style="height:12px"></div>` : ""}
    <div class="karte">
      <div class="zeile"><span>Letzter Kilometerstand</span><b class="rechts">${km ? zahl.format(km) + " km" : "–"}</b></div>
      <div class="zeile"><span>Dein Stand</span><span class="rechts">${saldoText(saldo[ich()] || 0)}</span></div>
    </div>
    <div class="karte">
      <h2>Seit der letzten Volltankung</h2>
      ${erg.offen.abKm === null
        ? `<p class="leise">Noch keine Volltankung eingetragen. Die erste Volltankung ist der Startpunkt der Abrechnung.</p>`
        : `<p class="leise">Ab ${zahl.format(erg.offen.abKm)} km. Wird bei der nächsten Volltankung abgerechnet.</p>
           ${offenKm.length ? offenKm.map(([u, v]) => `<div class="zeile"><span>${esc(name(u))}</span><span class="rechts">${zahl.format(v)} km</span></div>`).join("") : `<p class="leise">Noch keine Fahrten.</p>`}`}
    </div>
    <div class="karte">
      <h2>Deine nächsten Buchungen</h2>
      ${meine.length ? meine.map(buchungZeile).join("") : `<p class="leise">Keine.</p>`}
      <button class="zweit" data-tab="buchen">Auto buchen</button>
    </div>
    <div class="karte">
      <h2>Konto</h2>
      <p class="leise">Angemeldet als ${esc(S.user.email)}. Mitglieder: ${personen.map((p) => esc(name(p))).join(", ")}</p>
      <button class="zweit" data-aktion="pw-aendern">Passwort ändern (Link per E-Mail)</button>
      <button class="zweit" data-aktion="abmelden">Abmelden</button>
    </div>`;
}

function buchungZeile(b) {
  const gleicherTag = b.start.toDateString() === b.ende.toDateString();
  const zeit = gleicherTag
    ? `${tagFmt.format(b.start)}, ${zeitFmt.format(b.start)}–${zeitFmt.format(b.ende)}`
    : `${tagFmt.format(b.start)} ${zeitFmt.format(b.start)} – ${tagFmt.format(b.ende)} ${zeitFmt.format(b.ende)}`;
  return `<div class="zeile"><span>${punkt(b.uid)} <b>${esc(name(b.uid))}</b><br><span class="leise">${zeit}${b.notiz ? " · " + esc(b.notiz) : ""}</span></span>
    ${b.uid === ich() ? `<button class="klein" data-loeschen="buchungen:${b.id}">Löschen</button>` : ""}</div>`;
}

function kalender() {
  const m0 = S.monat;
  const versatz = (m0.getDay() + 6) % 7; // Montag zuerst
  const tageImMonat = new Date(m0.getFullYear(), m0.getMonth() + 1, 0).getDate();
  const wochen = Math.ceil((versatz + tageImMonat) / 7);
  const heute = heute0().getTime();
  const zellen = [];
  for (let i = 0; i < wochen * 7; i++) {
    const d = new Date(m0.getFullYear(), m0.getMonth(), 1 - versatz + i);
    const e = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
    const wer = [...new Set(S.buchungen.filter((b) => b.start < e && b.ende > d).map((b) => b.uid))];
    const klassen = ["ktag",
      d.getMonth() !== m0.getMonth() ? "fremd" : "",
      d.getTime() === heute ? "heute" : "",
      d.getTime() === S.tag.getTime() ? "aktiv" : ""].filter(Boolean).join(" ");
    zellen.push(`<button class="${klassen}" data-tag="${d.getTime()}">${d.getDate()}<span class="wer">${wer.map(punkt).join("")}</span></button>`);
  }
  const istJetzt = m0.getTime() === monatsErster(heute0()).getTime();
  return `<div class="karte">
    <div class="kalkopf">
      <button class="pfeil" data-monat="-1" aria-label="Voriger Monat">‹</button>
      <b>${monatFmt.format(m0)}</b>
      <button class="pfeil" data-monat="1" aria-label="Nächster Monat">›</button>
    </div>
    <div class="kalender">${WOCHENTAGE.map((w) => `<span class="wt">${w}</span>`).join("")}${zellen.join("")}</div>
    <div class="legende">
      ${personenListe().map((p) => `<span>${punkt(p)}${esc(name(p))}</span>`).join("")}
      ${istJetzt ? "" : `<button class="link" data-aktion="heute">Heute</button>`}
    </div>
  </div>`;
}

function buchenSeite() {
  const tagStart = S.tag;
  const tagEnde = new Date(tagStart); tagEnde.setDate(tagEnde.getDate() + 1);
  const amTag = S.buchungen.filter((b) => b.start < tagEnde && b.ende > tagStart).sort((a, b) => a.start - b.start);
  const bloecke = amTag.map((b) => {
    const von = Math.max(0, (b.start - tagStart) / 864e5);
    const bis = Math.min(1, (b.ende - tagStart) / 864e5);
    return `<div class="block" style="left:${von * 100}%;width:${(bis - von) * 100}%;background:${farbe(b.uid)}"></div>`;
  }).join("");
  const vorschlag = new Date(Math.max(Date.now(), tagStart.getTime() + 8 * 36e5));
  vorschlag.setMinutes(0, 0, 0); vorschlag.setHours(vorschlag.getHours() + 1);
  const vorschlagEnde = new Date(vorschlag.getTime() + 2 * 36e5);
  let letzterMonat = "";
  const alle = kommendeBuchungen().map((b) => {
    const m = monatVon(b.start);
    const kopf = m !== letzterMonat ? `<h3>${monatName(m)}</h3>` : "";
    letzterMonat = m;
    return kopf + buchungZeile(b);
  }).join("");
  return `
    ${kalender()}
    <div class="karte">
      <h2>${tagLangFmt.format(tagStart)}</h2>
      <div class="leiste">${bloecke}</div>
      <div class="skala"><span>0</span><span>6</span><span>12</span><span>18</span><span>24 Uhr</span></div>
      ${amTag.length ? amTag.map(buchungZeile).join("") : `<p class="leise">An diesem Tag ist das Auto frei.</p>`}
    </div>
    <form id="f-buchung" class="karte">
      <h2>Neue Buchung</h2>
      <label for="b-start">Beginn</label><input id="b-start" type="datetime-local" required value="${alsDatumZeit(vorschlag)}">
      <label for="b-ende">Ende</label><input id="b-ende" type="datetime-local" required value="${alsDatumZeit(vorschlagEnde)}">
      <label for="b-notiz">Notiz (optional)</label><input id="b-notiz" maxlength="80" placeholder="z. B. Ikea, Wochenende Allgäu">
      <button class="haupt" type="submit">Buchen</button>
    </form>
    <div class="karte"><h2>Alle kommenden Buchungen</h2>
      ${alle || `<p class="leise">Keine.</p>`}</div>`;
}

function fahrtSeite() {
  const km = letzterKm(S.fahrten, S.tankungen);
  const liste = [...S.fahrten].sort((a, b) => b.kmEnde - a.kmEnde).slice(0, 30);
  return `
    <form id="f-fahrt" class="karte">
      <h2>Fahrt eintragen</h2>
      <p class="leise">Kilometerstand vom Tacho ablesen. Der Start ist mit dem letzten bekannten Stand vorausgefüllt.</p>
      <div class="zwei">
        <div><label for="fa-start">km-Stand Beginn</label><input id="fa-start" inputmode="numeric" required value="${km || ""}" data-frisch="1"></div>
        <div><label for="fa-ende">km-Stand Ende</label><input id="fa-ende" inputmode="numeric" required></div>
      </div>
      <label for="fa-datum">Datum</label><input id="fa-datum" type="date" required value="${alsDatum(new Date())}">
      <label for="fa-notiz">Notiz (optional)</label><input id="fa-notiz" maxlength="80">
      <button class="haupt" type="submit">Speichern</button>
    </form>
    <div class="karte"><h2>Fahrtenbuch</h2>
      ${liste.length ? liste.map((f) => `<div class="zeile"><span><b>${esc(name(f.uid))}</b> · ${zahl.format(f.kmEnde - f.kmStart)} km<br>
        <span class="leise">${datumFmt.format(f.datum)} · ${zahl.format(f.kmStart)} → ${zahl.format(f.kmEnde)}${f.notiz ? " · " + esc(f.notiz) : ""}</span></span>
        ${f.uid === ich() ? `<button class="klein" data-loeschen="fahrten:${f.id}">Löschen</button>` : ""}</div>`).join("") : `<p class="leise">Noch keine Fahrten.</p>`}
    </div>`;
}

function tankFormular(t) {
  const p = t ? "te" : "t";
  const km = letzterKm(S.fahrten, S.tankungen);
  return `
    <form id="${t ? "f-tank-edit" : "f-tank"}" class="karte">
      <h2>${t ? "Tankung ändern" : "Tankung eintragen"}</h2>
      <div class="zwei">
        <div><label for="${p}-betrag">Betrag (€)</label><input id="${p}-betrag" inputmode="decimal" required placeholder="74,50" value="${t ? komma(t.betrag) : ""}"></div>
        <div><label for="${p}-liter">Liter</label><input id="${p}-liter" inputmode="decimal" placeholder="40,2" value="${t ? komma(t.liter) : ""}"></div>
      </div>
      <label for="${p}-km">km-Stand beim Tanken</label><input id="${p}-km" inputmode="numeric" required value="${t ? t.km : km || ""}"${t ? "" : ` data-frisch="1"`}>
      <label for="${p}-datum">Datum</label><input id="${p}-datum" type="date" required value="${alsDatum(t ? t.datum : new Date())}">
      <label class="check"><input id="${p}-voll" type="checkbox" ${!t || t.voll ? "checked" : ""}> Vollgetankt</label>
      ${t
        ? `<button class="haupt" type="submit">Änderung speichern</button>
           <button class="zweit" type="button" data-aktion="abbrechen">Abbrechen</button>`
        : `<p class="leise">Bitte immer volltanken. Nur dann lässt sich der Sprit genau nach Kilometern aufteilen.</p>
           <button class="haupt" type="submit">Speichern</button>`}
    </form>`;
}

function tankenSeite() {
  const liste = [...S.tankungen].sort((a, b) => b.km - a.km || b.datum - a.datum).slice(0, 30);
  const bearbeitet = S.bearbeite && S.tankungen.find((t) => t.id === S.bearbeite);
  return `
    ${tankFormular(bearbeitet)}
    <div class="karte"><h2>Tankungen</h2>
      ${liste.length ? liste.map((t) => {
        const gesperrt = tankungGesperrt(t, S.zahlungen);
        const knoepfe = gesperrt
          ? `<span class="leise">abgerechnet</span>`
          : t.uid === ich()
            ? `<button class="klein akzent" data-bearbeiten="${t.id}">Ändern</button><button class="klein" data-loeschen="tankungen:${t.id}">Löschen</button>`
            : "";
        return `<div class="zeile${t.id === S.bearbeite ? " markiert" : ""}"><span><b>${esc(name(t.uid))}</b> · ${geld(t.betrag)}${t.voll ? "" : " · nicht voll"}<br>
        <span class="leise">${datumFmt.format(t.datum)} · ${zahl.format(t.km)} km${t.liter ? ` · ${zahl.format(t.liter)} l · ${geld(t.betrag / t.liter)}/l` : ""}</span></span>
        <span class="rechts">${knoepfe}</span></div>`;
      }).join("") : `<p class="leise">Noch keine Tankungen.</p>`}
      <p class="leise">Eigene Tankungen lassen sich ändern, bis die nächste Ausgleichszahlung eingetragen ist.</p>
    </div>`;
}

function abrechnungSeite() {
  const { personen, erg, saldo } = berechnen();
  const ueberweisungen = ausgleich(saldo);
  const monate = monatsUebersicht(personen, S, erg);
  const probleme = erg.abschnitte.filter((a) => a.luecke > 0 || a.doppelt > 0);
  const zahlungen = [...S.zahlungen].sort((a, b) => b.datum - a.datum).slice(0, 15);
  return `
    <div class="karte">
      <h2>Stand</h2>
      ${personen.map((p) => `<div class="zeile"><span>${esc(name(p))}</span><span class="rechts">${saldoText(saldo[p] || 0)}</span></div>`).join("")}
      ${ueberweisungen.length ? `<h3>So gleicht ihr aus</h3>${ueberweisungen.map((u) => `
        <div class="zeile"><span>${esc(name(u.von))} → ${esc(name(u.an))}</span><span class="rechts"><b>${geld(u.betrag)}</b>
        <button class="klein" style="color:var(--akzent)" data-bezahlt="${u.von}|${u.an}|${u.betrag}">bezahlt</button></span></div>`).join("")}
        <p class="leise">„bezahlt“ tippen, sobald das Geld überwiesen ist.</p>` : `<p class="leise">Alles ausgeglichen.</p>`}
      ${erg.offen.betrag > 0 ? `<p class="leise">Noch nicht verrechnet: ${geld(erg.offen.betrag)} aus Teiltankungen, kommt mit der nächsten Volltankung dazu.</p>` : ""}
    </div>
    ${offenHinweis(erg)}
    ${probleme.length ? `<div class="karte"><h2>Lücken im Fahrtenbuch</h2>${probleme.map((a) => `<div class="hinweis">
      ${zahl.format(a.von)}–${zahl.format(a.bis)} km: ${a.luecke > 0 ? `${zahl.format(a.luecke)} km ohne Eintrag, auf alle gleich verteilt.` : ""}
      ${a.doppelt > 0 ? `${zahl.format(a.doppelt)} km doppelt eingetragen.` : ""}</div>`).join("")}</div>` : ""}
    ${monate.map((m) => monatKarte(m, personen)).join("")}
    <form id="f-ausgabe" class="karte">
      <h2>Gemeinsame Ausgabe</h2>
      <p class="leise">Versicherung, Werkstatt, Steuer, Wäsche … wird durch alle geteilt.</p>
      <div class="zwei">
        <div><label for="a-betrag">Betrag (€)</label><input id="a-betrag" inputmode="decimal" required></div>
        <div><label for="a-datum">Datum</label><input id="a-datum" type="date" required value="${alsDatum(new Date())}"></div>
      </div>
      <label for="a-zweck">Wofür</label><input id="a-zweck" required maxlength="60" placeholder="z. B. Kfz-Versicherung 2027">
      <button class="haupt" type="submit">Speichern</button>
    </form>
    <div class="karte"><h2>Ausgleichszahlungen</h2>
      ${zahlungen.length ? zahlungen.map((z) => `<div class="zeile"><span>${esc(name(z.von))} → ${esc(name(z.an))}<br><span class="leise">${datumFmt.format(z.datum)}</span></span>
        <span class="rechts">${geld(z.betrag)} ${z.uid === ich() ? `<button class="klein" data-loeschen="zahlungen:${z.id}">Löschen</button>` : ""}</span></div>`).join("") : `<p class="leise">Noch keine.</p>`}
    </div>`;
}

// Fahrten seit der letzten Volltankung: deren Sprit ist noch nicht verteilt.
function offenHinweis(erg) {
  if (erg.offen.abKm === null) {
    return S.fahrten.length
      ? `<div class="karte"><h2>Sprit nach Kilometern</h2><p class="leise">Noch keine Volltankung eingetragen. Der Sprit wird erst ab der ersten Volltankung nach Kilometern verteilt.</p></div>`
      : "";
  }
  const km = Object.entries(erg.offen.km).filter(([, v]) => v > 0);
  if (!km.length) return "";
  return `<div class="karte"><h2>Noch offen: Sprit nach Kilometern</h2>
    <p class="leise">Seit der letzten Volltankung (${zahl.format(erg.offen.abKm)} km) gefahren:</p>
    ${km.map(([u, v]) => `<div class="zeile"><span>${esc(name(u))}</span><span class="rechts">${zahl.format(v)} km</span></div>`).join("")}
    <p class="leise">Der Sprit für diese Kilometer wird bei der nächsten Volltankung nach Kilometern verteilt. Im Stand oben ist er noch nicht enthalten.</p>
  </div>`;
}

function kmVorStart(startKm) {
  const km = S.fahrten.reduce((s, f) => s + Math.max(0, Math.min(f.kmEnde, startKm) - f.kmStart), 0);
  return km > 0
    ? `<div class="hinweis">${zahl.format(km)} km wurden vor der ersten Volltankung eingetragen. Ihr Sprit steckt in der Startfüllung und ist deshalb gleich geteilt.</div>`
    : "";
}

function monatKarte(m, personen) {
  const zeilen = personen.map((p) => {
    const sprit = m.sprit[p] || 0, start = m.startanteil[p] || 0, fix = m.fix[p] || 0, km = m.km[p] || 0;
    if (!sprit && !start && !fix && !km) return "";
    const teile = [];
    if (sprit) teile.push(`Sprit nach km ${geld(sprit)}`);
    if (start) teile.push(`Startfüllung ${geld(start)}`);
    if (fix) teile.push(`Fix ${geld(fix)}`);
    return `<div class="zeile"><span>${esc(name(p))}<br><span class="leise">${zahl.format(km)} km gefahren</span></span>
      <span class="rechts">${geld(sprit + start + fix)}<br><span class="leise">${teile.join(" · ") || "noch nichts verrechnet"}</span></span></div>`;
  }).join("");
  return `<div class="karte"><h2>${monatName(m.monat)}</h2>
    ${zeilen || `<p class="leise">Keine Kosten.</p>`}
    ${m.start ? `<p class="leise">Startfüllung ${geld(m.start.betrag)} (bei ${zahl.format(m.start.km)} km): Damit war der Tank zum Start voll. Dieser Tankinhalt gehört allen und wird deshalb gleich geteilt. Ab dann bezahlt jede Volltankung die Kilometer seit der vorherigen, nach Kilometern verteilt.</p>${kmVorStart(m.start.km)}` : ""}
    ${m.abschnitte.map((a) => `<p class="leise">Tankabschnitt ${zahl.format(a.von)}–${zahl.format(a.bis)} km: ${geld(a.betrag)}, ${zahl.format(Math.round(a.ctProKm * 10) / 10)} ct/km</p>`).join("")}
    ${m.ausgaben.map((a) => `<div class="zeile"><span class="leise">${esc(a.zweck)} (${esc(name(a.uid))})</span><span class="rechts leise">${geld(a.betrag)}
      ${a.uid === ich() ? `<button class="klein" data-loeschen="ausgaben:${a.id}">Löschen</button>` : ""}</span></div>`).join("")}
  </div>`;
}

// ---------- Aktionen ----------
function verbinden() {
  app.querySelectorAll("[data-tab]").forEach((b) => b.addEventListener("click", () => { S.tab = b.dataset.tab; S.bearbeite = null; S.meldung = null; S.fehler = null; render(true); window.scrollTo(0, 0); }));
  app.querySelectorAll("[data-tag]").forEach((b) => b.addEventListener("click", () => {
    S.tag = new Date(Number(b.dataset.tag));
    S.monat = monatsErster(S.tag);
    vergessen("b-start", "b-ende"); // Vorschlag im Buchungsformular auf den neuen Tag setzen
    render(true);
  }));
  app.querySelectorAll("[data-monat]").forEach((b) => b.addEventListener("click", () => {
    S.monat = new Date(S.monat.getFullYear(), S.monat.getMonth() + Number(b.dataset.monat), 1);
    render(true);
  }));
  app.querySelectorAll("[data-bearbeiten]").forEach((b) => b.addEventListener("click", () => {
    S.bearbeite = b.dataset.bearbeiten;
    S.meldung = null; S.fehler = null;
    vergessen("te-betrag", "te-liter", "te-km", "te-datum", "te-voll");
    render(true);
    window.scrollTo(0, 0);
  }));
  app.querySelectorAll("[data-loeschen]").forEach((b) => b.addEventListener("click", async () => {
    if (!confirm("Wirklich löschen?")) return;
    const [c, id] = b.dataset.loeschen.split(":");
    try { await deleteDoc(doc(db, c, id)); zeigeMeldung("Gelöscht."); } catch (e) { zeigeFehler(e.message); }
  }));
  app.querySelectorAll("[data-bezahlt]").forEach((b) => b.addEventListener("click", async () => {
    const [von, an, betrag] = b.dataset.bezahlt.split("|");
    if (!confirm(`${name(von)} hat ${name(an)} ${geld(Number(betrag))} gezahlt?`)) return;
    await speichern("zahlungen", { von, an, betrag: Number(betrag), datum: Timestamp.now() }, "Zahlung eingetragen.");
  }));
  app.querySelectorAll("[data-aktion]").forEach((b) => b.addEventListener("click", () => aktion(b.dataset.aktion)));

  formular("f-login", async () => {
    try {
      await signInWithEmailAndPassword(auth, val("l-mail").trim(), val("l-pw"));
      S.fehler = null;
    } catch {
      zeigeFehler("Anmeldung fehlgeschlagen. E-Mail oder Passwort stimmt nicht.");
    }
  });
  formular("f-name", async () => {
    const n = val("n-name").trim();
    if (!n) return;
    try { await setDoc(doc(db, "personen", ich()), { uid: ich(), name: n, email: S.user.email }); }
    catch (e) { zeigeFehler(e.code === "permission-denied" ? keinZugriffText() : e.message); }
  });
  formular("f-buchung", async () => {
    const start = new Date(val("b-start")), ende = new Date(val("b-ende"));
    if (!(ende > start)) return zeigeFehler("Das Ende muss nach dem Beginn liegen.");
    if (ende < new Date()) return zeigeFehler("Diese Zeit liegt in der Vergangenheit.");
    const konflikt = ueberschneidung(S.buchungen, start, ende);
    if (konflikt.length) {
      const k = konflikt[0];
      return zeigeFehler(`Überschneidet sich mit ${name(k.uid)}: ${tagFmt.format(k.start)} ${zeitFmt.format(k.start)} – ${tagFmt.format(k.ende)} ${zeitFmt.format(k.ende)}.`);
    }
    await speichern("buchungen", { start: Timestamp.fromDate(start), ende: Timestamp.fromDate(ende), notiz: val("b-notiz").trim() }, "Gebucht.");
  });
  formular("f-fahrt", async () => {
    const a = nummer(val("fa-start")), e = nummer(val("fa-ende"));
    if (!Number.isFinite(a) || !Number.isFinite(e)) return zeigeFehler("Bitte beide Kilometerstände als Zahl eintragen.");
    if (e <= a) return zeigeFehler("Der End-Stand muss größer sein als der Start-Stand.");
    if (e - a > 3000 && !confirm(`${zahl.format(e - a)} km in einer Fahrt – stimmt das?`)) return;
    const letzter = letzterKm(S.fahrten, S.tankungen);
    const ueberlapp = S.fahrten.find((f) => a < f.kmEnde && e > f.kmStart);
    if (ueberlapp && !confirm(`Überschneidet sich mit der Fahrt von ${name(ueberlapp.uid)} (${zahl.format(ueberlapp.kmStart)}–${zahl.format(ueberlapp.kmEnde)} km). Trotzdem speichern?`)) return;
    if (letzter && a > letzter && !confirm(`Zwischen dem letzten Stand (${zahl.format(letzter)} km) und deinem Start fehlen ${zahl.format(a - letzter)} km. Trotzdem speichern?`)) return;
    await speichern("fahrten", { kmStart: a, kmEnde: e, datum: Timestamp.fromDate(ausDatum(val("fa-datum"))), notiz: val("fa-notiz").trim() }, `Fahrt gespeichert: ${zahl.format(e - a)} km.`);
  });
  formular("f-tank", async () => {
    const d = tankDaten("t");
    if (d) await speichern("tankungen", d, "Tankung gespeichert.");
  });
  formular("f-tank-edit", async () => {
    const d = tankDaten("te");
    if (!d) return;
    const t = S.tankungen.find((x) => x.id === S.bearbeite);
    if (!t) { S.bearbeite = null; return zeigeFehler("Diese Tankung gibt es nicht mehr."); }
    if (tankungGesperrt(t, S.zahlungen)) { S.bearbeite = null; return zeigeFehler("Diese Tankung ist schon abgerechnet und lässt sich nicht mehr ändern."); }
    try {
      await updateDoc(doc(db, "tankungen", t.id), { ...d, geaendert: serverTimestamp() });
      S.bearbeite = null;
      zeigeMeldung("Tankung geändert.");
    } catch (e) {
      zeigeFehler(e.code === "permission-denied" ? "Ändern nicht erlaubt. In den Firebase-Regeln fehlt noch der Abschnitt zum Ändern." : e.message);
    }
  });
  formular("f-ausgabe", async () => {
    const betrag = nummer(val("a-betrag"));
    if (!(betrag > 0)) return zeigeFehler("Bitte den Betrag eintragen.");
    await speichern("ausgaben", { betrag, zweck: val("a-zweck").trim(), datum: Timestamp.fromDate(ausDatum(val("a-datum"))) }, "Ausgabe gespeichert.");
  });
}

function tankDaten(p) {
  const betrag = nummer(val(`${p}-betrag`)), km = nummer(val(`${p}-km`));
  const literRoh = val(`${p}-liter`).trim();
  const liter = literRoh ? nummer(literRoh) : null;
  if (!(betrag > 0)) { zeigeFehler("Bitte den Betrag eintragen."); return null; }
  if (!(km > 0)) { zeigeFehler("Bitte den Kilometerstand eintragen."); return null; }
  if (literRoh && !(liter > 0)) { zeigeFehler("Die Liter bitte als Zahl eintragen oder leer lassen."); return null; }
  return { betrag, liter, km, voll: document.getElementById(`${p}-voll`).checked, datum: Timestamp.fromDate(ausDatum(val(`${p}-datum`))) };
}

function val(id) { return document.getElementById(id)?.value ?? ""; }
function formular(id, fn) {
  const f = document.getElementById(id);
  if (!f) return;
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const knopf = f.querySelector('button[type="submit"]');
    if (knopf) knopf.disabled = true;
    try { await fn(); } finally { if (knopf) knopf.disabled = false; }
  });
}

async function speichern(sammlung, daten, meldung) {
  try {
    await addDoc(collection(db, sammlung), { ...daten, uid: ich(), erstellt: serverTimestamp() });
    app.querySelectorAll("form").forEach((f) => f.reset());
    zeigeMeldung(meldung);
  } catch (e) {
    zeigeFehler(e.code === "permission-denied" ? "Speichern nicht erlaubt (Firebase-Regeln)." : e.message);
  }
}

// Feld-Inhalte nicht in die nächste Darstellung übernehmen (frisch vorausfüllen).
function vergessen(...ids) { ids.forEach((id) => document.getElementById(id)?.removeAttribute("id")); }

async function aktion(a) {
  if (a === "abmelden") { await signOut(auth); return; }
  if (a === "abbrechen") { S.bearbeite = null; S.fehler = null; render(true); return; }
  if (a === "heute") { S.tag = heute0(); S.monat = monatsErster(S.tag); vergessen("b-start", "b-ende"); render(true); return; }
  if (a === "pw-aendern") {
    try { await sendPasswordResetEmail(auth, S.user.email); zeigeMeldung("Link zum Ändern des Passworts ist per E-Mail unterwegs."); }
    catch (e) { zeigeFehler(e.message); }
    return;
  }
  if (a === "pw-vergessen") {
    const mail = val("l-mail").trim();
    if (!mail) return zeigeFehler("Bitte zuerst deine E-Mail-Adresse eintragen.");
    try { await sendPasswordResetEmail(auth, mail); S.fehler = null; zeigeMeldung("Falls die Adresse bekannt ist, kommt gleich ein Link per E-Mail."); }
    catch { zeigeMeldung("Falls die Adresse bekannt ist, kommt gleich ein Link per E-Mail."); }
  }
}

render(true);
