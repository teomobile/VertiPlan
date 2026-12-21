package it.teomobile.vertiplan;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        // plugin scritto per VertiPlan (non arriva da npm): va registrato prima di super.onCreate
        registerPlugin(BarometerPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
