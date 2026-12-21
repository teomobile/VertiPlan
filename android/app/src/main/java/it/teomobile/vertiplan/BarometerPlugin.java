package it.teomobile.vertiplan;

import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.SystemClock;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayDeque;

/**
 * Barometro del telefono (come l'altimetro del Garmin): la pressione dà variazioni di quota
 * molto più precise del GPS e del modello del terreno.
 * Le letture restano in memoria (una ogni ~2 s, al massimo 12 ore) e la registrazione le chiede
 * con samples(): così non si perdono quando la WebView è congelata a schermo spento.
 */
@CapacitorPlugin(name = "Barometer")
public class BarometerPlugin extends Plugin implements SensorEventListener {

    private static final long MIN_STEP_MS = 2000;
    private static final int MAX_SAMPLES = 12 * 3600 * 1000 / (int) MIN_STEP_MS;

    private SensorManager sensors;
    private Sensor pressure;
    /** [istante in ms (epoca), pressione in hPa] */
    private final ArrayDeque<double[]> samples = new ArrayDeque<>();
    private boolean running = false;

    @Override
    public void load() {
        sensors = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        pressure = sensors != null ? sensors.getDefaultSensor(Sensor.TYPE_PRESSURE) : null;
    }

    @PluginMethod
    public void available(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("available", pressure != null);
        call.resolve(ret);
    }

    @PluginMethod
    public void start(PluginCall call) {
        if (pressure == null) {
            call.reject("Barometro non presente");
            return;
        }
        if (!running) {
            // una lettura al secondo, consegnabili a gruppi fino a 30 s di ritardo (risparmio batteria)
            sensors.registerListener(this, pressure, 1_000_000, 30_000_000);
            running = true;
        }
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (running) sensors.unregisterListener(this);
        running = false;
        call.resolve();
    }

    /** Letture successive a `since` (ms): { samples: [[t, hPa], ...] }. */
    @PluginMethod
    public void samples(PluginCall call) {
        // getDouble restituisce il valore predefinito se il numero arriva come intero (Long): lo leggo come Number
        Object raw = call.getData().opt("since");
        double since = raw instanceof Number ? ((Number) raw).doubleValue() : 0.0;
        JSArray list = new JSArray();
        synchronized (samples) {
            for (double[] s : samples) {
                if (s[0] > since) {
                    JSArray pair = new JSArray();
                    // put(Object) non lancia JSONException, put(double) sì
                    pair.put(Double.valueOf(s[0]));
                    pair.put(Double.valueOf(s[1]));
                    list.put(pair);
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("samples", list);
        call.resolve(ret);
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        // l'istante dell'evento è in nanosecondi dall'avvio: lo porto all'ora di sistema
        double t = System.currentTimeMillis() - (SystemClock.elapsedRealtimeNanos() - event.timestamp) / 1e6;
        synchronized (samples) {
            double[] last = samples.peekLast();
            if (last != null && t - last[0] < MIN_STEP_MS) return;
            samples.addLast(new double[] { Math.round(t), event.values[0] });
            while (samples.size() > MAX_SAMPLES) samples.removeFirst();
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    @Override
    protected void handleOnDestroy() {
        if (running && sensors != null) sensors.unregisterListener(this);
        running = false;
    }
}
