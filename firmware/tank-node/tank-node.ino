/*
  ============================================================================
   AquaSense Tank Node  —  firmware v1.1.1
   QuantumClk Technologies
  ============================================================================
   Hardware : ESP32 (ESP32-WROOM / ESP32 Dev Module) + Ra-02 (SX1278) LoRa
              + AJ-SR04M waterproof ultrasonic sensor (mode 1, TRIG/ECHO)
   Partner  : AquaSense Motor Controller firmware v1.1.0 (protocol AQ1)

   NEW IN v1.1.1
   - Fewer "no echo" readings: waits until the echo line is idle, pauses 100 ms
     between pings and pings up to 6 times to get 3 good echoes (the AJ-SR04M
     misses pings when they come too fast or at 3.3 V). Log shows "echo 3/4".

   NEW IN v1.1.0 (production hardening)
   - Unique Tank Node ID made from the chip's MAC address (no more NODE_ID
     1001 on every unit). Printed at power-on: write it on the label.
   - Pairing request: for the first 10 reports after power-on the node sets
     FLAG_PAIRING. The controller only pairs while its pairing window is open
     ("pair" command or setup wizard), so it never grabs a neighbour's node.
   - Low-battery flag with hysteresis (low below 3.40 V, OK again above 3.50 V),
     so the controller does not get a flood of low/OK alerts.
   - No-ACK back-off: when the controller does not answer (power cut), the
     node waits 15 s, 30 s, 60 s ... up to 2 min (battery) instead of waking
     every 15 s for hours. While the motor is ON it keeps retrying every 15 s.
   - Long range within the legal limit: 10 dBm (India 433 MHz licence-exempt
     limit) with spreading factor 10, which gains back ~5 dB of range. To try
     more power on the bench, change LORA_TX_DBM (max 20). See firmware/README.md.
   - ACK wait time follows the spreading factor.
   - Battery mode runs the CPU at 80 MHz (less current while awake).

   HOW IT WORKS (one cycle per wake-up)
     1. Power the sensor (optional P-MOSFET), take the median of 3 readings,
        power the sensor off.
     2. Read battery voltage (optional divider).
     3. Send  AQ1,<nodeId>,<seq>,<distance_mm>,<batt_mV>,<flags>
     4. Wait for the controller's ACK  AK1,<nodeId>,<seq>,<motorOn>,<nextSec>
        (up to 3 attempts). nextSec = when the controller wants the next report.
     5. Wait (adapter) or deep sleep (battery) until the next report.

   WIRING (ESP32 dev board, default VSPI)
     Ra-02  SCK 18  MISO 19  MOSI 23  NSS 5  RST 14  DIO0 2
            3.3V with 100uF + 100nF at the module pins
     AJ-SR04M  VCC 3.3V (or via P-MOSFET)  TRIG 21  ECHO 22  GND
     Optional sensor power switch: P-MOSFET (e.g. AO3401), gate -> PIN_SENSOR_PWR,
               100k gate pull-up to 3.3V. GPIO LOW = sensor ON.
               REQUIRED for the battery product (the sensor drains a battery in weeks).
     Optional battery sense: battery+ -> 1M -> ADC pin -> 1M -> GND, 100nF ADC->GND
  ============================================================================
*/

#include <SPI.h>
#include <LoRa.h>
#include <esp_sleep.h>
#include <esp_task_wdt.h>

#define FW_VERSION       "1.1.1"

// ============================================================================
//  NODE IDENTITY
//  0 = automatic, made from the chip MAC (recommended). Any other number
//  overrides it (only for replacing a node while keeping the old ID).
// ============================================================================
#define NODE_ID_OVERRIDE 0

// ============================================================================
//  POWER / TIMING
// ============================================================================
#define FAST_TEST        0      // 1 = short intervals for bench testing only

// 1 = node runs from a 5V adapter: reports every 5 s all the time.
// 0 = node runs from a battery: reports every 5 min when idle (deep sleep);
//     the controller still speeds it up while filling / confirming / in setup.
#define MAINS_POWERED    1

