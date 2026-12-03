# AquaSense App — Product Requirements Document (PRD)

**Product:** AquaSense smart water tank controller — companion mobile app
**Company:** QuantumClk Technologies, Belagavi, Karnataka
**Document version:** 1.0 (26 Nov 2026)
**Target:** Android first (iOS later from the same code)
**Audience:** the AI coding agent (OpenCode / Antigravity) and the QuantumClk team

> **Instructions for the coding agent**
> - Read this whole document before writing code. Treat it as the single source of truth.
> - Never invent database paths, field names, enum values or command names. Use exactly what is defined here. The ESP32 firmware uses the same names.
> - The app **never decides motor safety**. It only sends commands and displays what the controller reports.
> - Work in the phase you are asked for (section 16). Before coding, list the files you will create or change and wait for approval.
> - TypeScript strict mode. No `any` except at Firebase boundaries, where values are validated before use.

---

## 1. Product overview

AquaSense automatically fills a home's overhead water tank and switches the pump off when it is full, which prevents overflow, wasted water and wasted electricity.

The system has three parts:

| Part | What it is | Talks to |
|---|---|---|
| **Tank Node** | Battery device on the overhead tank. Ultrasonic sensor (AJ-SR04M) + LoRa radio. Sleeps most of the time. | Controller (LoRa only, never Wi-Fi) |
| **Motor Controller** | ESP32 + LoRa + 30A relay next to the pump. Runs all control logic and safety. | Tank Node (LoRa), Firebase (home Wi-Fi) |
| **AquaSense app** (this PRD) | React Native app for the homeowner. | Firebase only |

The controller works fully on its own without the app or internet. The app adds **visibility** (live tank level), **remote control** (start/stop), **scheduling**, **history** and **alerts**.

## 2. Goals and non-goals

### Goals (v1)
1. Show the live tank level as an animated tank, updated within ~2 s of the controller reporting.
2. Let the owner start/stop the motor remotely, with clear feedback when the controller refuses and why.
3. Let the owner set start/stop levels, tank capacity and calibration.
4. Let the owner create fill schedules and pause windows.
5. Show history of fills and faults, and push alerts for important events.
6. Simple onboarding: one-tap Google sign-in (Apple on iPhone), scan QR on the controller to add it.

