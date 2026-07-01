package com.androidcontrol.agent;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import android.app.Activity;

public class MainActivity extends Activity {
    private EditText relayUrl;
    private EditText pairingCode;
    private EditText enrollmentSecret;
    private TextView status;

    @Override
    protected void onCreate(Bundle bundle) {
        super.onCreate(bundle);
        if (Build.VERSION.SDK_INT >= 33) {
            requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 10);
        }

        SharedPreferences prefs = AgentIdentity.prefs(this);
        relayUrl = field("Relay URL", prefs.getString(AgentIdentity.KEY_RELAY_URL, ""));
        pairingCode = field("Pairing code", prefs.getString(AgentIdentity.KEY_PAIRING_CODE, ""));
        enrollmentSecret = field("Enrollment secret", prefs.getString(AgentIdentity.KEY_ENROLLMENT_SECRET, ""));
        status = new TextView(this);
        status.setText("Agent ID: " + AgentIdentity.agentId(this));

        Button start = button("Start agent");
        start.setOnClickListener(v -> {
            saveConfig();
            Intent intent = new Intent(this, RemoteAgentService.class);
            intent.setAction(RemoteAgentService.ACTION_START);
            if (Build.VERSION.SDK_INT >= 26) startForegroundService(intent);
            else startService(intent);
            status.setText("Agent started. Keep the notification visible.");
        });

        Button stop = button("Stop agent");
        stop.setOnClickListener(v -> {
            Intent intent = new Intent(this, RemoteAgentService.class);
            intent.setAction(RemoteAgentService.ACTION_STOP);
            startService(intent);
            status.setText("Agent stopped.");
        });

        Button accessibility = button("Open accessibility settings");
        accessibility.setOnClickListener(v -> startActivity(new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)));

        Button battery = button("Ignore battery optimizations");
        battery.setOnClickListener(v -> {
            if (Build.VERSION.SDK_INT >= 23) {
                Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                intent.setData(Uri.parse("package:" + getPackageName()));
                startActivity(intent);
            }
        });

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(16);
        root.setPadding(pad, pad, pad, pad);
        root.addView(title("AndroidControl Agent"));
        root.addView(status);
        root.addView(relayUrl);
        root.addView(pairingCode);
        root.addView(enrollmentSecret);
        root.addView(start);
        root.addView(stop);
        root.addView(accessibility);
        root.addView(battery);
        setContentView(root);
    }

    private void saveConfig() {
        AgentIdentity.prefs(this)
            .edit()
            .putString(AgentIdentity.KEY_RELAY_URL, relayUrl.getText().toString().trim())
            .putString(AgentIdentity.KEY_PAIRING_CODE, pairingCode.getText().toString().trim())
            .putString(AgentIdentity.KEY_ENROLLMENT_SECRET, enrollmentSecret.getText().toString().trim())
            .apply();
    }

    private EditText field(String hint, String value) {
        EditText edit = new EditText(this);
        edit.setHint(hint);
        edit.setText(value);
        edit.setSingleLine(true);
        edit.setLayoutParams(new LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT
        ));
        return edit;
    }

    private Button button(String label) {
        Button button = new Button(this);
        button.setText(label);
        return button;
    }

    private TextView title(String text) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextSize(22);
        view.setPadding(0, 0, 0, dp(12));
        return view;
    }

    private int dp(int value) {
        return (int) (value * getResources().getDisplayMetrics().density);
    }
}
