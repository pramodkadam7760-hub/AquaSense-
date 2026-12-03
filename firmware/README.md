# AquaSense firmware

Two boards talk over LoRa (433 MHz) using protocol **AQ1**:

| Board | Folder | Version | Job |
|---|---|---|---|
| Motor Controller | `controller/controller.ino` | 1.1.1 | Next to the pump. Converts distance to level %, switches the relay, applies all protections. |
| Tank Node | `tank-node/tank-node.ino` | 1.1.1 | On the tank lid. Measures the distance, sends it, sleeps. |

Build with Arduino IDE / `arduino-cli`. Board: **ESP32 Dev Module** (classic ESP32 / ESP32-WROOM, core `esp32:esp32` 3.x). Library: **LoRa** by Sandeep Mistry.

```bash
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/controller
arduino-cli compile --fqbn esp32:esp32:esp32 firmware/tank-node
```

---

## 1. Installing a new set (pairing)

The controller no longer pairs with the first node it hears. That node could be a neighbour's tank.

1. Power the controller and open Serial at 115200 baud, with line ending **Newline**.
2. Type `setup`. Step 1 is pairing:
   - type `scan`, then **switch the Tank Node OFF and ON**. For the first 10 reports after power-on the node asks to pair (`FLAG_PAIRING`), and the controller takes it;
   - or type the **Tank Node ID** printed on its label, for example `4821377`.
3. Check that the ID the controller prints matches the label. Then finish steps 2–7: empty, full, start, stop, fill time and rest.

To pair a different node later, use `pair` and power-cycle the node, or use `pair <id>`. Type `unpair` to forget the node.

**Tank Node ID:** the node makes its ID from its chip MAC address and prints it at power-on:
`=== Tank Node ID: 4821377 (write this on the label) ===`. Print it on the node label and in the box's QR code.

**Updating from v1.0.x:** controller settings and calibration are kept and migrated, with auto refill ON. Nodes flashed with v1.1.0
get a **new ID**, so pair once more after updating. A v1.1.0 controller still works with an old v1.0.x node:
`pair 1001`.

---

## 2. Radio: long range within the legal limit

**Default on both boards: 10 dBm, spreading factor 10 (SF10), 125 kHz, 433 MHz.**

| Setting | Link budget vs. the old bench setup (17 dBm, SF8) | Legal in India (433 MHz) |
|---|---|---|
| 17 dBm, SF8 (old bench) | 0 dB | no (50 mW, limit is 10 mW) |
| 10 dBm, SF8 | −7 dB (about half the range) | yes |
| **10 dBm, SF10 (default)** | **−2 dB (almost the same range)** | **yes** |
| 10 dBm, SF10 + a good antenna | **+1 to +5 dB (more range than before)** | yes |
| 20 dBm, SF10 (`LORA_TX_DBM 20`) | +8 dB | no: bench only, never in sold units |

- **Why 10 dBm:** India's licence-exempt band 433.05–434.79 MHz allows **10 mW e.r.p.** (10 dBm). Products sold with a
  radio need WPC/ETA compliance, so sold units must stay at 10.
- **Why SF10:** each step up in spreading factor makes a message slower to send but easier to hear: +2.5 dB per step,
  so SF8 → SF10 gains about 5 dB. A report then takes about 0.4 s on air instead of 0.1 s. That's no problem at our
  report rates, and the node's ACK wait is adjusted automatically. The node stays awake a little longer per report,
  which only matters on battery.
- **Both boards must use the same `LORA_SF`**, otherwise they cannot hear each other.

### Antenna inside a 3D-printed box
A plastic box is fine. PLA, PETG and ABS let 433 MHz through almost unchanged. **Metal** is what blocks radio. What
matters is how the antenna sits inside the box:

1. **Use a straight antenna, not the coiled spring** that comes with the Ra-02. This is the biggest single gain, often more than the 7 dB.
   - Simplest: a **16.5 cm straight wire** (¼ wave at 433 MHz) soldered to the antenna pad.
   - Or: a 433 MHz **FPC/PCB antenna** stuck to the inside wall.
   - Or: an **SMA bulkhead** in the box wall with a 2–3 dBi whip outside. This gives the best range, and the box stays sealed.
2. **Keep it vertical, and the same way on both boards.** If one antenna is vertical and the other horizontal, you lose a lot of signal.
3. **Keep the antenna 2 cm or more from** the ESP32 board, the battery, wires and the sensor cable. Run it up the inside of
   the box, at the top.
4. **Placement:**
   - **Tank Node:** mount the box so the antenna sits **above the top of the tank**. Water and concrete absorb the signal.
   - **Controller:** pump rooms are concrete. Put the box near a door or window, or bring an SMA cable and antenna outside.
5. **Avoid in the print:** carbon-fibre or metal-filled filaments, metal screws or a metal plate next to the antenna, and
   a metal mounting bracket behind the box.

