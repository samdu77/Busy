package com.samdu77.busy;

import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.media.AudioManager;
import android.os.Build;
import android.view.HapticFeedbackConstants;
import android.view.WindowManager;

import androidx.activity.OnBackPressedCallback;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Fonctions absentes de la WebView : garder l'écran allumé pendant le guidage, coller la clé,
 * vibrations fines, mode silencieux et bouton Retour.
 */
@CapacitorPlugin(name = "BusyNative")
public class BusyNativePlugin extends Plugin {

    private OnBackPressedCallback back;
    private BroadcastReceiver ringer;

    @Override
    public void load() {
        // Retour referme d'abord ce qui est ouvert dans l'appli. Quand il ne reste rien, Android reprend la main.
        back = new OnBackPressedCallback(false) {
            @Override
            public void handleOnBackPressed() {
                notifyListeners("back", new JSObject());
            }
        };
        getActivity().getOnBackPressedDispatcher().addCallback(getActivity(), back);

        ringer = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                notifyListeners("ringer", ringerState());
            }
        };
        ContextCompat.registerReceiver(getContext(), ringer, new IntentFilter(AudioManager.RINGER_MODE_CHANGED_ACTION), ContextCompat.RECEIVER_NOT_EXPORTED);
    }

    @Override
    protected void handleOnDestroy() {
        if (ringer != null) getContext().unregisterReceiver(ringer);
        ringer = null;
        super.handleOnDestroy();
    }

    /** L'appli a-t-elle quelque chose à refermer avant de laisser Android quitter ? */
    @PluginMethod
    public void holdBack(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            back.setEnabled(on);
            call.resolve();
        });
    }

    private JSObject ringerState() {
        AudioManager audio = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        JSObject out = new JSObject();
        out.put("silent", audio != null && audio.getRingerMode() != AudioManager.RINGER_MODE_NORMAL);
        return out;
    }

    /** Téléphone en silencieux ou en vibreur ? */
    @PluginMethod
    public void ringer(PluginCall call) {
        call.resolve(ringerState());
    }

    /** Vibration courte de l'interface. Elle suit le réglage « retour tactile » du téléphone. */
    @PluginMethod
    public void feel(PluginCall call) {
        final int effect = effect(call.getString("kind", "tick"));
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().performHapticFeedback(effect);
            call.resolve();
        });
    }

    private static int effect(String kind) {
        final int sdk = Build.VERSION.SDK_INT;
        switch (kind) {
            case "click":
                return HapticFeedbackConstants.VIRTUAL_KEY;
            case "on":
                return sdk >= 34 ? HapticFeedbackConstants.TOGGLE_ON : HapticFeedbackConstants.VIRTUAL_KEY;
            case "off":
                return sdk >= 34 ? HapticFeedbackConstants.TOGGLE_OFF : HapticFeedbackConstants.CLOCK_TICK;
            case "confirm":
                return sdk >= 30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY;
            case "reject":
                return sdk >= 30 ? HapticFeedbackConstants.REJECT : HapticFeedbackConstants.LONG_PRESS;
            default:
                return HapticFeedbackConstants.CLOCK_TICK;
        }
    }

    @PluginMethod
    public void keepOn(PluginCall call) {
        final boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
        getActivity().runOnUiThread(() -> {
            if (on) getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            else getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            call.resolve();
        });
    }

    @PluginMethod
    public void paste(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            String text = "";
            ClipboardManager cb = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            ClipData clip = cb == null ? null : cb.getPrimaryClip();
            if (clip != null && clip.getItemCount() > 0) {
                CharSequence value = clip.getItemAt(0).coerceToText(getContext());
                if (value != null) text = value.toString();
            }
            JSObject out = new JSObject();
            out.put("text", text);
            call.resolve(out);
        });
    }
}
