import { Injectable } from '@angular/core';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { PressureSample } from './pressure';

interface BarometerPlugin {
  available(): Promise<{ available: boolean }>;
  start(): Promise<void>;
  stop(): Promise<void>;
  samples(options: { since: number }): Promise<{ samples: PressureSample[] }>;
}

/** Plugin nativo scritto per VertiPlan (android/.../BarometerPlugin.java). */
const Barometer = registerPlugin<BarometerPlugin>('Barometer');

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
