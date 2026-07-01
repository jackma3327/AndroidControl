package com.androidcontrol.agent;

import android.content.Context;
import android.content.SharedPreferences;
import android.provider.Settings;

import java.util.UUID;

final class AgentIdentity {
    private static final String PREFS = "androidcontrol-agent";
    private static final String KEY_AGENT_ID = "agentId";
    static final String KEY_RELAY_URL = "relayUrl";
    static final String KEY_PAIRING_CODE = "pairingCode";
    static final String KEY_ENROLLMENT_SECRET = "enrollmentSecret";
    static final String KEY_AGENT_TOKEN = "agentToken";

    private AgentIdentity() {}

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String agentId(Context context) {
        SharedPreferences prefs = prefs(context);
        String existing = prefs.getString(KEY_AGENT_ID, null);
        if (existing != null && !existing.isEmpty()) return existing;

        String androidId = Settings.Secure.getString(context.getContentResolver(), Settings.Secure.ANDROID_ID);
        String generated = androidId != null && !androidId.isEmpty()
            ? "android-" + androidId
            : "android-" + UUID.randomUUID();
        prefs.edit().putString(KEY_AGENT_ID, generated).apply();
        return generated;
    }
}