#if FAST_TEST
  #define REPORT_MOTOR_ON_SEC   5
  #define REPORT_MOTOR_OFF_SEC  20
  #define REPORT_NO_ACK_SEC     5
  #define NO_ACK_MAX_SEC        10
#else
  #define REPORT_MOTOR_ON_SEC   15     // must be well below controller linktimeout (60 s)
  #if MAINS_POWERED
    #define REPORT_MOTOR_OFF_SEC 5     // real-time: power is free on an adapter
    #define NO_ACK_MAX_SEC       30
  #else
    #define REPORT_MOTOR_OFF_SEC 300   // 5 min when idle, saves battery
    #define NO_ACK_MAX_SEC       120   // controller silent (power cut): back off to 2 min
  #endif
  #define REPORT_NO_ACK_SEC     15
#endif

#define TX_ATTEMPTS         3
#define SENSOR_WARMUP_MS    200        // measure on your unit; use the shortest stable value
#define PING_GAP_MS         100        // pause between pings (AJ-SR04M needs >= 60 ms; 100 is safe)
#define MAX_PINGS           6          // ping up to this many times to get 3 good echoes
#define PAIRING_REPORTS     10         // reports after power-on that carry FLAG_PAIRING

// ============================================================================
//  HARDWARE
// ============================================================================
#define PIN_LORA_SS      5
#define PIN_LORA_RST     14
#define PIN_LORA_DIO0    2
#define PIN_TRIG         21
#define PIN_ECHO         22
#define PIN_SENSOR_PWR   -1     // P-MOSFET gate pin, -1 if sensor is always powered
#define PIN_BATT_ADC     -1     // ADC1 pin with 1M/1M divider, -1 if not fitted
#define BATT_DIVIDER     2.0f

// ============================================================================
//  RADIO (must match the controller exactly)
// ============================================================================
#define LORA_FREQ_HZ     433E6
#define LORA_SYNC_WORD   0xF3
#define LORA_SF          10         // 10 = long range (~5 dB more than SF8). Same on both boards.
#define LORA_BW_HZ       125E3
#define LORA_CR_DENOM    5
// India 433.05-434.79 MHz licence-exempt limit: 10 mW e.r.p. (= 10 dBm).
// 10 = legal for products you sell. The Ra-02 can do up to 20 (bench only:
// above the limit, not allowed in sold units).
#define LORA_TX_DBM      10

// The ACK takes longer to arrive at a higher spreading factor
#if LORA_SF >= 10
  #define ACK_TIMEOUT_MS  1500
#elif LORA_SF == 9
  #define ACK_TIMEOUT_MS  1000
#else
  #define ACK_TIMEOUT_MS  700
#endif

// Flags sent to the controller
#define FLAG_NO_ECHO     0x01
#define FLAG_LOW_BATT    0x02
#define FLAG_PAIRING     0x04
#define LOW_BATT_MV      3400       // flag set below this
#define BATT_OK_MV       3500       // flag cleared above this (hysteresis)

// ============================================================================
//  STATE KEPT ACROSS DEEP SLEEP (RTC memory)
// ============================================================================
RTC_DATA_ATTR uint32_t seq          = 0;
RTC_DATA_ATTR bool     motorOn      = false;
RTC_DATA_ATTR bool     lastAckOk    = false;
RTC_DATA_ATTR uint32_t ackMissTotal = 0;
RTC_DATA_ATTR uint16_t missStreak   = 0;   // consecutive cycles without ACK
RTC_DATA_ATTR uint8_t  pairLeft     = 0;   // reports left that carry FLAG_PAIRING
RTC_DATA_ATTR bool     battLow      = false;

uint32_t NODE_ID = 0;
bool radioReady = false;

// ============================================================================
//  IDENTITY
// ============================================================================
// Last 3 bytes of the MAC: unique per chip, at most 8 digits (fits a label and
// stays exact in the controller's maths).
uint32_t makeNodeId() {
  if (NODE_ID_OVERRIDE) return NODE_ID_OVERRIDE;
  uint64_t mac = ESP.getEfuseMac();
  uint32_t id = (uint32_t)((mac >> 24) & 0xFFFFFF);
  return id ? id : 1;
}

