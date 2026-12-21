package com.samdu77.busy;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BusyNativePlugin.class);
        super.onCreate(savedInstanceState);
    }
}
