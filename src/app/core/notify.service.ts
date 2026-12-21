import { Injectable } from '@angular/core';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

/** Avvisi fuori dall'app: notifica di Android nell'app, del browser (se permessa) nella webapp, più vibrazione. */
@Injectable({ providedIn: 'root' })
export class NotifyService {
  private nextId = 1000;

  async notify(body: string): Promise<void> {
    navigator.vibrate?.([200, 100, 200]);
    try {
      if (Capacitor.isNativePlatform()) {
        await LocalNotifications.schedule({ notifications: [{ id: this.nextId++, title: 'VertiPlan', body }] });
      } else if ('Notification' in window && Notification.permission === 'granted') {
        new Notification('VertiPlan', { body });
      }
    } catch {
      /* senza permesso resta l'avviso dentro l'app */
    }
  }
}
