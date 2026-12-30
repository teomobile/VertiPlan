# VertiPlan — Handoff

Documento per riprendere il lavoro da zero (nuovo account, nuovo assistente, nuovo PC).
**Va aggiornato alla fine di ogni blocco di lavoro**: sezioni "Stato", "Prossimi passi" e "Registro".

Ultimo aggiornamento: **2026-12-30** — corretto il dislivello dal barometro: letture filtrate su 3 minuti (vedi Registro).

---

## 1. In breve

**VertiPlan** è una webapp di mappe outdoor ispirata a mapy.cz, centrata su Trentino e Alpi orientali:
mappa con sentieri, pianificazione di percorsi a piedi, altimetria sincronizzata con la mappa, GPX,
libreria personale, percorsi consigliati, strumenti per lo sci alpinismo (pendenze, bollettino valanghe).

- Obiettivo finale: webapp + **app Android** (stesso codice Angular impacchettato con **Capacitor**) con uso **offline**.
- Utenti previsti: pochi (uso personale/gruppo). Per questo usiamo servizi pubblici gratuiti senza backend.
- Nome scelto dall'utente il 2026-10-29: **VertiPlan** (prima si chiamava "Crinalia"). Registro dei marchi **non verificato**.
- Gli identificativi di salvataggio nel browser restano quelli storici (`crinalia.route.v1`, IndexedDB `crinalia`):
  **non rinominarli**, si perderebbero i percorsi salvati. La cartella del progetto resta `MapyRep`.

## 2. Come riprendere (checklist per un nuovo account)