**Check the link** with `status` on the controller.
- **At SF10:** RSSI down to about −120 dBm still works; SNR above −10 dB is comfortable.
- **If SNR sits around −15 dB or packets get lost:** fix the antenna and placement first. If that isn't enough, try `LORA_SF 11` on both boards.

### Even longer range (next hardware revision)
The **865–867 MHz** band allows much more power (up to 1 W; check the current WPC notification). It needs 868 MHz SX1276
modules (e.g. Ra-01H / RFM95W-868) and `LORA_FREQ_HZ 865.5E6`.

---

## 3. Production checklist

### Firmware settings per product
| Setting | Adapter-powered node | Battery node |
|---|---|---|
| `MAINS_POWERED` (node) | `1` (reports every 5 s) | `0` (5 min when idle, fast while filling) |
| `FAST_TEST` (node) | `0` | `0` |
| `PIN_SENSOR_PWR` (node) | `-1` is fine | **required** (P-MOSFET); the AJ-SR04M drains a battery in weeks |
| `PIN_BATT_ADC` (node) | `-1` | set it, with a 1 M / 1 M divider |
| `RELAY_ACTIVE_LOW` (controller) | match your relay board | — |

- Set **Tools → Core Debug Level: None** for release builds.
- Later, for **flash encryption + secure boot**, the firmware can't be copied off a sold unit. Do this together with OTA
  updates in the Wi-Fi stage.

### Battery node (rough numbers)
Each report (SF10) keeps the node awake for about 1.5 s at about 50–100 mA, so about 0.04 mAh. At one report every 5 min, that's about 12 mAh per day, plus sleep
current. A 2500 mAh 18650 then lasts **many months**, but only on a bare ESP32-WROOM module with a low-Iq 3.3 V LDO
(e.g. HT7333 / ME6211). ESP32 dev boards (USB chip + AMS1117) draw milliamps in sleep and will not last.

The low-battery alert is set at **3.40 V** and clears again at 3.50 V. That's near the end for a Li-ion cell behind an LDO, so the alert
leaves time to recharge.

### Controller hardware
- **Motors of 1 HP or more:** let the relay drive a **contactor** coil. The cheap "30 A" relay modules don't survive motor inrush for long.
- Put an RC snubber or MOV across the contactor coil. Use an isolated 5 V supply for the ESP32 and 100 µF + 100 nF at the Ra-02.
- Add a fuse or MCB on the motor line, and use an IP54 or better enclosure. Keep the antenna outside metal enclosures.

### Factory test (each unit)
1. Flash, then read the Tank Node ID from Serial and print the label.
2. Pair it with a test controller and check that `status` shows RSSI and SNR.
3. Point the sensor at a wall at a known distance: the reading should be within ±2 cm.
4. Controller: run `on`, check the relay clicks and the lamp lights, then run `off`. Pull the node's power with the motor on: the motor must stop within
   60 s (LINK_LOST).

---

## 4. Protocol AQ1

```
Node → Controller   AQ1,<nodeId>,<seq>,<distance_mm>,<batt_mV>,<flags>
Controller → Node   AK1,<nodeId>,<seq>,<motorOn 0/1>,<nextReportSec>
```

| Field | Meaning |
|---|---|
| `distance_mm` | median of 3 readings, `-1` = no echo |
| `batt_mV` | `0` = no battery circuit fitted |
| `flags` | `0x01` no echo · `0x02` battery low · `0x04` pairing request (first 10 reports after power-on) |
| `nextReportSec` | when the controller wants the next report: 3 s (setup / confirming / near full), 10 s (filling), 0 = node default |

The node retries 3 times per report. Without an answer, it waits 15 → 30 → 60 s, up to 2 min (battery), so a power cut at the
controller does not drain the node. While the motor is ON, it keeps retrying every 15 s.

The messages are plain text. Max run time and no-flow protection still stop the pump if someone sends fake readings. A signed message
using a key exchanged at pairing is planned for a later version.

---

## 5. How the controller decides (matches the app)

States: `SETUP → STARTUP_DELAY → IDLE → RUNNING → RESTING → IDLE`, with `FAULT` for LINK_LOST, SENSOR, MAX_RUN and NO_FLOW.

- **Auto start:** 2 low readings in a row at or below START, when auto refill is on.
- **Stop:** 2 readings in a row at or above STOP. It stops at once if water reaches the sensor's 20 cm blind zone.
- **Manual / app start** (`on`) returns the same reasons the app shows: `tank_full`, `resting`, `fault`, `node_offline`,
  `level_unknown`, `already_running`, `startup_delay`, `not_configured`. If the node is asleep (battery mode) the start
  is **pending**: it begins at the node's next report, which checks the level again. It's cancelled after 11 min.
- **Faults:**
  - **LINK_LOST** clears when the node is heard again. **SENSOR** clears after 3 good readings.
  - **NO_FLOW** retries every 30 min, 3 times, then latches.
  - **MAX_RUN** latches. A latched fault survives a power cut and needs `reset`.