// ============================================================================
//  SENSOR
// ============================================================================
void sensorPower(bool on) {
  if (PIN_SENSOR_PWR < 0) return;
  pinMode(PIN_SENSOR_PWR, OUTPUT);
  digitalWrite(PIN_SENSOR_PWR, on ? LOW : HIGH);   // P-MOSFET: LOW = ON
}

// Echoes from the last measurement (shown in the serial log)
uint8_t lastEchoes = 0, lastPings = 0;

float readDistanceOnce() {
  // The echo line must be idle (LOW) before a new ping, otherwise the AJ-SR04M
  // is still busy with the previous one and the ping is lost.
  unsigned long idleStart = millis();
  while (digitalRead(PIN_ECHO) == HIGH && millis() - idleStart < 60) delay(1);

  digitalWrite(PIN_TRIG, LOW);
  delayMicroseconds(5);
  digitalWrite(PIN_TRIG, HIGH);
  delayMicroseconds(20);                            // AJ-SR04M accepts >= 10 us
  digitalWrite(PIN_TRIG, LOW);
  unsigned long us = pulseIn(PIN_ECHO, HIGH, 50000UL);  // 50 ms timeout (~8 m)
  if (us == 0) return -1.0f;
  float cm = us * 0.0343f / 2.0f;
  if (cm < 2.0f || cm > 800.0f) return -1.0f;       // impossible values = lost echo
  return cm;
}

// Median of up to 3 good echoes. The AJ-SR04M often misses a ping when pinged
// too quickly (or when run at 3.3 V), so ping up to MAX_PINGS times with a
// PING_GAP_MS pause and stop as soon as 3 echoes came back. -1 = no echo at all.
float measureDistance() {
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  sensorPower(true);
  if (PIN_SENSOR_PWR >= 0) delay(SENSOR_WARMUP_MS);   // only needed when power is switched

  float v[3];
  int n = 0;
  uint8_t pings = 0;
  while (n < 3 && pings < MAX_PINGS) {
    if (pings > 0) delay(PING_GAP_MS);              // let echoes die out and the sensor recover
    float d = readDistanceOnce();
    pings++;
    if (d > 0) v[n++] = d;
    esp_task_wdt_reset();
  }
  sensorPower(false);
  lastEchoes = n;
  lastPings = pings;

  if (n == 0) return -1.0f;
  if (n == 1) return v[0];
  if (n == 2) return (v[0] + v[1]) / 2.0f;
  if (v[0] > v[1]) { float t = v[0]; v[0] = v[1]; v[1] = t; }
  if (v[1] > v[2]) { float t = v[1]; v[1] = v[2]; v[2] = t; }
  if (v[0] > v[1]) { float t = v[0]; v[0] = v[1]; v[1] = t; }
  return v[1];
}

uint16_t readBatteryMv() {
  if (PIN_BATT_ADC < 0) return 0;                   // 0 = no battery circuit fitted
  uint32_t sum = 0;
  for (int i = 0; i < 8; i++) sum += analogReadMilliVolts(PIN_BATT_ADC);
  return (uint16_t)((sum / 8) * BATT_DIVIDER);
}

// ============================================================================
//  RADIO
// ============================================================================
bool radioInit() {
  LoRa.setPins(PIN_LORA_SS, PIN_LORA_RST, PIN_LORA_DIO0);
  if (!LoRa.begin(LORA_FREQ_HZ)) return false;
  LoRa.setSyncWord(LORA_SYNC_WORD);
  LoRa.setSpreadingFactor(LORA_SF);
  LoRa.setSignalBandwidth(LORA_BW_HZ);
  LoRa.setCodingRate4(LORA_CR_DENOM);
  LoRa.setTxPower(LORA_TX_DBM);
  LoRa.enableCrc();
  return true;
}