1. Apri la cartella `C:\Users\Matteo\Desktop\GestioneCorsi\MapyRep` (repo git, branch `master`, remote `origin` =
   https://github.com/teomobile/VertiPlan.git). Su un altro PC: `git clone https://github.com/teomobile/VertiPlan.git`.
2. Leggi questo file e il [README.md](README.md) (uso e struttura).
3. `npm install` (solo se manca `node_modules`), poi `npm start` → http://localhost:4200.
4. Controlla `git log --oneline` e `git status`: il registro in fondo a questo file deve corrispondere all'ultimo commit.
5. Se usi Claude Code: il file [CLAUDE.md](CLAUDE.md) fa leggere questo handoff in automatico e ricorda di aggiornarlo.

Requisiti: Node 22, npm 10, Angular CLI 20 (anche via `npx ng`). Sviluppato su Windows 11.

> Dopo ogni commit fare `git push`, così GitHub resta allineato. Il KML scaricato della SAT (`data/sat-raw/`) non è
> nel repo: si riscarica con i comandi del §6 (il GeoJSON generato invece è versionato).

## 3. Avvio, build, comandi utili

```bash
npm start                                   # dev server su http://localhost:4200 (se occupata da un altro progetto: npx ng serve --port 4300)
npx ng build                                # build di produzione in dist/vertiplan
node scripts/build-sat.mjs data/sat-raw/sentieri_tratte.kml   # rigenera il layer SAT (vedi §6)
```

### App Android (Capacitor 8.6)

- Progetto nativo in `android/` (app id `it.teomobile.vertiplan`, minSdk 24, target 36). Config: `capacitor.config.ts`
  (`webDir: dist/vertiplan/browser`).
- **Serve JDK 21**: il JBR di Android Studio è Java 25 e Gradle 8.14.3 (template Capacitor 8) non lo supporta
  ("Unsupported class file major version 69"). JDK 21 Temurin installato in `C:\Users\Matteo\.jdks\jdk-21.0.12.1+1`
  (Android Studio: Settings → Build Tools → Gradle → Gradle JDK → quella cartella).
- `android/local.properties` (non versionato) contiene `sdk.dir=C\:/Users/Matteo/AppData/Local/Android/Sdk`.

```bash
npm run android:sync                      # ng build + copia della webapp nel progetto Android
cd android && JAVA_HOME="C:/Users/Matteo/.jdks/jdk-21.0.12.1+1" ./gradlew assembleDebug
adb install -r android/app/build/outputs/apk/debug/app-debug.apk      # telefono via USB (debug USB attivo)
adb shell am start -n it.teomobile.vertiplan/.MainActivity
npm run android:open                      # apre il progetto in Android Studio
```

- `adb` sta in `%LOCALAPPDATA%\Android\Sdk\platform-tools\`. Se `adb devices` si blocca: chiudere il processo `adb` e riprovare.
- Log dell'app: `adb logcat --pid=$(adb shell pidof it.teomobile.vertiplan)` (cercare `Capacitor/Console`).
- Telefono di prova: **Pixel 8a**. Per gli screenshot il telefono deve essere sbloccato con l'app in primo piano.
- **Debug della WebView dal PC**: con l'APK di debug `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`
  e poi Chrome DevTools Protocol su `http://localhost:9222/json` (o `chrome://inspect` in Chrome). `window.vertiplanMap`
  esiste solo con la build di sviluppo: `npx ng build --configuration development` prima di `cap sync`.
- **Emulatore**: non parte per spazio — su C: ~3 GB liberi, l'AVD vuole 12 GB. Eventualmente spostarlo su D: con memoria ridotta.

### Note

- **Cache di build corrotta**: se `ng build` e `ng serve` girano insieme si rovina `.angular/cache/.../.tsbuildinfo`
  (errore "Debug Failure. Expected ... .tsbuildinfo"). Soluzione: cancellare quel file, oppure buildare con
  `NG_PERSISTENT_BUILD_CACHE=0 npx ng build`, oppure fermare `ng serve` prima della build.
- In modalità sviluppo la mappa è esposta come `window.vertiplanMap` (debug dalla console).
- Il percorso pianificato corrente sta in `localStorage` (`crinalia.route.v1`); la libreria in IndexedDB (db `crinalia`):
  nomi storici, da non cambiare.

## 4. Stack e architettura

- **Angular 20**, standalone components, **signals**, **zoneless** (`provideZonelessChangeDetection`, niente zone.js).
- **MapLibre GL JS 5** per la mappa (raster OSM/OpenTopoMap + layer GeoJSON + raster-dem).
- **uPlot** per l'altimetria, **@tmcw/togeojson** per leggere i GPX, **@turf/nearest-point-on-line** per agganciare il mouse alla traccia.
- Nessun backend. Tutti i dati arrivano da servizi pubblici o da file statici in `public/`.

Struttura (`src/app/`):

| File | Ruolo |
|---|---|
| `core/route-store.ts` | Stato centrale (signals): tappe, traccia, hover/selezione, salvataggio, import GPX, ricalcolo percorso |
| `core/geo.ts` | Calcoli: distanze, interpolazione, statistiche DIN 33466, pendenze, classi di colore |
| `core/routing.service.ts` | BRouter (cache per tratto tra due tappe) |
| `core/elevation.service.ts` | Quote e pendenza del terreno dalle Terrain Tiles (cache LRU delle tile) |
| `core/geocoding.service.ts` | Ricerca luoghi e nome automatico delle tappe (Photon) |
| `core/gpx.ts` | Parsing ed export GPX |
| `core/library.service.ts` | "I miei percorsi" in IndexedDB |
| `core/recommended-routes.service.ts` | Percorsi segnati OSM (API Waymarked Trails) |
| `core/avalanche.service.ts` | Bollettino Euregio CAAML v6 + microzone EAWS (stato condiviso, point-in-polygon) |
| `core/route-analysis.service.ts` | Inclinazione del terreno e pericolo valanghe lungo il percorso |
| `core/location.service.ts` | Posizione GPS condivisa (contatore di utilizzatori): browser `watchPosition` nella webapp, plugin `@capacitor-community/background-geolocation` nell'app. `fix` = ultima posizione (per la UI); `onFix()` = **ogni** posizione (per la registrazione, vedi §7) |
| `core/recorder.service.ts` | Registrazione traccia: filtro precisione (≤35 m) e passo (≥5 m), letture del barometro, ripresa automatica dalla pausa, pausa per velocità; stato salvato in `localStorage` (`vertiplan.recording.v1`) e ripreso in pausa dopo una chiusura |
| `core/pressure.ts` | Calcoli sul barometro (funzioni pure): filtro degli sbalzi `smoothPressure`, formula barometrica, quota a un istante |
| `core/barometer.service.ts` | Barometro del telefono (solo app); plugin nativo nostro `android/app/src/main/java/it/teomobile/vertiplan/BarometerPlugin.java`, registrato in `MainActivity` |
| `core/notify.service.ts` | Avvisi: notifica di Android (`@capacitor/local-notifications`) nell'app, del browser se permessa, più vibrazione |
| `core/navigation.service.ts` | Navigazione lungo la traccia caricata: rimanente, avanzamento, fuori percorso (>50 m per 2 letture) |
| `core/car.service.ts` | "Torna alla macchina": parcheggio salvato in `localStorage` (`vertiplan.car.v1`), ritorno sui sentieri / ripercorrendo la traccia / in linea retta, poi navigazione |
| `core/ui-mode.service.ts` | Modalità semplificata (`localStorage` `vertiplan.simple.v1`) |
| `core/share.service.ts` | Condivisione: `@capacitor/share` nell'app, `navigator.share` o appunti nel browser; testo posizione con coordinate decimali e gradi/primi/secondi |
| `gps-bar/` | Barra GPS sulla mappa: Registra / Pausa / Salva / Scarta, Naviga / Fine, Segui |
| `map-view/` | Mappa: livelli, tappe, trascinamento linea, popup SAT, riquadro valanghe |
| `map-view/sat-layer.ts`, `terrain-layers.ts`, `avalanche-layer.ts` | Definizioni dei layer; `terrain-layers` registra il protocollo `slope://` |
| `elevation-profile/` | Altimetria uPlot: colori per pendenza, striscia pendii ≥30°, sincronizzazione con la mappa |
| `sidebar/` | Pannello con 3 schede: Pianifica, Consigliati, I miei percorsi |
| `place-search/`, `routes-panel/`, `library-panel/` | Componenti delle schede |
| `scripts/build-sat.mjs` | Converte il KML SAT nel GeoJSON `public/data/sat-sentieri.geojson` |

## 5. Funzionalità attuali (stato al 2026-10-30)

- **GPS** (webapp e app): barra in basso sulla mappa.
  - **Registra**: tempo, km, salita e discesa in tempo reale (dal barometro nell'app, dalla quota GPS nella webapp); linea blu sulla mappa; Pausa/Riprendi; **Salva** → in "I miei percorsi"
    come "Registrazione <data>" (origine "Registrata col GPS") con il **tempo reale** (pause escluse, "⏱" nella libreria e
    nel pannello). Quote salvate: nell'app quelle del **barometro** tarate sul modello del terreno; senza barometro il
    modello del terreno **lisciato su 150 m**. 🗑 per scartare.
    **Ripresa automatica**: in pausa (manuale, GPS acceso) se ti allontani più di 50 m per 2 posizioni riparte e avvisa.
    **Pausa per velocità**: oltre **35 km/h** di media sull'ultimo minuto (probabilmente in auto) va in pausa, toglie il
    tratto veloce e avvisa; da questa pausa non riparte da sola (in discesa con gli sci può scattare: si riprende a mano).
    I controlli usano l'istante di ogni posizione: funzionano anche sulle posizioni arrivate in blocco dopo lo schermo
    spento, ma l'avviso arriva quando la WebView si risveglia.
    Se l'app/pagina si chiude, la registrazione ricompare **in pausa**.
    Durante la registrazione le **tappe sono bloccate** (niente aggiunte/modifiche: mappa, ricerca, trascinamenti, riordino).
  - **📏 Misura verso un punto** (con GPS attivo, registrazione o navigazione): si accende col pulsante "📏 Misura";
    allora un tocco sulla mappa mostra segnaposto, linea tratteggiata e riquadro con **distanza in linea d'aria** e **dislivello** (quote dal modello
    del terreno); se posizione e punto sono sul percorso caricato (entro 80 m), anche km/↗/↘/tempo **lungo il percorso**
    (avanti o indietro). Si aggiorna camminando; un altro tocco cambia punto, ✕ o di nuovo "📏 Misura" la spengono
    (prima ogni tocco spostava il punto e non si poteva chiudere davvero). Con il GPS attivo e la misura spenta un tocco
    non fa nulla (niente tappe: cambierebbero il percorso seguito). Lo scarto della registrazione usa 🗑.
  - **🥾 Modalità semplificata** (webapp e app): pulsante "🥾 Semplice" sulla mappa, "✕ Completa" per uscire, ricordata
    alla riapertura. Solo mappa a tutto schermo + barra GPS con **pulsanti grandi su 2 colonne** (Registra/Pausa, Salva,
    Torna all'auto, Naviga, Posizione, Misura) e numeri grandi; niente pannello, altimetria, livelli. Il cestino non c'è (si scarta
    dalla modalità completa: coi guanti è facile sbagliare).
  - **📍 Posizione** (webapp e app): coordinate fresche in grande (decimali e gradi/primi/secondi), precisione, quota,
    ora; **Condividi** (menu di Android: WhatsApp, SMS…; nel browser condivisione di sistema o appunti), **Copia**, Aggiorna.
  - **🚗 Torna alla macchina** (webapp e app): segna il parcheggio "Qui (GPS)" o "Sulla mappa" (all'avvio di una
    registrazione l'app chiede "Segno qui l'auto?" se non ce n'è una delle ultime 12 h); segnaposto 🚗 sulla mappa;
    il menu mostra distanza in linea d'aria e direzione (N/NE/…) e offre il ritorno **sui sentieri** (BRouter, serve rete;
    se fallisce ripiega sulla linea retta e lo dice), **ripercorrendo la traccia** registrata (offline) o **in linea retta**.
    Il percorso viene caricato come "Ritorno all'auto" e parte la navigazione; la registrazione continua.
  - **Naviga** (con un percorso caricato): km, salita, discesa e tempo **rimanenti**, barra di avanzamento, "sei qui" blu
    sull'altimetria, **avviso "Fuori percorso"** con vibrazione oltre 50 m; la mappa segue la posizione finché non la sposti
    ("⌖ Segui" per tornare).
  - **Solo app**: registrazione/navigazione continuano **a schermo spento** (servizio Android in primo piano con notifica).
    Nella webapp il GPS si ferma a schermo spento: l'interfaccia lo dice.

- **App Android** (Capacitor): stessa webapp impacchettata, file locali serviti da `https://localhost`, mappe e servizi online.
  Verificata su **Pixel 8a**: mappa, SAT, percorso, cassetto, altimetria, livelli in griglia, **"la mia posizione"**
  (confermata dall'utente) e **pressione prolungata sulla linea** (provata con gesto touch reale via DevTools).
- Telefono: livelli in griglia a due colonne; sulla mappa disattivati selezione del testo e menu contestuale di sistema
  (bloccavano la pressione prolungata nella WebView). La colonna di `main` è `minmax(0, 1fr)`: prima la griglia si
  allargava al contenuto (626 px su uno schermo da 411) e dopo aver usato il pannello livelli tutto sembrava "enorme"
  (segnalato dall'utente il 2026-11-16, verificato sul Pixel). Bloccato anche lo zoom della pagina intera
  (`user-scalable=no`, `touch-action: manipulation` sui controlli): la mappa ha il suo zoom.

- **Telefono** (schermi ≤ 800 px): mappa a tutto schermo, pannello come **cassetto dal basso** (chiuso con riepilogo / metà / quasi pieno, tocco o scorrimento sulla maniglia), livelli dietro il pulsante "☰ Livelli", crediti compatti dietro la "i".
- **Tocco** (dispositivi senza mouse, `hover: none`): tocco su un sentiero SAT → scheda con "+ Tappa qui"; con il layer valanghe acceso il tocco aggiorna il riquadro della microzona; sulla linea del percorso **tieni premuto ~0,4 s e trascina** per inserire una tappa (uno scorrimento normale sposta la mappa).

- Mappa OSM / OpenTopoMap, rilievo ombreggiato, vista 3D.
- Layer **Sentieri SAT** (1082 sentieri ufficiali, colori per difficoltà T/E/EE/EEA, numero, scheda al passaggio del mouse) e overlay **Sentieri OSM** (Waymarked Trails, spento di default).
- **Pianificazione**: tappe con clic, testo (luoghi o `lat, lon`) o **trascinando la linea**; riordino, sostituzione, nome automatico; profili BRouter (montagna, facile, trekking, linea retta).
- **Altimetria** colorata per pendenza, sincronizzata con la mappa nei due sensi, selezione di un tratto con statistiche; pendenza massima; tempo DIN 33466.
- **GPX**: import (anche drag&drop, quote mancanti completate), export.
- **I miei percorsi**: salvataggio automatico dei GPX importati, "Salva" per pianificati/consigliati, riapertura, rinomina, eliminazione, export.
- **Percorsi consigliati**: lista per zona inquadrata (internazionali→locali), scheda, "Usa come percorso".
- **Pendenze ≥ 30°**: carta dell'inclinazione per lo sci alpinismo, calcolata nel browser (Horn) — verificata con metodo indipendente (scarto ~2°).
- **Valanghe**: bollettino Euregio con microzone colorate, dettaglio per quota/fascia oraria/problemi, archivio per data, avviso fuori stagione.
- **Terreno e valanghe lungo il percorso**: pendio max attraversato, metri su ≥30/35/40/45°, alone in mappa, microzone attraversate con grado alle quote del percorso.

## 6. Servizi esterni, dati e licenze

| Cosa | Fonte | Licenza / note |
|---|---|---|
| Mappa base | tile.openstreetmap.org, tile.opentopomap.org | ODbL / CC-BY-SA. Rispettare le policy: **niente download massivi** (vietato per l'offline) |
| Sentieri OSM | tile.waymarkedtrails.org (hiking) | OSM ODbL |
| Sentieri SAT | Download manuale da https://www.sat.tn.it/sentieri/mappa-sentieri/ (`sentierisat.kml.zip`) | **ODbL 1.0** — attribuzione "© SAT" in mappa. Aggiornati a inizio mese |
| Calcolo percorsi | https://brouter.de (server pubblico) | Gratuito, va bene per pochi utenti |
| Ricerca luoghi | https://photon.komoot.io (`lang=default`, `it` non supportato) | Dati OSM |
| Quote e pendenze | Terrain Tiles AWS (terrarium) | EU-DEM/SRTM ~30 m, senza limiti di richieste |
| Percorsi consigliati | https://hiking.waymarkedtrails.org/api/v1 (bbox in EPSG:3857) | OSM ODbL |
| Bollettino valanghe | https://avalanche.report/bulletins/latest/EUREGIO_it_CAAMLv6.json e archivio `bulletins/AAAA-MM-GG/AAAA-MM-GG_EUREGIO_it_CAAMLv6.json` | **CC BY 4.0** |
| Microzone valanghe | https://regions.avalanches.org/micro-regions/{IT-32-TN,IT-32-BZ,AT-07}_micro-regions.geojson.json | CC0 |
| Font etichette | tiles.openfreemap.org/fonts | — |
| *(non usati)* WMS Provincia di Trento | `https://siat.provincia.tn.it/geoserver/stem/wms` (livelli `dtm_315_wg` / `dtm_135_wg` ombreggiatura LiDAR, `ctp2025_bn_00` carta tecnica 2025, `dtm_10m`…); ortofoto 2015 su `.../geoserver/stem/ecw-rgb-2015/wms` (layer `ecw-rgb-2015`) | **CC BY 4.0**. EPSG:3857 ok, ~0,3 s a tile, ma **nessun CORS** → servono proxy (vedi §7) |

Per aggiornare i sentieri SAT (il KML scaricato sta in `data/sat-raw/`, escluso da git):

```bash
curl -o data/sat-raw/sentierisat.kml.zip https://sentieri.sat.tn.it/download/sentierisat.kml.zip
unzip -o data/sat-raw/sentierisat.kml.zip -d data/sat-raw
node scripts/build-sat.mjs data/sat-raw/sentieri_tratte.kml
```

## 7. Decisioni prese (e perché)

- **Un solo codice Angular + Capacitor** invece di webapp e app separate: riuso ~95%.
- **OpenAndroMaps scartate**: formato Mapsforge non leggibile dal browser e licenza che **vieta l'integrazione in app** senza permesso scritto (il tema Elevate richiede un permesso a parte). Per l'offline: generare **PMTiles** propri da OSM (es. Planetiler).
- **Open-Meteo per le quote abbandonato**: conta ogni punto come una chiamata (~600/min) → errore 429 con tracce lunghe. Sostituito dalle Terrain Tiles.
- **Waymarked Trails spento di default** quando c'è il layer SAT: disegnano gli stessi sentieri e la mappa diventava illeggibile.
- **Microzone valanghe**: i file EAWS contengono zone "madri" e sottozone sovrapposte; teniamo solo quelle senza figlie (il bollettino usa le sottozone).
- **Limite del bosco** del bollettino stimato a **2000 m** nei calcoli lungo il percorso (dichiarato nell'interfaccia).
- **Pendenze dell'altimetria su tratti ≥ 100 m**: più corti seguirebbero il rumore del DEM.
- **Quote del modello del terreno lisciate su 150 m** (tutti i percorsi senza quote proprie: pianificati, registrati senza
  barometro, GPX senza quote). Confronto del 2026-12-16 col Garmin (barometrico) su 7,2 km di costa ripida: dislivello
  dal modello grezzo +765 m, lisciato 100 m +505, **150 m +449**, Garmin +432. I GPX con quote proprie non si toccano.
  I percorsi salvati prima restano coi numeri vecchi finché non si ricalcolano.
- **Barometro per il dislivello nell'app** (come il Garmin): plugin nativo scritto da noi (nessuna dipendenza nuova);
  letture ogni ~2,5 s consegnate a gruppi (≤30 s), conservate nel plugin anche a WebView congelata. La quota assoluta
  viene dalla mediana della differenza col modello del terreno (offline: con la quota GPS). La quota GPS non si salva più:
  troppo rumorosa (dislivello quasi doppio).
- **Letture del barometro sempre filtrate** (`smoothPressure`: mediana e poi media mobile su 3 minuti), in diretta e al
  salvataggio. Camminando il Pixel fa sbalzi di 10-50 m tra punti vicini (da fermo no: per questo la prova del 21/12 non
  li aveva mostrati; causa fisica non accertata, forse la scocca premuta o il vento). Senza filtro, contro il Garmin:
  26/12 **+5093** m salvati (Garmin +204/−328 → col filtro +216/−341), 28/12 **+1227** (Garmin +86/−0 → +95/−0).
  Costo: cambi di salita/discesa più brevi di qualche minuto vengono un po' smussati.
- Percorsi con biforcazioni (Waymarked): "Usa come percorso" prende il ramo di andata.
- **Registrazione GPS: mai leggere le posizioni da un signal/effect.** A schermo spento Android congela la WebView;
  alla riaccensione le posizioni raccolte dal servizio nativo arrivano tutte insieme e un signal ne conserva una sola
  (era la "riga dritta" dopo lo schermo spento, segnalata dall'utente il 2026-11-16). Il registratore usa `LocationService.onFix()`.
- **Webapp e app Android allineate, nel limite del possibile** (decisione dell'utente, 2026-10-30): una funzionalità va
  in entrambe; solo nell'app quando il browser proprio non lo permette (es. registrazione GPS in background, mappe offline
  sul telefono). Se nella webapp è fattibile con un po' di lavoro in più, si aspetta di farla in entrambe.
  Esempio: i **WMS della Provincia di Trento** (vedi §6) non mandano CORS; nella webapp funzionerebbero con un proxy,
  quindi si aggiungono insieme al backend (§9) invece che subito solo nell'app.

## 8. Problemi noti e limiti

- GPS nella webapp verificato con **posizioni simulate** (finto `navigator.geolocation` che percorre la traccia, con una
  deviazione per l'avviso). Sul Pixel: servizio in primo piano attivo (`dumpsys activity services`), posizioni ricevute
  anche a schermo spento. Sul campo la traccia a schermo spento veniva sostituita da una riga dritta: causa trovata e
  corretta (vedi §7), verificata nel browser con 60 posizioni consegnate in blocco (tutte registrate) → **da riprovare camminando**.
- Modalità semplificata e Posizione: verificate nel browser (desktop e dimensione telefono); condivisione nativa e copia
  negli appunti nell'app **da provare sul telefono** (nel pannello di prova gli appunti sono bloccati: l'app lo segnala).
- "Torna alla macchina": verificato nel browser con GPS simulato (domanda all'avvio, salvataggio, distanza/direzione,
  ripercorri la traccia, sui sentieri, ripiego in linea retta senza rete, scelta sulla mappa); **non ancora sul telefono**.
  Le "indicazioni" sono quelle della navigazione (niente svolte "a destra fra 200 m"): idea futura, svolte con i numeri SAT.
- Misura verso un punto: verificata sul Pixel col GPS vero (408 m in linea d'aria, +3 m, nessuna tappa aggiunta);
  il caso "lungo il percorso" non è ancora stato provato sul campo.
- Permesso di posizione: se l'utente sceglie **"Solo questa volta"** Android lo revoca in background e la registrazione a
  schermo spento si può interrompere → scegliere **"Mentre usi l'app"** (basta, grazie al servizio in primo piano).
- Il permesso notifiche (Android 13+) ora viene chiesto all'avvio del GPS con `@capacitor/local-notifications`:
  senza, la notifica del servizio resta nascosta (la registrazione funziona lo stesso).
- Da fermi la registrazione aggiunge pochi punti: filtro voluto (passo ≥ 5 m, precisione ≤ 35 m).
- Nella webapp la salita in diretta usa la quota GPS (rumorosa, isteresi 8 m); quella salvata il modello del terreno
  lisciato: i due numeri possono differire. Nell'app entrambi vengono dal barometro.
- La distanza del Garmin (8,15 km) include il tremolio da fermi (un'ora di soste): con lo stesso filtro del telefono
  (passo ≥ 5 m) fa 7,52 km contro 7,22 del telefono.
- Barometro: verificato sul Pixel durante una registrazione con schermo spento (75 s: letture tutte uniche, in ordine,
  buco massimo 2 s). Nel plugin `call.getDouble("since")` ignorava i numeri interi (restituiva tutto il buffer → letture
  doppie): si legge come `Number`. Filtro degli sbalzi provato sulle quote salvate del 26 e 28/12 (letture grezze e
  istanti non vengono conservati: tempi ricostruiti a passo costante) e nel browser; **da riprovare camminando**. Ripresa automatica e pausa per velocità verificate nel browser con
  GPS simulato. La pressione atmosferica che cambia col tempo sposta la quota (1 hPa ≈ 8 m in qualche ora), come sul Garmin.

- Le registrazioni del 26 e 28/12 nella libreria del telefono sono state corrette il 2026-12-30 con lo stesso filtro
  (+335/−323 e +99/−0 m sull'intera traccia; copia della libreria di prima in Download). Quella del 15/12 è senza
  quote (+0/−0, probabilmente salvata senza rete): una traccia salvata senza quote non viene completata alla riapertura.
- La pressione prolungata vale solo sulla **linea del percorso** (inserisce una tappa intermedia), non sui sentieri:
  non è evidente per l'utente → valutare un suggerimento in interfaccia.
- Tocco su un sentiero SAT e cassetto: provati in emulazione browser; sul telefono vero solo visualizzazione.
- Disco C: quasi pieno (~3 GB): rischio per build Android e cache Gradle.
- L'altimetria (uPlot) al tocco non è ottimizzata: il cursore segue il dito solo in parte.
- Correzione dello z-index della scheda SAT sopra il pannello livelli: **non verificata a schermo**.
- DEM a ~30 m: canali stretti e ripidi possono risultare sottostimati. Possibile migliorare col LiDAR della Provincia di Trento.
- Il bollettino è stagionale: fuori stagione (maggio→dicembre) l'ultimo disponibile è scaduto, l'app lo segnala.
- La libreria è **solo nel browser** (IndexedDB): non sincronizzata tra dispositivi.
- Nessun test automatico (priorità: `geo.ts` e `gpx.ts`).
- Dipendenza da servizi pubblici gratuiti (BRouter, Photon, Waymarked, tile OSM): ok per pochi utenti, non per un prodotto.
- Ricerca luoghi: alcuni toponimi locali non esistono in OSM (es. "Viote" restituisce Caldes, non il Bondone).

## 9. Prossimi passi (in ordine di priorità suggerito)

1. **Ora limite di rientro** (tramonto + tempo per tornare all'auto), freccia/bussola verso l'auto.
   **Provare sul campo** GPS, Torna all'auto, modalità semplificata e condivisione (registrazione a schermo spento, navigazione), permesso notifiche su Android 13+.
   Poi **offline** (tappa 4: PMTiles per zona). Icona e splash dell'app da personalizzare.
2. **Backend leggero**: account, sincronizzazione della libreria, condivisione di un percorso via link; **proxy per i WMS
   della Provincia** (ombreggiatura LiDAR, carta tecnica 2025, ortofoto), così funzionano sia nella webapp sia nell'app.
3. Altimetria al tocco; prova su telefono vero.
4. **POI** (rifugi, bivacchi, fontane, parcheggi) e **meteo** lungo il percorso (Open-Meteo forecast).
5. Layer **MTB** (stessa API Waymarked), **piste** (OpenSnowMap), **sentieri chiusi** (fonte da trovare).
6. **Test** su `geo.ts` e GPX; **pagina crediti/licenze**.
7. Server BRouter proprio e cache delle tile se gli utenti crescono.

## 10. Convenzioni di lavoro

- Interfaccia, commenti nel codice e messaggi di commit **in italiano**.
- Commit solo quando l'utente lo chiede; messaggi descrittivi con elenco puntato; branch `master`.
- Prima di scaricare file da fonti esterne si chiede conferma (nome, fonte, dimensione).
- Ogni funzionalità viene provata nel browser prima del commit; i calcoli critici (pendenze, quote) verificati con un metodo indipendente.
- Stile codice: signals, `inject()`, control flow `@if/@for`, componenti con file separati `.ts/.html/.scss`, nomi Angular 20 (`map-view.ts` → classe `MapView`).

## 11. Registro

| Data | Commit | Cosa |
|---|---|---|
| 2026-10-24 | `5889cb8` | Progetto Angular creato |
| 2026-10-25 | `4750a34` | MVP: mappa, SAT, pianificazione BRouter, altimetria sincronizzata, GPX, tappe come testo |
| 2026-10-25 | `c797a46` | Percorsi consigliati (Waymarked) e quote dalle Terrain Tiles |
| 2026-10-25 | `556a7d2` | Libreria "I miei percorsi" (IndexedDB) |
| 2026-10-25 | `1ce3870` | Pendenza sull'altimetria, rilievo, 3D, carta pendenze ≥30° |
| 2026-10-26 | `d2efead` | Bollettino valanghe Euregio |
| 2026-10-26 | `93f7b9c` | Terreno e valanghe lungo il percorso; tappe trascinando la linea |
| 2026-10-29 | `fdee9ff` | Handoff e CLAUDE.md |
| 2026-10-29 | `97d8c2f` | Adattamento a telefono: cassetto dal basso, livelli richiudibili, tocco su SAT/valanghe, trascinamento linea con pressione prolungata |
| 2026-10-29 | `024f8b3` | App rinominata da Crinalia a **VertiPlan**; repo pubblicato su github.com/teomobile/VertiPlan |
| 2026-10-29 | `7b88148` | App Android con Capacitor 8.6 (JDK 21), provata su Pixel 8a; altimetria leggibile e livelli in griglia su telefono; pressione prolungata funzionante nella WebView |
| 2026-10-30 | `003ceb0` | Handoff: webapp e app allineate nel limite del possibile; WMS della Provincia |
| 2026-12-30 | (questo commit) | Barometro: filtro degli sbalzi su 3 minuti (dislivello di migliaia di metri nelle uscite del 26 e 28/12) |
| 2026-12-21 | `f7674da` | Confronto col Garmin: barometro nativo per il dislivello, quote del terreno lisciate su 150 m, tempo reale delle registrazioni, ripresa automatica dalla pausa, pausa sopra i 35 km/h con notifica |
| 2026-11-23 | `96a26f4` | Telefono: pagina più larga dello schermo dopo il pannello livelli (colonna della griglia), zoom della pagina bloccato; pulsante "📏 Misura" attiva/disattiva; ↘ discesa nella registrazione |
| 2026-11-16 | `4a6dacb` | Modalità semplificata (pulsanti grandi) e "📍 Posizione" con condivisione |
| 2026-11-16 | `498f247` | "Torna alla macchina": parcheggio, ritorno sui sentieri / sulla traccia / in linea retta con navigazione |
| 2026-11-16 | `a7fb373` | GPS: corretta la riga dritta dopo lo schermo spento (posizioni consegnate una per una), tappe bloccate durante la registrazione, misura di distanza e dislivello verso un punto toccato |
| 2026-10-30 | `5577465` | GPS: registrazione traccia e navigazione con avviso fuori percorso (webapp e app, in background solo app); corretto `pointAtDistance` sui tratti di traccia |
