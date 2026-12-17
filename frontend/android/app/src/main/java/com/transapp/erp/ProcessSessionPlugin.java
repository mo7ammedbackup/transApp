package com.transapp.erp;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Holds authentication state only in the Android app process.
 * Static memory survives WebView reload/recreation but is cleared when
 * Android terminates the application process.
 */
@CapacitorPlugin(name = "ProcessSession")
public class ProcessSessionPlugin extends Plugin {
    private static volatile String processAuthState;

    @PluginMethod
    public void get(PluginCall call) {
        JSObject result = new JSObject();
        result.put("value", processAuthState);
        call.resolve(result);
    }

    @PluginMethod
    public void set(PluginCall call) {
        String value = call.getString("value");
        if (value == null || value.isEmpty()) {
            call.reject("Authentication state is required");
            return;
        }
        processAuthState = value;
        call.resolve();
    }

    @PluginMethod
    public void clear(PluginCall call) {
        processAuthState = null;
        call.resolve();
    }
}
