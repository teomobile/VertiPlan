import { computed, effect, inject, Injectable, signal } from '@angular/core';
import { BarometerService } from './barometer.service';
import { ElevationService } from './elevation.service';
import { buildTrack, computeStats, haversineKm } from './geo';
import { GeoFix, LocationService } from './location.service';
import { NotifyService } from './notify.service';
import { baroAltitudeAt, median, PressureSample, smoothPressure } from './pressure';
import { RouteStore } from './route-store';

export type RecorderState = 'idle' | 'recording' | 'paused';
/** Perché è in pausa: l'utente, oppure troppo veloce (probabilmente in auto). */
export type PauseReason = 'manual' | 'speed';

/** Punto registrato: [lon, lat, quota GPS, istante in ms]. */
type RecPoint = [number, number, number, number];

const STORAGE_KEY = 'vertiplan.recording.v1';
/** Fix meno precisi di così vengono scartati (m). */
const MAX_ACCURACY_M = 35;
/** Distanza minima tra due punti registrati (m): filtra il "tremolio" del GPS da fermi. */
const MIN_STEP_M = 5;
const PERSIST_EVERY_MS = 3000;
/** Ogni quanto si chiedono al barometro le letture nuove (ms). */
const BARO_POLL_MS = 10_000;

/** Oltre questa velocità media su SPEED_WINDOW_MS si va in pausa: a piedi non ci si arriva (km/h). */
export const SPEED_LIMIT_KMH = 35;
const SPEED_WINDOW_MS = 60_000;
/** In pausa, allontanarsi di più di così (o 2 volte la precisione) per 2 posizioni di fila fa ripartire (m). */
const RESUME_DISTANCE_M = 50;

interface Saved {
  state: RecorderState;
  points: RecPoint[];
  startedAt: number;
  /** Millisecondi di registrazione effettiva (le pause non contano). */
  activeMs: number;
  /** Inizio dell'ultimo tratto attivo, se in registrazione. */
  resumedAt: number | null;
  pauseReason?: PauseReason | null;
  /** Letture del barometro (solo app). */
  pressure?: PressureSample[];
}

/** Registrazione della traccia percorsa. Lo stato sopravvive a una chiusura dell'app. */
@Injectable({ providedIn: 'root' })
export class RecorderService {
  private location = inject(LocationService);
  private store = inject(RouteStore);
  private barometer = inject(BarometerService);
  private elevation = inject(ElevationService);
  private notifier = inject(NotifyService);

  readonly state = signal<RecorderState>('idle');
  readonly points = signal<RecPoint[]>([]);
  readonly pauseReason = signal<PauseReason | null>(null);
  /** Avviso da mostrare nella scheda della registrazione (ripresa automatica, pausa per velocità). */
  readonly notice = signal<string | null>(null);
  /** Letture del barometro: se ci sono, salita e discesa vengono da lì (come il Garmin). */
  readonly pressure = signal<PressureSample[]>([]);
  private startedAt = 0;
  private activeMs = 0;
  private resumedAt: number | null = null;
  /** Orologio per aggiornare il tempo trascorso a schermo. */
  readonly now = signal(Date.now());
  private ticker?: ReturnType<typeof setInterval>;
  private lastBaroPoll = 0;

  /** Posizioni buone recenti, per la velocità media. */
  private recent: GeoFix[] = [];
  /** In pausa: punto da cui misurare lo spostamento e quante posizioni di fila sono lontane. */
  private pauseAnchor: GeoFix | null = null;
  private movedCount = 0;

  /** Quote per la scheda in diretta: barometro se c'è, altrimenti quota GPS (rumorosa). */
  private readonly smoothed = computed(() => smoothPressure(this.pressure()));
  readonly track = computed(() => {
    const pressure = this.smoothed();
    const pts = this.points();
    if (pressure.length) return buildTrack(pts.map(([lon, lat, , t]) => [lon, lat, baroAltitudeAt(pressure, t)]));
    return buildTrack(pts.map(([lon, lat, ele]) => [lon, lat, ele]));
  });
  readonly stats = computed(() => computeStats(this.track(), this.pressure().length ? 5 : 8));
  readonly elapsedMs = computed(() => {
    this.now();
    return this.activeMs + (this.resumedAt ? Date.now() - this.resumedAt : 0);
  });

  constructor() {
    this.restore();

    // durante la registrazione le tappe del percorso non si toccano
    effect(() => this.store.editLocked.set(this.state() !== 'idle'));

    // ogni posizione, non solo l'ultima: alla riaccensione dello schermo arrivano tutte insieme,
    // e i controlli (velocità, ripresa) usano l'istante della posizione, non l'ora attuale
    this.location.onFix((fix) => {
      if (this.state() === 'recording') {
        if (this.tooFast(fix)) return;
        this.add(fix);
      } else if (this.state() === 'paused' && this.pauseReason() === 'manual') {
        this.checkMoving(fix);
      }
    });
  }

