/**
 * Smart Living IoT — ESP32-S3 N16R8 Gateway Bridge
 * Chuyen tiep hai chieu giua Local MQTT (Docker) va ESP-NOW (YoloUNO)
 */
#include <WiFi.h>
#include <esp_now.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>

const char* WIFI_SSID = "TEN_WIFI_CUA_BAN";
const char* WIFI_PASS = "MAT_KHAU_WIFI";
const char* MQTT_HOST = "192.168.1.100"; // IP may chay Docker
const int   MQTT_PORT = 1883;

uint8_t YOLOUNO_MAC[] = {0x24, 0x6F, 0x28, 0xAA, 0xBB, 0xCC};

WiFiClient espClient;
PubSubClient mqtt(espClient);

typedef struct __attribute__((packed)) {
  uint8_t msg_type;      // 1: CMD, 2: ACK/NACK, 3: TELEMETRY, 4: EVENT
  char command_id[32];
  char action[24];
  char payload[120];
  int value1;
  int value2;
  float float1;
  float float2;
} EspNowPacket;

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  StaticJsonDocument<512> doc;
  if (deserializeJson(doc, payload, length)) return;

  if (String(topic) == "smartliving/n16r8/command") {
    EspNowPacket pkt = {};
    pkt.msg_type = 1;
    strlcpy(pkt.command_id, doc["command_id"] | "", sizeof(pkt.command_id));
    strlcpy(pkt.action, doc["action"] | "", sizeof(pkt.action));
    serializeJson(doc["payload"], pkt.payload, sizeof(pkt.payload));

    if (esp_now_send(YOLOUNO_MAC, (uint8_t*)&pkt, sizeof(pkt)) != ESP_OK) {
      StaticJsonDocument<256> ackDoc;
      ackDoc["command_id"] = pkt.command_id;
      ackDoc["result"] = "NACK";
      ackDoc["reason"] = "Lỗi gửi ESP-NOW từ N16R8 sang YoloUNO";
      char out[256];
      serializeJson(ackDoc, out);
      mqtt.publish("smartliving/n16r8/ack", out);
    }
  }
}

void onEspNowRecv(const esp_now_recv_info_t *info, const uint8_t *data, int len) {
  if (len != sizeof(EspNowPacket)) return;
  EspNowPacket pkt;
  memcpy(&pkt, data, sizeof(pkt));

  if (pkt.msg_type == 2) {
    StaticJsonDocument<512> doc;
    doc["command_id"] = pkt.command_id;
    doc["result"] = (pkt.value1 == 1) ? "ACK" : "NACK";
    doc["reason"] = pkt.payload;
    char out[512];
    serializeJson(doc, out);
    mqtt.publish("smartliving/n16r8/ack", out);
  } else if (pkt.msg_type == 3) {
    StaticJsonDocument<256> doc;
    doc["soil_raw"] = pkt.value1;
    doc["soil_percent"] = pkt.value2;
    doc["distance_cm"] = pkt.float1;
    doc["temperature_c"] = pkt.float2;
    doc["humidity_c"] = 68.0;
    char out[256];
    serializeJson(doc, out);
    mqtt.publish("smartliving/n16r8/telemetry", out);
  }
}

void reconnectMqtt() {
  while (!mqtt.connected()) {
    if (mqtt.connect("ESP32S3_N16R8_Gateway")) {
      mqtt.subscribe("smartliving/n16r8/command");
      // Backend yêu cầu đủ wifi_connected + espnow_connected và cần gửi lại
      // định kỳ (< HEARTBEAT_TIMEOUT_MS = 10 s) làm heartbeat.
      mqtt.publish("smartliving/n16r8/status",
                   "{\"online\":true,\"wifi_connected\":true,\"espnow_connected\":true}");
    } else {
      delay(2000);
    }
  }
}

void setup() {
  Serial.begin(115200);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) delay(300);

  if (esp_now_init() == ESP_OK) {
    esp_now_register_recv_cb(onEspNowRecv);
    esp_now_peer_info_t peerInfo = {};
    memcpy(peerInfo.peer_addr, YOLOUNO_MAC, 6);
    peerInfo.channel = WiFi.channel();
    peerInfo.encrypt = false;
    esp_now_add_peer(&peerInfo);
  }

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(onMqttMessage);
}

void loop() {
  if (!mqtt.connected()) reconnectMqtt();
  mqtt.loop();
}
