# AndroidControl Agent

Owned-device remote agent APK for AndroidControl.

The first milestone implements device registration, heartbeat reporting, command polling, and AccessibilityService-backed tap/swipe/navigation commands. Screen streaming is intentionally left for the next milestone after the control plane is stable.

Build:

```bash
gradle :app:assembleDebug
```

See `../docs/REMOTE_AGENT_APK.md` for setup and relay usage.
