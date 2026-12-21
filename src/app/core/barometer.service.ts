import { Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';

/** Lettura del barometro: [istante in ms, pressione in hPa]. */
export type PressureSample = [number, number];

interface BarometerPlugin {
  available(): Promise<{ available: boolean }>;
  start(): Promise<void>;
  stop(): Promise<void>;
  samples(options: { since: number }): Promise<{ samples: PressureSample[] }>;
}

/** Plugin nativo scritto per VertiPlan (android/.../BarometerPlugin.java). */
const Barometer = registerPlugin<BarometerPlugin>('Barometer');

/**
 * Letture più lontane di così da un punto GPS non servono a dargli una quota (ms). Il plugin consegna
 * le letture a gruppi (fino a 30 s di ritardo): a schermo spento sul Pixel il buco massimo è stato 26 s.
 */
const MAX_GAP_MS = 60_000;

/**
 * Quota relativa (m) da una pressione rispetto a quella di riferimento: formula barometrica standard.
 * Conta solo la differenza tra due punti; la quota assoluta si ricava tarandola sul modello del terreno.
 */
export function pressureAltitude(hPa: number, refHPa: number): number {
  return 44330 * (1 - Math.pow(hPa / refHPa, 0.1903));
}

/**
 * Quota barometrica relativa all'istante t, interpolando le letture (ordinate per tempo).
 * NaN se non ci sono letture abbastanza vicine (es. barometro fermo a schermo spento).
 */
export function baroAltitudeAt(samples: PressureSample[], t: number): number {
  if (!samples.length) return NaN;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid][0] < t) lo = mid + 1;
    else hi = mid;
  }
  const b = samples[lo];
  const a = samples[Math.max(0, lo - 1)];
  const ref = samples[0][1];
  if (Math.abs(b[0] - t) > MAX_GAP_MS && Math.abs(a[0] - t) > MAX_GAP_MS) return NaN;
  if (b[0] === a[0] || t >= b[0] || t <= a[0]) {
    const near = Math.abs(a[0] - t) < Math.abs(b[0] - t) ? a : b;
    return pressureAltitude(near[1], ref);
  }
  const f = (t - a[0]) / (b[0] - a[0]);
  return pressureAltitude(a[1] + (b[1] - a[1]) * f, ref);
}

/** Barometro del telefono: solo nell'app (il browser non lo espone). */
@Injectable({ providedIn: 'root' })
export class BarometerService {
  private present?: Promise<boolean>;

  available(): Promise<boolean> {
    this.present ??= Capacitor.isNativePlatform()
      ? Barometer.available()
          .then((r) => r.available)
          .catch(() => false)
      : Promise.resolve(false);
    return this.present;
  }

  async start(): Promise<boolean> {
    if (!(await this.available())) return false;
    return Barometer.start()
      .then(() => true)
      .catch(() => false);
  }

  async stop(): Promise<void> {
    if (await this.available()) await Barometer.stop().catch(() => undefined);
  }

  /** Letture successive a `since`. */
  async samples(since: number): Promise<PressureSample[]> {
    if (!(await this.available())) return [];
    return Barometer.samples({ since })
      .then((r) => r.samples)
      .catch(() => []);
  }
}
