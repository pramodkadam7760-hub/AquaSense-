# AquaSense push worker (Phase 6)

This small Node worker replaces Cloud Functions so the project can stay on Firebase Spark. It watches
Realtime Database device events, checks the owner's saved preferences, and sends Expo push messages.
It also checks controller `state.updatedAt` every five minutes and sends one offline alert per offline
period.

## Run locally

Use Node 22 or newer and a Firebase service account that can read the app database and write
`notificationState/deviceOffline`. Keep the service-account JSON **outside this repository**.

```sh
cd server
npm install
GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/aquasense/firebase-admin.json" \
FIREBASE_DATABASE_URL="https://<project>-default-rtdb.asia-southeast1.firebasedatabase.app" \
npm start
```

For a VPS, run the worker under a process manager (systemd, Docker, or similar) and set the same
environment variables as protected secrets. `EXPO_ACCESS_TOKEN` is optional; set it if Expo push
security is enabled for the EAS project.

## Notifications supported

**Controllers 1.6.0+ send the event alerts themselves** (tank full, scheduled fill, fault, battery low;
see `firmware/controller/notify.h`), so this worker only sends **"controller offline"** by default.
Set `EVENT_ALERTS=true` only while older controllers are in use, or those alerts arrive twice.


- `motor_off` with `stopReason: tank_full`
- `motor_on` with `startReason: schedule`
- `fault_raised`
- `node_battery_low`
- controller offline for over 15 minutes (poll every 5 minutes)

Expo credentials (Android FCM v1 and Apple APNs) must be configured for the EAS project before remote
push delivery can work. Build and install a development build; Expo Go does not support remote push
notifications on Android.

The worker sends English, Hindi, or Kannada alert copy based on
`/users/{uid}/notificationLocale`. Review and refine translations in Phase 7. Protect the service
account and never put it in app code or commit it.
