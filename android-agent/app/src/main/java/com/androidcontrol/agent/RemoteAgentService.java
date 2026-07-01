package com.androidcontrol.agent;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.NetworkInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class RemoteAgentService extends Service {
    static final String ACTION_START = "com.androidcontrol.agent.START";
    static final String ACTION_STOP = "com.androidcontrol.agent.STOP";
    private static final String CHANNEL_ID = "androidcontrol-agent";
    private static final long HEARTBEAT_MS = 15000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private boolean running;
    private long lastCommandSequence;

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? ACTION_START : intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        startForeground(1, notification("Connecting to relay"));
        running = true;
        scheduleTick(0);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        handler.removeCallbacksAndMessages(null);
        io.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void scheduleTick(long delayMs) {
        handler.postDelayed(() -> io.execute(this::tick), delayMs);
    }

    private void tick() {
        if (!running) return;
        try {
            SharedPreferences prefs = AgentIdentity.prefs(this);
            String relayUrl = prefs.getString(AgentIdentity.KEY_RELAY_URL, "");
            String pairingCode = prefs.getString(AgentIdentity.KEY_PAIRING_CODE, "");
            String secret = prefs.getString(AgentIdentity.KEY_ENROLLMENT_SECRET, "");
            if (relayUrl == null || relayUrl.isEmpty()) throw new IllegalStateException("Relay URL is empty");

            String agentId = AgentIdentity.agentId(this);
            RelayClient client = new RelayClient(relayUrl);
            String token = prefs.getString(AgentIdentity.KEY_AGENT_TOKEN, "");
            if (token == null || token.isEmpty()) {
                JSONObject registered = client.register(registerBody(agentId, pairingCode, secret));
                token = registered.getString("token");
                prefs.edit().putString(AgentIdentity.KEY_AGENT_TOKEN, token).apply();
            }

            client.heartbeat(agentId, token, heartbeatBody());
            JSONArray commands = client.pollCommands(agentId, token, lastCommandSequence);
            handleCommands(commands);
            updateNotification("Online: " + deviceLabel());
        } catch (Exception e) {
            updateNotification("Offline: " + e.getMessage());
        } finally {
            if (running) scheduleTick(HEARTBEAT_MS);
        }
    }

    private JSONObject registerBody(String agentId, String pairingCode, String secret) throws Exception {
        JSONObject body = heartbeatBody();
        body.put("agentId", agentId);
        body.put("enrollmentSecret", secret == null ? "" : secret);
        body.put("pairingCode", pairingCode == null ? "" : pairingCode);
        body.put("protocolVersion", 1);
        body.put("device", deviceJson());
        body.put("capabilities", new JSONArray()
            .put("heartbeat")
            .put("commandPolling")
            .put("screenCapture")
            .put("gestureControl"));
        return body;
    }

    private JSONObject heartbeatBody() throws Exception {
        JSONObject body = new JSONObject();
        body.put("permissions", permissionsJson());
        body.put("batteryLevel", batteryLevel());
        body.put("networkType", networkType());
        return body;
    }

    private JSONObject deviceJson() throws Exception {
        return new JSONObject()
            .put("brand", Build.BRAND)
            .put("model", Build.MODEL)
            .put("androidVersion", Build.VERSION.RELEASE)
            .put("sdk", Build.VERSION.SDK_INT);
    }

    private JSONObject permissionsJson() throws Exception {
        return new JSONObject()
            .put("accessibility", RemoteControlAccessibilityService.isEnabled(this))
            .put("screenCapture", false)
            .put("foregroundService", true)
            .put("batteryOptimizationIgnored", batteryOptimizationIgnored());
    }

    private void handleCommands(JSONArray commands) throws Exception {
        for (int i = 0; i < commands.length(); i++) {
            JSONObject envelope = commands.getJSONObject(i);
            lastCommandSequence = Math.max(lastCommandSequence, envelope.getLong("sequence"));
            JSONObject command = envelope.getJSONObject("command");
            String kind = command.getString("kind");
            if ("tap".equals(kind)) {
                RemoteControlAccessibilityService.tap(command.getInt("x"), command.getInt("y"));
            } else if ("swipe".equals(kind)) {
                RemoteControlAccessibilityService.swipe(
                    command.getInt("x1"),
                    command.getInt("y1"),
                    command.getInt("x2"),
                    command.getInt("y2"),
                    command.optInt("durationMs", 300)
                );
            } else if ("key".equals(kind)) {
                RemoteControlAccessibilityService.navigation(command.getString("keycode"));
            }
        }
    }

    private int batteryLevel() {
        android.content.IntentFilter filter = new android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED);
        Intent battery = registerReceiver(null, filter);
        if (battery == null) return -1;
        int level = battery.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL, -1);
        int scale = battery.getIntExtra(android.os.BatteryManager.EXTRA_SCALE, -1);
        if (level < 0 || scale <= 0) return -1;
        return Math.round(level * 100f / scale);
    }

    private String networkType() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        NetworkInfo info = cm == null ? null : cm.getActiveNetworkInfo();
        if (info == null || !info.isConnected()) return "offline";
        return info.getTypeName().toLowerCase(Locale.US);
    }

    private boolean batteryOptimizationIgnored() {
        if (Build.VERSION.SDK_INT < 23) return true;
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
    }

    private String deviceLabel() {
        return Build.MANUFACTURER + " " + Build.MODEL;
    }

    private Notification notification(String text) {
        Notification.Builder builder = Build.VERSION.SDK_INT >= 26
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);
        return builder
            .setContentTitle(getString(com.androidcontrol.agent.R.string.agent_notification_title))
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .setOngoing(true)
            .build();
    }

    private void updateNotification(String text) {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null) manager.notify(1, notification(text));
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            getString(com.androidcontrol.agent.R.string.agent_channel_name),
            NotificationManager.IMPORTANCE_LOW
        );
        manager.createNotificationChannel(channel);
    }
}