  async start(): Promise<void> {
    this.points.set([]);
    this.pressure.set([]);
    this.notice.set(null);
    this.pauseReason.set(null);
    this.recent = [];
    this.startedAt = Date.now();
    this.activeMs = 0;
    this.resumedAt = Date.now();
    this.state.set('recording');
    this.startTicker();
    this.persist();
    this.lastBaroPoll = Date.now();
    await this.barometer.start();
    await this.location.acquire('registrazione');
  }

  /** Pausa; `at` = istante (ms) da cui non si registra più (per la pausa automatica è nel passato). */
  pause(reason: PauseReason = 'manual', at = Date.now()): void {
    if (this.state() !== 'recording') return;
    this.activeMs += Math.max(0, at - (this.resumedAt ?? at));
    this.resumedAt = null;
    this.pauseReason.set(reason);
    if (reason === 'manual') this.notice.set(null);
    const last = this.points().at(-1);
    this.pauseAnchor = last ? { lon: last[0], lat: last[1], accuracy: 0, altitude: null, time: last[3] } : null;
    this.movedCount = 0;
    this.state.set('paused');
    this.persist();
  }

  async resume(at = Date.now()): Promise<void> {
    if (this.state() !== 'paused') return;
    this.resumedAt = Math.min(at, Date.now());
    this.pauseReason.set(null);
    this.recent = [];
    this.state.set('recording');
    this.persist();
    await this.barometer.start();
    await this.location.acquire('registrazione');
  }

  /** Termina la registrazione, la salva in "I miei percorsi" e la apre sulla mappa. */
  async stop(): Promise<void> {
    if (this.state() === 'recording') this.pause();
    await this.pollBarometer();
    const pts = this.points();
    const pressure = this.pressure();
    const activeMin = this.activeMs / 60_000;
    this.state.set('idle');
    this.pauseReason.set(null);
    this.notice.set(null);
    this.clearStorage();
    await this.barometer.stop();
    await this.location.release('registrazione');
    if (pts.length < 2) return;

    const name = `Registrazione ${new Date(this.startedAt).toLocaleString('it-IT', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })}`;
    await this.store.loadTrack(name, await this.finalCoords(pts, pressure), 'recorded');
    this.store.recordedMin.set(activeMin);
    await this.store.saveCurrent();
    this.points.set([]);
    this.pressure.set([]);
  }

  /** Scarta la registrazione in corso senza salvarla. */
  async discard(): Promise<void> {
    this.state.set('idle');
    this.points.set([]);
    this.pressure.set([]);
    this.pauseReason.set(null);
    this.notice.set(null);
    this.clearStorage();
    await this.barometer.stop();
    await this.location.release('registrazione');
  }

  /**
   * Quote da salvare. Col barometro: le sue variazioni ripulite dagli sbalzi (`smoothPressure`), tarate sulla quota del
   * modello del terreno (mediana della differenza su tutta la traccia). Senza: nessuna quota, così
   * `loadTrack` usa il modello del terreno lisciato. La quota GPS non si usa: troppo rumorosa.
   */
  private async finalCoords(pts: RecPoint[], raw: PressureSample[]): Promise<number[][]> {
    const pressure = smoothPressure(raw);
    const plain = pts.map(([lon, lat]) => [lon, lat]);
    if (!pressure.length) return plain;
    const baro = pts.map((p) => baroAltitudeAt(pressure, p[3]));
    if (baro.filter(Number.isFinite).length < pts.length / 2) return plain;

    const dem = await this.elevation.fill(plain).catch(() => null);
    const diffs = dem
      ? baro.map((b, i) => (dem[i][2] ?? NaN) - b)
      : // offline: taratura sulla quota GPS (meno precisa, ma la forma del profilo resta quella del barometro)
        baro.map((b, i) => pts[i][2] - b);
    const offset = median(diffs.filter(Number.isFinite));
    if (!Number.isFinite(offset)) return plain;
    return pts.map(([lon, lat], i) => {
      const ele = Number.isFinite(baro[i]) ? baro[i] + offset : (dem?.[i][2] ?? NaN);
      return [lon, lat, Math.round(ele * 10) / 10];
    });
  }

  /**
   * Velocità media sull'ultimo minuto oltre SPEED_LIMIT_KMH: probabilmente in auto.
   * Pausa all'inizio del tratto veloce, i punti di quel tratto si tolgono, avviso.
   */
  private tooFast(fix: GeoFix): boolean {
    if (fix.accuracy > MAX_ACCURACY_M) return false;
    const recent = this.recent;
    recent.push(fix);
    while (recent.length > 2 && fix.time - recent[1].time >= SPEED_WINDOW_MS) recent.shift();
    const span = fix.time - recent[0].time;
    if (span < SPEED_WINDOW_MS * 0.9) return false;
    let m = 0;
    for (let i = 1; i < recent.length; i++) m += haversineKm(recent[i - 1], recent[i]) * 1000;
    const kmh = (m / span) * 3600;
    if (kmh <= SPEED_LIMIT_KMH) return false;

    // il tratto veloce comincia dal primo passo oltre il limite: la camminata prima resta
    let k = 1;
    while (k < recent.length - 1) {
      const dt = recent[k].time - recent[k - 1].time;
      if (dt > 0 && ((haversineKm(recent[k - 1], recent[k]) * 1000) / dt) * 3600 > SPEED_LIMIT_KMH) break;
      k++;
    }
    const from = recent[k - 1].time;
    this.points.update((pts) => pts.filter((p) => p[3] <= from));
    this.recent = [];
    this.pause('speed', from);
    const msg = `Sembri in auto (${Math.round(kmh)} km/h): registrazione in pausa. Salvala o riprendi.`;
    this.notice.set(msg);
    void this.notifier.notify(msg);
    return true;
  }

