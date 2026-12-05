# AquaSense push worker (Phase 6)

This small Node worker replaces Cloud Functions so the project can stay on Firebase Spark. It watches
Realtime Database device events, checks the owner's saved preferences, and sends Expo push messages.
It also checks controller `state.updatedAt` every 20 seconds and sends one offline alert per offline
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
- controller offline for over 90 seconds (poll every 20 seconds)

Expo credentials (Android FCM v1 and Apple APNs) must be configured for the EAS project before remote
push delivery can work. Build and install a development build; Expo Go does not support remote push
notifications on Android.

The worker sends English, Hindi, or Kannada alert copy based on
`/users/{uid}/notificationLocale`. Review and refine translations in Phase 7. Protect the service
account and never put it in app code or commit it.

## Private controller admin dashboard

The browser dashboard is a separate process from the push worker. It lists every controller, marks a
controller offline after 60 seconds without a state update, shows its current firmware and active
fault, and compares firmware against `/firmware/controller`. It refreshes every 30 seconds and reads
each controller's `info`, `state`, and latest 20 events for the fleet view (not full history), and also
lists signed-in human Firebase Auth accounts (name, email, sign-in provider such as Google/Email,
last sign-in time, and claimed controllers, excluding `device_*` controller logins). An admin can open a controller
to inspect its complete stored events, hourly tank-level history, and retained command records, or
download those records as JSON. The current tank level is shown separately and streams directly from
the controller's latest Firebase state; the levels tab is explicitly labeled as hourly history, so
an old 100% historical sample is not mistaken for the current level. If the sensor is not reporting
or the controller state is stale, the detail view labels the value as the last known reading.

The fleet also shows a “Issues to check” panel for offline controllers, sensor connection/reading
faults, low sensor batteries (below the firmware's 3.4 V threshold), pump/control faults, failed
firmware updates, and recent leak/slow-pump alerts. Device details estimate seven-day water use from
completed fill level rises multiplied by the configured tank capacity, and show fills, daily bars,
and pump runtime. These are estimates—not meter readings—and are calculated from Firebase records,
so the customer's phone app does not need to stay open.

The device log view includes a Sensor tab for tank-sensor disconnect/reconnect, low-battery, and
sensor/link-fault events recorded by the controller. Controller firmware 1.8.3 changes the
`nodeOfflineSec` timeout to 60 seconds and migrates the saved timeout on update; the dashboard shows
the latest controller-reported sensor state and does not infer a disconnect directly from the last
tank-level value.

The log view pages through records 100 at a time. Its delete actions remove only that controller's
stored `/events` or `/levels` history; they do not remove the controller, owner, settings, schedules,
or commands. Deletion requires typing the controller ID and a second confirmation. Controllers
continue logging after a deletion, so new records will appear again.

The fleet view also has a separate permanent **Delete controller** action. It requires typing the
exact controller ID and a second confirmation, then removes that controller's database tree, claim
code, owner-device link, and offline marker, and deletes only its `device_<ID>` Firebase Auth login.
The human owner's Firebase Auth account is kept. The controller ID is retired (use a new ID for a
replacement). A private retired-controller marker and database rules prevent an already-issued
device token from recreating the controller's data.

### One-time setup

1. Enable **Email/Password** in Firebase Authentication and create an account for each dashboard
   admin. Do not use a shared customer account.
2. Grant the admin custom claim to each authorized Firebase Auth UID:

   ```sh
   cd server
   GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/aquasense/firebase-admin.json" \
   npm run set-admin -- <firebase-user-uid>
   ```

   Revoke access with `npm run set-admin -- <firebase-user-uid> revoke`. The tool preserves other
   custom claims. The user must sign out and back in after a claim change.

### Run the dashboard

Use the service account from the worker setup. By default the dashboard reads the Firebase URL and
client API key from `firebase/dev/google-services.json`. Set `APP_ENV=production` to use the
production Firebase project instead. You can override either config value with environment variables.
The service-account file must stay outside the repository.

```sh
cd server
export GOOGLE_APPLICATION_CREDENTIALS="$HOME/.config/aquasense/firebase-admin.json"
npm run dashboard
```

Open `http://localhost:4173`. For a hosted deployment on an existing VPS, run the dashboard as its
own managed process alongside (not instead of) the push worker. Put it behind the VPS's HTTPS reverse
proxy/domain, keep the service account and environment variables in the host's secret manager, and
do not expose it publicly without admin sign-in. Use a dedicated Firebase Auth account with a strong
password.

For production, use a service account from the production Firebase project and start with
`APP_ENV=production npm run dashboard`.