#define REG_SYNC_WORD 0x39
uint8_t readLoraReg(uint8_t addr) {             // radio health check
  SPI.beginTransaction(SPISettings(8E6, MSBFIRST, SPI_MODE0));
  digitalWrite(PIN_LORA_SS, LOW);
  SPI.transfer(addr & 0x7F);
  uint8_t v = SPI.transfer(0x00);
  digitalWrite(PIN_LORA_SS, HIGH);
  SPI.endTransaction();
  return v;
}

// Waits for AK1,<node>,<seq>,<motor>[,<nextSec>]. Returns true and sets
// motorState (and nextSec, 0 if the controller did not send one) on match.
bool waitForAck(uint32_t expectSeq, bool &motorState, uint16_t &nextSec) {
  unsigned long start = millis();
  while (millis() - start < ACK_TIMEOUT_MS) {
    int size = LoRa.parsePacket();
    if (size) {
      char buf[48];
      int n = 0;
      while (LoRa.available() && n < (int)sizeof(buf) - 1) buf[n++] = (char)LoRa.read();
      while (LoRa.available()) LoRa.read();
      buf[n] = '\0';

      unsigned long node, s;
      int motor;
      unsigned int next = 0;
      int got = sscanf(buf, "AK1,%lu,%lu,%d,%u", &node, &s, &motor, &next);
      if (got >= 3 && node == NODE_ID && s == expectSeq) {
        motorState = (motor == 1);
        nextSec = (got == 4 && next >= 1 && next <= 600) ? (uint16_t)next : 0;
        return true;
      }
    }
    delay(2);
  }
  return false;
}

// ============================================================================
//  WAITING BETWEEN REPORTS
//  Battery (MAINS_POWERED 0): deep sleep, the chip reboots on every wake-up.
//  Adapter (MAINS_POWERED 1): stays awake, no reboots, continuous readings.
// ============================================================================
void goToSleep(uint32_t seconds) {
  if (radioReady) LoRa.sleep();
  Serial.printf("[SLEEP] %lu s\n", (unsigned long)seconds);
  Serial.flush();
  esp_sleep_enable_timer_wakeup((uint64_t)seconds * 1000000ULL);
  esp_deep_sleep_start();
}

void waitAwake(uint32_t seconds) {
  unsigned long start = millis();
  while (millis() - start < seconds * 1000UL) {
    esp_task_wdt_reset();
    delay(50);
  }
}

void watchdogInit() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t wdt = { .timeout_ms = 10000, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdt);
#else
  esp_task_wdt_init(10, true);
#endif
  esp_task_wdt_add(NULL);
}

// No ACK: 15 s, 30 s, 60 s ... up to NO_ACK_MAX_SEC. While the motor was last
// known to be ON, keep the short interval (the controller needs readings).
uint32_t noAckSec() {
  if (motorOn) return REPORT_NO_ACK_SEC;
  uint32_t s = REPORT_NO_ACK_SEC;
  for (uint16_t i = 1; i < missStreak && s < NO_ACK_MAX_SEC; i++) s *= 2;
  return s > NO_ACK_MAX_SEC ? NO_ACK_MAX_SEC : s;
}