  /** In pausa: se ti allontani dal punto della pausa, la registrazione riparte da sola. */
  private checkMoving(fix: GeoFix): void {
    if (fix.accuracy > MAX_ACCURACY_M) return;
    if (!this.pauseAnchor) {
      this.pauseAnchor = fix;
      return;
    }
    const m = haversineKm(this.pauseAnchor, fix) * 1000;
    if (m <= Math.max(RESUME_DISTANCE_M, 2 * fix.accuracy)) {
      this.movedCount = 0;
      return;
    }
    if (++this.movedCount < 2) return;
    void this.resume(fix.time);
    this.add(fix);
    const msg = 'Ti stai muovendo: registrazione ripresa.';
    this.notice.set(msg);
    void this.notifier.notify(msg);
  }

  /** Fine registrazione: niente più orologio né salvataggi di sicurezza (anche quelli già programmati). */
  private clearStorage(): void {
    clearInterval(this.ticker);
    clearTimeout(this.persistTimer);
    this.persistTimer = undefined;
    localStorage.removeItem(STORAGE_KEY);
  }

  private add(fix: GeoFix): void {
    if (fix.accuracy > MAX_ACCURACY_M) return;
    const pts = this.points();
    const last = pts[pts.length - 1];
    if (last && haversineKm({ lon: last[0], lat: last[1] }, fix) * 1000 < MIN_STEP_M) return;
    // posizioni arrivate in ritardo (dopo la riaccensione) vanno comunque in ordine di tempo
    if (last && fix.time < last[3]) return;
    this.points.set([...pts, [fix.lon, fix.lat, fix.altitude ?? NaN, fix.time]]);
    this.persistSoon();
  }

  /** Aggiunge le letture nuove del barometro (restano nel plugin anche a WebView congelata). */
  private async pollBarometer(): Promise<void> {
    // una richiesta alla volta: con la WebView congelata le risposte arrivano in ritardo e si accavallerebbero
    this.baroPoll ??= (async () => {
      this.lastBaroPoll = Date.now();
      const fresh = await this.barometer.samples(this.pressure().at(-1)?.[0] ?? this.startedAt);
      // solo letture più recenti dell'ultima già presente (niente doppioni)
      const last = this.pressure().at(-1)?.[0] ?? -Infinity;
      const add = fresh.filter((s) => s[0] > last);
      if (add.length) this.pressure.update((known) => [...known, ...add]);
    })().finally(() => (this.baroPoll = undefined));
    return this.baroPoll;
  }
  private baroPoll?: Promise<void>;

  private persistTimer?: ReturnType<typeof setTimeout>;

  /** Salvataggio di sicurezza al massimo ogni pochi secondi: a raffiche di centinaia di punti, uno per punto è troppo. */
  private persistSoon(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      this.persist();
    }, PERSIST_EVERY_MS);
  }

  private startTicker(): void {
    clearInterval(this.ticker);
    this.ticker = setInterval(() => {
      this.now.set(Date.now());
      if (this.state() === 'recording' && Date.now() - this.lastBaroPoll >= BARO_POLL_MS) {
        void this.pollBarometer().then(() => this.persistSoon());
      }
    }, 1000);
  }

  private persist(): void {
    // a registrazione finita (una lettura del barometro ancora in corso) non si riscrive nulla
    if (this.state() === 'idle') return;
    const saved: Saved = {
      state: this.state(),
      points: this.points(),
      startedAt: this.startedAt,
      activeMs: this.activeMs,
      resumedAt: this.resumedAt,
      pauseReason: this.pauseReason(),
      pressure: this.pressure(),
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    } catch {
      /* storage pieno o non disponibile: la registrazione continua in memoria */
    }
  }

  /** Dopo una chiusura dell'app la registrazione riprende in pausa: l'utente decide se continuare. */
  private restore(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const s: Saved = JSON.parse(raw);
      if (s.state === 'idle') return;
      this.points.set(s.points);
      this.pressure.set(s.pressure ?? []);
      this.startedAt = s.startedAt;
      this.activeMs = s.activeMs + (s.resumedAt ? Math.max(0, s.points.at(-1)?.[3] ?? s.resumedAt) - s.resumedAt : 0);
      this.resumedAt = null;
      // dopo una chiusura il GPS è spento: niente ripresa automatica, decide l'utente
      this.pauseReason.set(s.pauseReason === 'speed' ? 'speed' : 'manual');
      this.state.set('paused');
      this.startTicker();
    } catch {
      localStorage.removeItem(STORAGE_KEY);
    }
  }
}