- **After a power cut:** waits `restore` seconds (default 60). It resumes an interrupted fill if the tank is still below STOP.

### Phone setup (controller v1.2.0)

At the factory or on the bench, flash the controller, read the sensor ID from the tank node's
Serial output, and pair by exact ID (`pair <sensor ID>`). Verify that the expected sensor reports
and leave the controller uncommissioned. For each kit:

1. Assign a unique controller ID (`AQS-` followed by six hex characters) and register it with
   `tools/register-device.mjs` in the intended Firebase project. Put the controller ID and claim
   code in the label QR so **Add Device** can claim it.
2. Generate a separate per-device hotspot password (`openssl rand -hex 8`). In the controller's
   Serial console, run `provision AQS-0A1B2C <hotspot password>` using the actual assigned ID.
   Print the setup password on the same controller label. Do not reuse the claim code as this password.
3. On the customer's phone, scan the label in AquaSense. Join `AquaSense-0A1B2C` using the setup
   password and open `http://192.168.4.1` in the browser (or tap **Open controller setup** in the app).
   Enter the name and password of the home 2.4 GHz network. The page tests the Wi-Fi connection
   before storing the credentials.
4. On the same page, confirm the factory-paired sensor is reporting, enter the empty/full distances
   and estimated fill time, and save. Automatic refill is opt-in. Close the hotspot, reconnect the
   phone to home Wi-Fi, and return to the app. The hotspot also times out after 15 minutes.

To change routers, power-cycle the controller when the pump is off and open the setup page again
from **More → Connect to Wi-Fi**. A Wi-Fi change does not overwrite calibration. Tank control does
not depend on Wi-Fi. The ESP32 setup page currently uses English. Before installing on a live pump,
bench-test joining, wrong passwords, sensor loss, calibration, automatic refill and a reboot.

Still to come: Firebase sync with the app (home Wi-Fi connection alone does not enable remote
control), fill schedules and pause windows, and OTA updates.

---

## 6. Troubleshooting

### Readings show `-0.1 cm` / `NO ECHO` (often every other reading)
`-0.1 cm` means **no echo** came back (the node sends `-1`). Since v1.1.1:
- The node pings up to 6 times and needs 3 good echoes. Its log shows `echo 3/4`.
- The controller keeps the last good level through single misses. The level only shows as "unknown" after 3 misses in a row,
  and a running motor then stops with a SENSOR fault.

If the node log still shows `echo 0/6` often, check the hardware:
1. **Power the AJ-SR04M from 5 V** (the ESP32 board's VIN/5V pin), not 3.3 V. It's specified for 3.0–5.5 V, but at
   3.3 V the echo is weak and pings get lost. **At 5 V its ECHO output is 5 V**, so add a divider before the ESP32:
   ECHO → 1 kΩ → GPIO22, with 2 kΩ from GPIO22 to GND.
2. **Mode 1 (TRIG/ECHO):** the mode resistor R19 must be **not fitted** (open).
3. **Give it a clear view:** point the sensor straight down, with nothing inside its cone. Keep at least 25 cm to the water, and
   stay away from the inlet stream, walls and ladder. On the bench, a small bucket or a hand too close gives multiple echoes.
4. **Cable:** use the sensor's own cable, and don't extend TRIG/ECHO beside mains wires.

### Controller resets when the relay switches (reset reason 9 = brownout, or 1)
The relay coil and the motor's switching spike pull the supply down, or the spark couples noise into the ESP32. Since
v1.1.1, a reset **within 30 s of a motor start** resumes the fill in about 5 s instead of waiting the 60 s restore delay. After 3 in a
row, the controller stops with a **POWER** fault (type `reset` after fixing the cause), so the motor is never switched on and off in a loop.
A real power cut still waits the full delay, which protects the motor.

**Fix the cause:**
1. **Supply:** use a 5 V **≥ 1 A** adapter or HLK-PM01-type module, and put **470–1000 µF** across 5 V/GND at the ESP32 board.
2. **Separate the relay supply:** on optocoupler relay modules, remove the JD-VCC jumper and power the relay coil from 5 V
   directly, keeping the ESP32 3.3 V only for the IN signal. Never power the relay coil from the ESP32's 3.3 V pin.
3. **Suppress the spark:** put an **RC snubber** (100 Ω + 100 nF X2 class) or a **MOV** across the relay contacts or the motor. For motors
   of 1 HP or more, drive a **contactor** and put the snubber across its coil.
4. **Layout:** keep mains and motor wires away from the ESP32 and the antenna, and use a short, thick GND.

Check the boot line `[BOOT] Reset reason N`: **9 = brownout** (fix the supply, points 1–2), **1 = power-on** (the supply
collapsed completely), **4/5/6 = panic or watchdog** (noise, points 3–4).