### Non-goals (v1)
- Wi-Fi provisioning of the controller from inside the app (v1 uses the controller's own hotspot page; BLE provisioning is v2).
- Local control without internet (v2).
- Multi-user sharing of one device (v2; data model leaves room for it).
- Apartment / multi-tank dashboards (v2).
- Payments, subscriptions, firmware OTA from the app.

## 3. Users

| Persona | Needs |
|---|---|
| **Homeowner** (primary, 30–60 yrs, Android, may prefer Kannada/Hindi) | "Is my tank full? Is the motor running? Start it now. Don't let it overflow." Big, clear visuals, minimal text. |
| **Installer / QuantumClk service** | Calibrate tank distances, check signal and battery, read faults. Uses Settings → Advanced. |

## 4. Tech stack (fixed — do not substitute)

| Layer | Choice |
|---|---|
| Framework | Expo (latest stable SDK), React Native, TypeScript (strict) |
| Navigation | Expo Router (file-based) |
| Backend | Firebase Authentication + Realtime Database; Node VPS worker + Expo Push Service for alerts (Spark compatible) |
| Firebase client | React Native Firebase v27 (modular API) — decided 2026-11-29; needs EAS development builds (not Expo Go). Separate dev and production Firebase projects (`docs/FIREBASE_SETUP.md`) |
| State | Zustand + custom hooks |
| Graphics / animation | react-native-svg + react-native-reanimated |
| Charts | react-native-gifted-charts (or victory-native if gifted-charts is unsuitable) |
| QR scanning | expo-camera |
| Notifications | expo-notifications |
| i18n | i18next + react-i18next + expo-localization |
| Forms / validation | zod for all config and schedule validation |
| Dates | date-fns (with Asia/Kolkata handling) |
| Build | EAS Build (preview APK, production AAB) |

## 5. App architecture

### 5.1 Folder structure

```
aquasense-app/
  app/
    _layout.tsx
    (auth)/login.tsx
    (tabs)/_layout.tsx
    (tabs)/index.tsx          # Home
    (tabs)/schedule.tsx
    (tabs)/history.tsx
    (tabs)/settings.tsx
    add-device.tsx
    schedule-edit.tsx
    settings-advanced.tsx
    notifications-settings.tsx
    about.tsx
  src/
    types/aquasense.ts        # all shared types and enums (section 6)
    services/DeviceService.ts           # interface
    services/MockDeviceService.ts       # simulator (section 13)
    services/FirebaseDeviceService.ts   # real implementation
    services/index.ts                   # picks mock or firebase from env USE_MOCK
    services/firebase.ts                # Firebase app init
    hooks/useAuth.ts
    hooks/useDevices.ts
    hooks/useDeviceState.ts
    hooks/useDeviceConfig.ts
    hooks/useSchedules.ts
    hooks/useEvents.ts
    hooks/useCommand.ts
    components/tank/AnimatedTank.tsx
    components/MotorCard.tsx
    components/MotorButton.tsx
    components/StatusChips.tsx
    components/FaultBanner.tsx
    components/OfflineBanner.tsx
    lib/level.ts              # litres, colours, start-eligibility logic
    lib/validation.ts         # zod schemas (section 11)
    theme/                    # colours, spacing, typography, light/dark
    i18n/en.json, hi.json, kn.json
  server/                     # VPS push worker (phase 6; Firebase Admin SDK)
  tools/fake-controller.ts    # device simulator against real Firebase (section 14)
  database.rules.json
  docs/AQUASENSE_SPEC.md      # this file
```

### 5.2 Rules
- Screens and components **never** import Firebase or the mock directly. They use hooks, and hooks use `DeviceService`.
- `services/index.ts` exports one `deviceService` instance: `MockDeviceService` when `EXPO_PUBLIC_USE_MOCK=true`, else `FirebaseDeviceService`.
- Brand colours live only in `theme/`. Use placeholders `brand.teal` and `brand.navy`; QuantumClk will supply exact hex values.

### 5.3 DeviceService interface

```ts
export interface DeviceService {
  // devices owned by the current user
  subscribeMyDevices(cb: (devices: DeviceSummary[]) => void): Unsubscribe;
  claimDevice(deviceId: string, claimCode: string, name: string, tankLitres: number): Promise<void>;
  updateDeviceInfo(deviceId: string, patch: Partial<Pick<DeviceInfo, 'name' | 'tankLitres'>>): Promise<void>;
  removeDevice(deviceId: string): Promise<void>;

  // live data
  subscribeState(deviceId: string, cb: (state: DeviceState | null) => void): Unsubscribe;
  subscribeConfig(deviceId: string, cb: (config: DeviceConfig | null) => void): Unsubscribe;
  subscribeSchedules(deviceId: string, cb: (schedules: Schedule[]) => void): Unsubscribe;
  subscribeEvents(deviceId: string, limit: number, cb: (events: DeviceEvent[]) => void): Unsubscribe;

  // writes
  setConfig(deviceId: string, patch: Partial<DeviceConfig>): Promise<void>;   // validated first
  saveSchedule(deviceId: string, schedule: ScheduleInput, id?: string): Promise<string>;
  deleteSchedule(deviceId: string, id: string): Promise<void>;
  sendCommand(deviceId: string, cmd: CommandName): Promise<CommandResult>;    // waits for controller
}
export type Unsubscribe = () => void;
```

## 6. Data model (Firebase Realtime Database)

### 6.1 Tree

```
/devices/{deviceId}/
    info/        DeviceInfo
    public/      { exists: true, claimed: boolean } # readable by any signed-in user (claim pre-check)
    claim/{uid}  string                              # the code typed at claim; write-only, never readable
    state/       DeviceState                         # written by controller only
    config/      DeviceConfig                        # written by app, applied by controller
    schedules/{scheduleId}   Schedule
    commands/{commandId}     Command
    events/{eventId}         DeviceEvent             # written by controller only
/claimCodes/{deviceId}   string (8 chars)        # secret, set by tools/register-device.mjs; no client access
/users/{uid}/
    devices/{deviceId}: true
    pushTokens/{tokenKey}: { token: string, platform: 'android' | 'ios', updatedAt: number }
    notificationPrefs: NotificationPrefs
```

`deviceId` format: `AQS-` + 6 uppercase hex characters (e.g. `AQS-A1B2C3`). All timestamps are **epoch milliseconds (UTC)**; display in Asia/Kolkata.

### 6.2 Types (put in `src/types/aquasense.ts`)

```ts
export type Mode = 'STARTUP_DELAY' | 'IDLE' | 'RUNNING' | 'RESTING' | 'FAULT';
export type Fault = 'none' | 'LINK_LOST' | 'SENSOR' | 'MAX_RUN' | 'NO_FLOW' | 'POWER';   // NO_FLOW, POWER added 2026-12-03 (firmware faults)
export type StopReason = 'none' | 'tank_full' | 'manual' | 'link_lost' | 'sensor' | 'max_run' | 'no_flow' | 'schedule_pause';
export type StartReason = 'level_low' | 'schedule' | 'manual_app' | 'manual_local';

export interface DeviceInfo {
  name: string;               // "Home tank"
  tankLitres: number;         // 100..100000
  ownerUid: string;
  model: string;              // "AquaSense 7K"
  fw: string;                 // controller firmware version, written by controller
  createdAt: number;
}

export interface DeviceState {
  levelPct: number | null;    // 0..100, null = unknown (no valid reading)
  distanceCm: number | null;  // raw sensor distance
  motorOn: boolean;
  mode: Mode;
  fault: Fault;
  lastStop: StopReason;
  lastStart: StartReason | null;
  motorStartedAt: number | null;   // when motorOn became true
  restEndsAt: number | null;       // when RESTING ends (start allowed again)
  nodeOnline: boolean;             // Tank Node heard recently
  nodeBattMv: number | null;       // Tank Node battery, null if not fitted
  nodeRssi: number | null;         // dBm
  nodeSnr: number | null;          // dB
  wifiRssi: number | null;         // controller Wi-Fi dBm
  fw: string;
  setupDone: boolean;              // false until the tank setup is saved (A5); older firmware: absent = true
  updatedAt: number;               // controller writes on every change and every 60 s
}

export interface DeviceConfig {
  startPct: number;      // motor starts at or below this
  stopPct: number;       // motor stops at or above this
  autoRefill: boolean;   // automatic start by level (schedules still work when false)
  fullCm: number;        // sensor-to-water distance at 100 %
  emptyCm: number;       // sensor-to-water distance at 0 %
  minOffSec: number;     // rest time between starts
  maxRunMin: number;     // maximum continuous run
  updatedAt: number;
  updatedBy: string;     // uid
}

export type ScheduleType = 'fill' | 'pause';
export interface Schedule {
  id: string;
  type: ScheduleType;
  enabled: boolean;
  days: number[];        // 1 = Monday ... 7 = Sunday, at least one
  time?: string;         // 'HH:mm' 24h, required for 'fill'
  from?: string;         // 'HH:mm', required for 'pause'
  to?: string;           // 'HH:mm', required for 'pause' (may cross midnight)
  label?: string;        // optional user label, max 30 chars
  updatedAt: number;
}
export type ScheduleInput = Omit<Schedule, 'id' | 'updatedAt'>;

export type CommandName = 'motor_on' | 'motor_off' | 'reset_fault' | 'activate';   // activate: tank setup (A5)
export type CommandStatus = 'pending' | 'done' | 'rejected' | 'expired';
export type RejectReason =
  | 'tank_full' | 'resting' | 'fault' | 'node_offline' | 'level_unknown'
  | 'already_running' | 'not_running' | 'no_fault' | 'startup_delay' | 'pause_window';

export interface Command {
  cmd: CommandName;
  by: string;            // uid
  at: number;            // server timestamp
  status: CommandStatus;
  reason?: RejectReason; // when rejected
  doneAt?: number;
}
export interface CommandResult {
  status: 'done' | 'rejected' | 'timeout';
  reason?: RejectReason;
}

export type EventType =
  | 'motor_on' | 'motor_off' | 'fault_raised' | 'fault_cleared'
  | 'schedule_skipped' | 'node_battery_low' | 'node_offline' | 'node_online' | 'device_boot';
export interface DeviceEvent {
  id: string;
  type: EventType;
  at: number;
  levelPct?: number | null;
  startReason?: StartReason;   // motor_on
  stopReason?: StopReason;     // motor_off
  ranSec?: number;             // motor_off
  fault?: Fault;               // fault_raised / fault_cleared
  scheduleId?: string;         // schedule_skipped / motor_on by schedule
  skipReason?: RejectReason;   // schedule_skipped
  battMv?: number;             // node_battery_low
}

export interface NotificationPrefs {
  tankFull: boolean; motorStarted: boolean; faults: boolean;
  batteryLow: boolean; deviceOffline: boolean;
}
```

### 6.3 Who writes what

| Path | App | Controller | Notes |
|---|---|---|---|
| `info` | name, tankLitres; `ownerUid` + `claimedAt` only in the claim update (rules check the code), cleared on release | fw, model | |
| `public` | `claimed` true at claim / false at release | — | `exists` written by `tools/register-device.mjs` |
| `claim/{uid}` | the typed code, only inside the claim update | — | never readable |
| `/claimCodes` | — | — | admin / CLI only |
| `state` | read only | write | Offline if `updatedAt` older than **180 s** |
| `config` | write (validated) | read; controller re-validates and may clamp; writes its own settings after a local change (setup page / Serial), `updatedBy = device_<ID>` | App changes apply within 30 s |
| `schedules` | write; whole node removed on release | read, store in flash, execute | |
| `commands/{id}` | create with `status:'pending'` | set `status`, `reason`, `doneAt` | Controller ignores commands older than 30 s → may set `expired` |
| `events` | read only; whole node removed on release | append | App reads latest 200 |

## 7. Screens and functional requirements

Each requirement has an ID for test tracking.

### 7.1 Login (`(auth)/login`)
- **L1** "Continue with Google" (Firebase Auth + `@react-native-google-signin/google-signin`); on iPhone also "Continue with Apple" (`expo-apple-authentication`, App Store guideline 4.8). Changed 2026-11-30 from phone OTP: no SMS cost, no Blaze plan needed, one tap.
- **L2** Email + password behind "Use email instead" (reviewers' demo account, people without Google).
- **L3** Session persists across app restarts; logout in Settings.
- **L4** After login: if user has 0 devices → Add Device; else → Home with last-used device.

### 7.2 Add device (`add-device`)
- **A1** Scan QR from the controller label. QR content is JSON: `{"deviceId":"AQS-XXXXXX","claim":"<8-char code>"}`. Also allow manual entry of both values.
- **A2** Ask for tank name (default "Home tank") and capacity in litres (presets 500 / 1000 / 1500 / 2000 + custom).
- **A3** Claim: succeed only if the device has no owner and the claim code is valid (enforced by the database rules, section 12). Show clear errors: "Already registered to another account", "Invalid code".
- **A4 Wi-Fi in the app (`controller-wifi`, 2026-12-03)** — QR JSON may carry `"hotspot"` (setup password, 16 hex), remembered per tank on the phone. Android 10+: the app joins `AquaSense-XXXXXX` itself (local native module `modules/aquasense-wifi`, WifiNetworkSpecifier, no location permission), lists the networks the controller scans, sends the chosen Wi-Fi, waits for the controller's test, closes the hotspot and returns the phone to its normal internet, then waits for a fresh `state.updatedAt`. Plain HTTP is allowed only to `192.168.4.1` (config plugin `plugins/withControllerSetupNetwork.js`). Other phones: manual steps with the setup page. More → Connect to Wi-Fi opens the same screen.
- **A5 Tank setup (`tank-setup`, added 2026-12-03)** — when `state.setupDone` is false: sensor check (live `distanceCm`) → empty cm → full cm → fill time (4–160 min; max run = ceil 1.5 ×) → start/stop + auto refill (opt-in) → review → **Activate** = command `activate` with `settings: TankSetup`. The controller checks it (paired sensor, reading < 60 s old, section 11 limits, reading ≤ empty + 30 cm), saves, shares its config and only then allows the pump. Rejects: `already_set_up`, `not_paired`, `no_reading`, `invalid_settings`. Home and More show "Finish tank setup" until done. The controller's setup page keeps the same setup as a backup without internet.

### 7.3 Home (`(tabs)/index`) — the main screen
- **H1** Device switcher at top if the user has more than one device.
- **H2** **Animated tank** (section 8) taking ~55 % of screen height, with level %, litres and threshold markers.
- **H3** **Motor card**: "Motor ON — running 12 min" (live counter from `motorStartedAt`) or "Motor OFF — last stopped: tank full".
- **H4** **Start/Stop button** (big, full width):
  - `motorOn` → red "Stop motor" button.
  - Otherwise green "Start motor", **disabled** with reason text when (checked in this order):
    1. device offline → "Device offline"
    2. `mode == 'STARTUP_DELAY'` → "Starting up…"
    3. `mode == 'FAULT'` → "Fault: <fault text>" (button becomes "Reset fault" when fault is `MAX_RUN`)
    4. `!nodeOnline` → "Tank sensor offline"
    5. `levelPct == null` → "Tank level unknown"
    6. `levelPct >= config.stopPct` → "Tank is full"
    7. `mode == 'RESTING'` and `restEndsAt > now` → "Motor resting — ready in 2:15" (live countdown)
  - Tapping shows a confirm sheet ("Start the motor now? It will stop automatically at 95 %."). On confirm call `sendCommand`; show a spinner on the button; then toast "Motor started" / the rejection reason in plain words / "Device did not respond".
  - This client-side check is only for UX. The controller makes the final decision.
- **H5** **Status chips**: Wi-Fi signal, Tank sensor (online + signal bars from `nodeRssi`), Tank sensor battery (% from `nodeBattMv`: 3.0 V = 0 %, 3.6 V = 100 %, hide if null), "Updated 5 s ago".
  - *Design update 2026-11-27:* the battery **percentage is never shown** in the app. A "Battery low" chip appears only when the sensor battery is below 20 % (computed with the same formula). Diagnostics show the raw mV only.
- **H6** **Fault banner** (red) when `mode == 'FAULT'`, with plain-language explanation and action:
  - `LINK_LOST`: "Lost contact with the tank sensor while the motor was running. Motor stopped for safety. It will resume automatically when contact returns."
  - `SENSOR`: "Tank sensor is not giving readings. Check the sensor on the tank."
  - `MAX_RUN`: "Motor ran longer than <maxRunMin> min and was stopped. Check for leaks or an empty source, then tap Reset."
- **H7** **Offline banner** (grey) when `now - state.updatedAt > 180 s`: "Device offline since 4:32 PM. Showing last known level." Tank renders greyed.
- **H8** Pull-to-refresh re-subscribes listeners.

### 7.4 Schedule (`(tabs)/schedule`, `schedule-edit`)
- **S1** List of schedules with human summary: "Fill at 6:00 AM · Mon–Sat", "Pause 10:00 PM – 5:30 AM · Every day", toggle per item, swipe to delete (with confirm).
- **S2** Add/edit form: type (Fill / Pause), time or from–to (12h picker, stored as 24h `HH:mm`), days (chips, quick-select "Every day" / "Weekdays"), optional label.
- **S3** Validation (section 11): max 8 schedules; pause windows on the same day must not overlap; a fill time inside an enabled pause window shows a warning ("This fill falls inside a pause window and will be skipped").
- **S4** Header explains: "Schedules run on your AquaSense controller, even when your phone or internet is off."
- **S5** Shows "Auto refill" state with a link to Settings.

### 7.5 History (`(tabs)/history`)
- **Y1** Chart: last 7 days, bar per day = total motor run minutes; tap a bar to filter the list to that day.
- **Y2** Event list, newest first, grouped by day, with icon and plain text:
  - motor_on: "Motor started at 6:00 AM (schedule) — level 28 %"
  - motor_off: "Motor stopped at 6:14 AM — tank full (95 %), ran 14 min"
  - fault_raised / fault_cleared, schedule_skipped ("Skipped 6:00 AM fill — tank already full"), node_battery_low, node_offline/online, device_boot ("Power restored").
- **Y3** Summary cards: fills this week, total run time this week, average run per fill.

### 7.6 Settings (`(tabs)/settings`, `settings-advanced`)
- **T1** Device: name, tank capacity (litres).
- **T2** Levels: start % and stop % sliders with live preview on a mini tank; enforce rules in section 11 and show the reason when a value is not allowed.
- **T3** Auto refill toggle (`config.autoRefill`) with explanation.
- **T4** Advanced (installer), behind a "Show advanced settings" confirm:
  - Calibration: full distance and empty distance (cm), each with "Use current reading" button (uses `state.distanceCm`), plus a short diagram explaining both distances.
  - Rest time between starts (min), max run time (min).
  - Diagnostics (read-only): firmware, mode, fault, distance, node RSSI/SNR, node battery mV, Wi-Fi RSSI, last update time.
- **T5** Notifications settings (per type toggles).
- **T6** Language (English / ಕನ್ನಡ / हिंदी), theme (System / Light / Dark).
- **T7** Remove device (confirm, clears ownership and user link), Logout, About (app version, controller firmware, support contact).
- **T8** Every config save shows "Saved — applying to controller…" and turns into "Applied" when the controller's `state.updatedAt` advances after the change; otherwise "Will apply when the controller is back online".

## 8. Animated tank — visual specification

- **Shape:** a cylindrical rooftop water tank silhouette (the common Indian overhead tank): rounded top dome with a lid, vertical ribs, flat base. Drawn with react-native-svg, scales to the container width.
- **Water:** fill height = `levelPct` of the inner tank height. Two layered sine-wave paths on the surface, moving in opposite directions (reanimated, 60 fps, subtle amplitude ~2–3 % of height). Level changes animate over 800 ms with ease-out.
- **Colour by level:** below `startPct` → red tone; between start and stop → amber tone; at/above `stopPct` → brand teal. Smooth colour interpolation.
- **Threshold markers:** dashed horizontal lines at `startPct` ("Start 30 %") and `stopPct` ("Stop 95 %"), labels on the right outside the tank.
- **Centre text:** large "62 %" and below it "620 L of 1000 L".
- **Motor running:** an inlet pipe at the top-left shows a falling water stream and small rising bubbles in the tank.
- **States:** unknown level → empty tank with "?" and "Level unknown"; offline → entire tank desaturated with "Last known".
- **Accessibility:** `accessibilityLabel` = "Tank 62 percent full, 620 litres, motor running".
- Respect "reduce motion": waves and bubbles become static.

### 8A. Design update — "Liquid" UI (approved 2026-11-27, replaces the drawn tank of section 8; superseded by 8C)

- **The whole screen is the tank.** A real sky photo fills the top; real water (two layered water photos swaying against each other, blue tint, darker with depth) fills from the bottom up to the live level, with two moving wave lines on the surface. Level changes animate smoothly. Every page uses this background; pages other than Home show the tank's live level behind frosted-glass cards.
- **Water is always blue** (overrides the red/amber/teal colours above). Low/full is communicated by the Start/Stop marks, the level number and the pump status, not by colour.
- **Home:** big thin level number + litres riding on the water line; dashed Start/Stop marks on the left, 25/50/75/100 scale on the right; a steel tap pours water (stream, ripples, bubbles) while the pump runs; offline or unknown level → water greyed. Glass panel: pump status + one main button (H4 order unchanged). Scrolling down shows Wi-Fi/sensor/updated chips and Auto refill / Schedules / History rows.
- **Dark mode:** night city photo above the water, dark glass.
- **Minimal text:** no helper paragraphs, descriptions or hints; short labels, icons and numbers; large tap targets (56 dp buttons and rows).
- **Per-page animation:** onboarding water rises per slide; login and About have a blue falling drop with a splash; the OTP water rises with each digit; schedule shows a sun/moon on today's arc and a "next fill" countdown; history bars are filled with real water and grow in; settings mini-tank shows Start/Stop marks; advanced shows ultrasonic pulses; add-device shows a scan line; notifications bell swings. All animations stop when Reduce Motion is on.
- **Photos:** Creative Commons photos (credited in About → Photo credits). Replace with QuantumClk's own photos before launch if available.

### 8B. Design update — colours, logo, schedules (approved 2026-11-28)

- **Fresh Aqua + Vivid mix palette** (water stays blue): aqua `#00C2E0` → ocean `#0068B8` gradient for main buttons and the brand, navy `#023E73` text. Each section has its own colour for icon tiles, the active tab pill and highlights: Home aqua, Schedule violet `#8A5CFF`, History teal `#00B894`, More orange `#FF7A45`. The History "This week" card is an aqua → violet gradient. Coral `#FF6B6B` for alerts, sun `#FFB020` for warnings. Exact light/dark tokens live in `src/theme/colors.ts`.
- **Logo:** a white drop holding teal and ocean-blue water bands with an orange sensor dot, on an aqua → ocean rounded tile; wordmark "**Aqua**Sense". Used on login, onboarding, Home header and About, and as the app icon, Android adaptive icon, splash and favicon (`src/components/Logo.tsx`, `assets/`).
- **Quiet hours removed from the app:** the app creates and shows only `fill` schedules. `pause` schedules stay in the data model and firmware (section 9) but the app never offers them; any it finds are hidden.
- **Schedules start empty** — no built-in schedules; the user adds fill times with in-page hour/minute/AM-PM wheels and Every day / Weekdays / Weekends presets.
- **History** shows one row per fill (start → stop, level rise, run time) and separate alert rows, with All / Fills / Alerts filters.

### 8C. Design update — "1 + 2 Mix" (approved 2026-11-30, replaces 8A's sky/water photos)

Based on the user's two Dribbble references (Blom air purifier, Pulse smart home) and a flat tank inspired by a Flosenso screen (own design, no copied branding):

- **Look:** light grey-blue page, white rounded cards with soft shadows (Pulse); Blom-style blue gradient header on Home, login and About; one font everywhere: **Outfit** (`@expo-google-fonts/outfit`, loaded at runtime with `useFonts`). No sky or water photos (and no photo credits).
- **Tank (`FlatTank`):** flat blue overhead tank with an **open mouth on top (no lid)**; the inlet pipe drops into the opening. Water rises to the live level with moving waves; while the pump runs, water pours from the opening. Green dashed line = pump stops (`stopPct`), orange = refill starts (`startPct`). Grey and still when offline/unknown.
- **Home:** blue header (logo, bell, settings, tank name, live status) → white tank panel with four stat bubbles (Level, Pump, Next fill, Wi-Fi) → Start/Stop pump → Live conditions (water level, Wi-Fi, sensor, next fill as coloured bars) → Auto refill. Tapping the tank opens **Tank**.
- **Tank screen (new route `/tank`):** big tank, frosted tiles: Water level (/100, Low/Normal/Filling/Full), Pump (turns blue while running), Next fill, Auto refill switch, Wi-Fi, Pump levels (stops at / refill at → More), then the pump button.
- **Schedule:** "Fill Schedule" title with next-fill line and violet + button; next-fill card with a 24-hour strip of today's fill times and a "now" line; fill-time cards with M–S day letters and a switch; swipe to delete.
- **History ("Water Analytics"):** page fades from grey into water blue; level card with Normal/Low pill; round date bubbles for the last 7 days; that day's level chart (white line, striped fill, highest point ringed) built from the levels recorded at pump start/stop plus the live level for today; week summary; All/Fills/Alerts list for the chosen day.
- **Tab bar:** floating white pill bar, icons only, active tab in a blue gradient pill.
- **Sun near the tank (approved 2026-12-01, `src/components/SkyScene.tsx`, `src/lib/sky.ts`):** a sky strip above the tank on Home (panel 332 dp, tank starts 78 dp down) and on the Tank screen. The tint follows the header's IST day parts (morning peach, day light blue, evening orange, night navy with twinkling stars). The sun travels a dotted arc from 06:00 (left) to 18:30 (right) and a crescent moon crosses it at night. The arc box is kept clear of the tank, inlet pipe and the corner chips, so the sun and moon never overlap them. Rays turn and the glow pulses; still with Reduce Motion.
- **Intro "How AquaSense works" (approved 2026-11-30, `src/components/IntroPager.tsx`):** six swipeable pages (or Next): 1 what it is (filling tank) · 2 how it works (tank sensor → wireless → controller → pump diagram) · 3 fills by itself (orange start / green stop lines, tank cycling) · 4 schedules that work without internet · 5 built-in safety (sensor goes quiet, max run time, rest between runs) · 6 alerts & control anywhere. Dots follow the finger and soft water rises at the bottom as you go. Shown once before the first login (Skip / Get started); replay from More → "How AquaSense works" (`/how-it-works`, Close / Done).
- Unchanged: no battery percentage (low-battery warning only), no quiet hours, per-section accents (Schedule violet, History teal, More orange).
- **Motion (approved 2026-11-30):** water sloshes with phone tilt (Reanimated gravity sensor; phones only, not web); splash rings, droplets and rising bubbles while filling; tap the tank for a ripple + light haptic (Home then opens Tank); below the refill line the water deepens and the orange line pulses; cards slide up one after another when a page opens; the History line draws itself and the peak ring pops in; the white date bubble slides to the chosen day; pull-to-refresh on Home shows a growing water drop that drips while refreshing (iOS tracks the pull; Android shows the drop while refreshing); after the static splash, the logo's water bands fill and the app fades in (~1 s); the blue header follows the time of day in IST (morning 5–10, day 10–16, evening 16–19, night). All motion stops or tones down with the system Reduce Motion setting.

## 9. Scheduling behaviour (executed by the controller; the app must explain it the same way)

| Type | Behaviour |
|---|---|
| `fill` | At `time` on the selected days, if level < `stopPct`, the controller starts the motor and fills to `stopPct`. If it cannot start it logs `schedule_skipped` with the reason. |
| `pause` | Between `from` and `to` on the selected days, no automatic starts (level-based or scheduled fill). A motor already running finishes its fill. Manual start from the app is rejected with `pause_window`. |

- Level-based auto refill works outside pause windows when `autoRefill` is true.
- All protections still apply to scheduled fills.
- Missed fills (power cut, fault, offline) are not run later.
- Times are India Standard Time (Asia/Kolkata, UTC+5:30).

## 10. Notifications (phase 6)

**Changed 2026-12-03 (controller 1.6.0):** the controller sends the event alerts itself right after
saving the event (Expo Push API; Expo holds the project's FCM V1 key). It reads only its owner's
`pushTokens`, `notificationPrefs` and `notificationLocale` (database rule). Events older than 30 min are
not alerted. The VPS worker below now only sends "controller offline" (`EVENT_ALERTS=true` restores the rest).


A small Node worker on the project's VPS watches new `/devices/{id}/events/{eventId}` entries and sends an Expo push to every token of the owner if the matching pref is on. This avoids requiring Firebase Blaze / Cloud Functions:

| Event | Pref | Title / body (EN) |
|---|---|---|
| motor_off with stopReason tank_full | tankFull | "Tank full" / "Home tank filled to 95 %. Motor stopped after 14 min." |
| motor_on with startReason schedule | motorStarted | "Scheduled fill started" / "Home tank at 28 %." |
| fault_raised | faults | "Motor stopped — attention needed" / fault text from H6 |
| node_battery_low | batteryLow | "Tank sensor battery low" / "Replace soon to avoid interruptions." |
| device offline > 15 min | deviceOffline | "Home tank controller offline" / "Check power and Wi-Fi." (scheduled function checks `state.updatedAt` every 5 min; notify once per offline period) |

Notifications are localised to the user's chosen language. Tapping opens Home for that device.

## 11. Validation rules (must match the controller firmware exactly)

| Field | Rule | Message |
|---|---|---|
| `fullCm` | ≥ 25 | "Full distance must be at least 25 cm (sensor blind zone)" |
| `emptyCm` | ≥ fullCm + 20 and ≤ 800 | "Empty distance must be at least 20 cm more than full" |
| `startPct` | 5–80 | |
| `stopPct` | 50–100 and ≥ startPct + 15 | "Stop level must be at least 15 % above start level" |
| `minOffSec` | ≥ 30 (UI in minutes, 1–30) | |
| `maxRunMin` | 3–240 (controller no-flow check needs ≥ 2 min inside it; was 1–240 until 2026-12-03) | |
| `tankLitres` | 100–100000 | |
| schedules | ≤ 8 per device; `days` non-empty; `HH:mm` valid; pause windows on the same day must not overlap | |

Implement as zod schemas in `src/lib/validation.ts`; use the same schemas in `MockDeviceService`, `FirebaseDeviceService.setConfig`, and the fake controller.

Derived values (`src/lib/level.ts`):
- `litres = round(levelPct / 100 * tankLitres)`
- `batteryPct = clamp((battMv - 3000) / 600 * 100, 0, 100)`
- `isOffline = now - state.updatedAt > 180000`

## 12. Security (database.rules.json)

- A signed-in user can read/write `/devices/{id}/**` only if `info/ownerUid === auth.uid`, with these exceptions:
  - `state`, `events`, `info/fw`, `info/model`: users read only; writable only by the device account.
  - `commands/{cmdId}`: user may create with `status == 'pending'`, `by == auth.uid`, `at == now` (server timestamp); only the device account may change `status`, `reason`, `doneAt`.
  - `claim/{uid}`: never readable; writable by that uid only inside a successful claim update.
  - `public`: readable by any signed-in user; `claimed` writable only at claim (true) / release (false).
- `/claimCodes/**`: no client access at all.
- `/users/{uid}`: readable by that uid; writable only to delete the whole node (account deletion) or to
  set/remove `devices/{deviceId}` links — a link `true` is allowed only if that user owns the device after the write.
- **Device accounts:** each controller signs in with a Firebase email/password account whose uid is `device_{deviceId}`
  (email `aqs-xxxxxx@devices.aquasense.invalid`). `tools/register-device.mjs` creates it with `firebase auth:import`
  (normal sign-up cannot choose the uid) and prints the `provision` line that stores the password on the controller.
  Rules allow that uid to write its own `state`, `events`, `config`, command status fields and `info/fw`/`info/model`.
- **Claiming (changed 2026-12-01: no server, works on the free Spark plan).** Each controller is registered with
  `node tools/register-device.mjs AQS-XXXXXX` → secret `/claimCodes/{id}` + `public {exists:true, claimed:false}`.
  The app first reads `public` (→ "not found" / "already registered"), then sends ONE multi-location update:
  `info/ownerUid = uid`, `info/name`, `info/tankLitres`, `info/claimedAt = now`, `claim/{uid} = typedCode`,
  `public/claimed = true`, `/users/{uid}/devices/{id} = true`. The rule on `info/ownerUid` accepts it only if the
  device had no owner, `/claimCodes/{id}` exists and `claim/{uid}` (new data) equals it; every other path in the
  update depends on that, so a wrong code fails the whole update (→ "Invalid code").
  **Release** (remove tank / delete account) is one update by the owner: clears `ownerUid`, `claimedAt`, the
  user's `claim/{uid}`, `schedules`, `events`, the user's link, and sets `public/claimed = false`; config stays.
  Limitation: rules cannot rate-limit guesses, so codes are 8 random characters (~10^13); a rate limit can come
  later with the VPS server. Tests: `rules-tests/claim.rules.test.mjs` (Database emulator).
- Validate types and ranges in rules for `config` and `schedules` as a second line of defence.

## 13. MockDeviceService (simulator, phase 1)

Must behave like the real controller so the UI can be built and demoed with no hardware:
- One demo device `AQS-DEMO01`, "Home tank", 1000 L, default config (start 30, stop 95, autoRefill true, minOff 180 s, maxRun 30 min, fullCm 25, emptyCm 150).
- Level drains ~1 % per 20 s when motor is off; fills ~1 % per 3 s when on (speed multiplier constant for demos).
- Implements the same state machine: STARTUP_DELAY 10 s → IDLE; start at ≤ startPct (when autoRefill) → RUNNING; stop at ≥ stopPct → RESTING (minOffSec, shortened ×10 in demo) → IDLE.
- `sendCommand` applies the same rejection rules as H4 and returns after 800 ms.
- Executes schedules using the device clock.
- Generates events for every transition.
- A hidden debug menu (long-press the app version in About) to trigger: fault LINK_LOST / SENSOR / MAX_RUN, node offline, device offline, low battery, level unknown.

## 14. Fake controller tool (`tools/fake-controller.ts`, phase 3)

Node script using `firebase-admin` (service account JSON path from env) that acts as a real controller for one `deviceId` against the real database: writes `state` every 5 s and on change, processes `commands` (same rules, sets status within 1 s), reads `config` and `schedules`, appends `events`. Same simulation logic as the mock (share code from `src/lib`). CLI flags: `--device AQS-XXXXXX --speed 10 --fault SENSOR`.

## 15. Non-functional requirements

- **Performance:** Home renders the first frame < 1.5 s after launch on a mid-range Android phone; tank animation at 60 fps.
- **Real-time:** state change visible in the app within 2 s of the controller writing it.
- **Offline:** app opens with last cached data and shows the offline banner; no crashes without network.
- **Android:** minimum Android 8.0 (API 26).
- **Languages:** English, Kannada, Hindi. All strings in i18n files; no hard-coded UI text.
- **Accessibility:** labels on all controls, minimum touch target 48 dp, text scales with system font size, colour is never the only signal.
- **Theme:** light and dark mode.
- **Privacy:** collect only phone/email, device data and push tokens. Provide a privacy-policy link in About.
- **Errors:** every network action shows a loading state and a human-readable error; never show raw Firebase errors.
- **Code quality:** ESLint + Prettier, strict TypeScript, unit tests (Jest) for `lib/level.ts`, `lib/validation.ts` and the mock state machine.

## 16. Delivery phases

| Phase | Scope | Done when |
|---|---|---|
| 1 | Project setup, theme, navigation, all screens with **MockDeviceService**, animated tank | All screens work on a phone via Expo Go with the simulator; debug menu triggers every state |
| 2 | Firebase init, login (Google / Apple + email), **FirebaseDeviceService**, offline detection | Same UI runs on real Firebase data; `EXPO_PUBLIC_USE_MOCK` switches back to mock |
| 3 | Add device (QR + rules-based claim), multiple devices, security rules, fake controller tool | A second account cannot read or control the first account's device; fake controller passes all H4 cases |
| 4 | (Firmware, done separately) Controller v1.1.0 syncs with Firebase | Real controller and fake controller behave identically in the app |
| 5 | Schedules screen + autoRefill + skipped-schedule history | Schedules created in the app run on the controller |
| 6 | Push notifications + VPS worker + notification settings | All five alert types arrive on a real phone |
| 7 | i18n (EN/KN/HI), icon and splash, empty/error states, accessibility pass, EAS preview APK + production AAB | Pilot APK installed on 5–10 homes |

## 17. Out of scope for v1
BLE Wi-Fi provisioning, local LAN control, shared family access, apartment multi-tank view, water consumption analytics in litres per day, payments, firmware OTA from the app, iOS release.

## 18. Glossary
- **Level %** — water level, 0 % = empty distance, 100 % = full distance.
- **Start / stop level** — controller starts the motor at or below start %, stops at or above stop %.
- **Rest time** — minimum OFF time between two motor starts, protects the motor.
- **Tank Node** — battery sensor unit on the tank. **Controller** — unit next to the pump.
- **Fault** — a safety stop; LINK_LOST and SENSOR clear automatically, MAX_RUN needs a user reset.