// ============================================================================
//  ONE REPORT CYCLE - returns seconds until the next report
// ============================================================================
uint32_t doCycle() {
  seq++;

  // ---- Measure ----
  float distCm = measureDistance();
  uint16_t battMv = readBatteryMv();
  if (battMv > 0) {                                 // hysteresis: no low/OK flapping
    if (battMv < LOW_BATT_MV) battLow = true;
    else if (battMv > BATT_OK_MV) battLow = false;
  }
  uint8_t flags = 0;
  if (distCm < 0) flags |= FLAG_NO_ECHO;
  if (battLow) flags |= FLAG_LOW_BATT;
  if (pairLeft > 0) { flags |= FLAG_PAIRING; pairLeft--; }
  int distMm = distCm < 0 ? -1 : (int)(distCm * 10.0f + 0.5f);

  esp_task_wdt_reset();

  // ---- Radio (re-initialise if needed or if noise reset it) ----
  if (radioReady && readLoraReg(REG_SYNC_WORD) != LORA_SYNC_WORD) {
    Serial.println("[RADIO] Registers lost - re-initialising");
    radioReady = false;
  }
  if (!radioReady) {
    radioReady = radioInit();
    if (!radioReady) {
      Serial.println("[RADIO] Init failed");
      lastAckOk = false;
      missStreak++;
      return noAckSec();
    }
  }

  char payload[64];
  snprintf(payload, sizeof(payload), "AQ1,%lu,%lu,%d,%u,%u",
           (unsigned long)NODE_ID, (unsigned long)seq, distMm, battMv, flags);

  bool acked = false;
  bool motorState = motorOn;
  uint16_t ctrlNextSec = 0;
  for (int attempt = 1; attempt <= TX_ATTEMPTS && !acked; attempt++) {
    LoRa.beginPacket();
    LoRa.print(payload);
    LoRa.endPacket();
    acked = waitForAck(seq, motorState, ctrlNextSec);
    if (!acked && attempt < TX_ATTEMPTS) delay(random(100, 400));   // random back-off
    esp_task_wdt_reset();
  }

  if (acked) {
    motorOn = motorState;
    lastAckOk = true;
    missStreak = 0;
  } else {
    lastAckOk = false;
    ackMissTotal++;
    if (missStreak < 1000) missStreak++;
  }

  Serial.printf("[TX #%lu] dist %s%.1f cm (echo %u/%u) | %s | motor %s | batt %u mV%s%s | ack misses %lu\n",
                (unsigned long)seq, distCm < 0 ? "NO ECHO " : "", distCm < 0 ? 0.0f : distCm,
                lastEchoes, lastPings,
                acked ? "ACK OK" : "NO ACK", motorOn ? "ON" : "OFF", battMv,
                battLow ? " LOW" : "", (flags & FLAG_PAIRING) ? " | PAIRING" : "",
                (unsigned long)ackMissTotal);

  // ---- Choose next report ----
  uint32_t nextSec;
  if (!acked)            nextSec = noAckSec();
  else if (ctrlNextSec)  nextSec = ctrlNextSec;          // controller decides (near full = 3 s)
  else if (motorOn)      nextSec = REPORT_MOTOR_ON_SEC;
  else                   nextSec = REPORT_MOTOR_OFF_SEC;
#if MAINS_POWERED && !FAST_TEST
  if (acked && nextSec > REPORT_MOTOR_OFF_SEC) nextSec = REPORT_MOTOR_OFF_SEC;  // never slower than 5 s on an adapter
#endif
  return nextSec;
}

// ============================================================================
//  SETUP / LOOP
// ============================================================================
void setup() {
#if !MAINS_POWERED
  setCpuFrequencyMhz(80);          // battery: less current while awake (LoRa SPI is fine at 80 MHz)
#endif
  Serial.begin(115200);
  delay(50);
  watchdogInit();
  NODE_ID = makeNodeId();

  bool coldBoot = esp_sleep_get_wakeup_cause() != ESP_SLEEP_WAKEUP_TIMER;
  if (coldBoot) {
    pairLeft = PAIRING_REPORTS;    // power-on = "I want to pair" for the next few reports
    missStreak = 0;
    Serial.printf("\n=== AquaSense Tank Node  fw %s  (reset reason %d)  %s ===\n",
                  FW_VERSION, (int)esp_reset_reason(),
                  MAINS_POWERED ? "ADAPTER MODE: continuous readings" : "BATTERY MODE: deep sleep");
    Serial.printf("=== Tank Node ID: %lu   (write this on the label) ===\n", (unsigned long)NODE_ID);
  }

#if !MAINS_POWERED
  goToSleep(doCycle());            // battery: one report per wake-up, then deep sleep
#endif
}

void loop() {
  // Adapter mode only (battery mode deep-sleeps at the end of setup)
  uint32_t next = doCycle();
  waitAwake(next);
}
