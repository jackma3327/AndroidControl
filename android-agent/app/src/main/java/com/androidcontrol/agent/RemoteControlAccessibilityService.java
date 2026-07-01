package com.androidcontrol.agent;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ComponentName;
import android.content.Context;
import android.graphics.Path;
import android.os.Build;
import android.provider.Settings;
import android.view.accessibility.AccessibilityEvent;

public class RemoteControlAccessibilityService extends AccessibilityService {
    private static RemoteControlAccessibilityService instance;

    @Override
    protected void onServiceConnected() {
        instance = this;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {}

    @Override
    public void onInterrupt() {}

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        if (instance == this) instance = null;
        return super.onUnbind(intent);
    }

    static boolean isEnabled(Context context) {
        String enabled = Settings.Secure.getString(
            context.getContentResolver(),
            Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
        );
        if (enabled == null) return false;
        String serviceName = new ComponentName(context, RemoteControlAccessibilityService.class).flattenToString();
        return enabled.toLowerCase().contains(serviceName.toLowerCase());
    }

    static void tap(int x, int y) {
        RemoteControlAccessibilityService service = instance;
        if (service == null || Build.VERSION.SDK_INT < 24) return;
        Path path = new Path();
        path.moveTo(x, y);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, 60))
            .build();
        service.dispatchGesture(gesture, null, null);
    }

    static void swipe(int x1, int y1, int x2, int y2, int durationMs) {
        RemoteControlAccessibilityService service = instance;
        if (service == null || Build.VERSION.SDK_INT < 24) return;
        Path path = new Path();
        path.moveTo(x1, y1);
        path.lineTo(x2, y2);
        GestureDescription gesture = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(path, 0, Math.max(1, durationMs)))
            .build();
        service.dispatchGesture(gesture, null, null);
    }

    static void navigation(String keycode) {
        RemoteControlAccessibilityService service = instance;
        if (service == null) return;
        if ("back".equals(keycode)) service.performGlobalAction(GLOBAL_ACTION_BACK);
        else if ("home".equals(keycode)) service.performGlobalAction(GLOBAL_ACTION_HOME);
        else if ("recents".equals(keycode)) service.performGlobalAction(GLOBAL_ACTION_RECENTS);
    }
}
