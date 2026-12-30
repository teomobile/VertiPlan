/** Lettura del barometro: [istante in ms, pressione in hPa]. */
export type PressureSample = [number, number];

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

/** Finestra del filtro sulle letture del barometro (ms). */
const SMOOTH_WINDOW_MS = 180_000;

/**
 * Letture ripulite: mediana e poi media mobile su 3 minuti (finestra centrata).
 * Camminando il barometro del telefono fa sbalzi di 10-50 m da una lettura all'altra; da fermo no.
 * Senza filtro ogni sbalzo diventa dislivello: il 2026-12-26 +5093 m salvati contro i 204 del Garmin (+216 col filtro).
 * La mediana toglie gli sbalzi, la media il gradino che resta. Le letture sono ordinate per tempo.
 */
export function smoothPressure(samples: PressureSample[], windowMs = SMOOTH_WINDOW_MS): PressureSample[] {
  return rolling(rolling(samples, windowMs, median), windowMs, mean);
}

function rolling(samples: PressureSample[], windowMs: number, f: (values: number[]) => number): PressureSample[] {
  const half = windowMs / 2;
  let a = 0;
  let b = 0;
  return samples.map(([t]) => {
    while (b < samples.length && samples[b][0] - t <= half) b++;
    while (t - samples[a][0] > half) a++;
    return [t, f(samples.slice(a, b).map((s) => s[1]))];
  });
}

function mean(values: number[]): number {
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}

export function median(values: number[]): number {
  if (!values.length) return NaN;
  const s = [...values].sort((x, y) => x - y);
  return s[s.length >> 1];
}
