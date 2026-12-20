// Smart Living IoT - giao diện WebServer trên N16R8.
// Giao thức WebSocket (xem src/task_handler.cpp):
//  -> {page:"get_config"}
//  -> {page:"cmd", value:{action, arg}}
//  -> {page:"device_config", value:{light_mode, light_on, light_off, watering_mode, feed_mode}}
//  -> {page:"setting", value:{ssid, password, token, server, port}}
//  -> {page:"reset_factory"}
//  <- state | event | cmd_pending | cmd_result | device_config | config | setting_saved
// Mọi trạng thái hiển thị lấy từ YoloUNO (qua gateway), không tự đoán trên trình duyệt.

const TZ_OFFSET_S = 7 * 3600;
const DAY_NAMES = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"]; // bit0 = Chủ nhật

const ACTION_VI = {
  light_set: "Bật/tắt đèn",
  light_toggle: "Đảo đèn",
  light_mode: "Chế độ đèn",
  water_now: "Tưới ngay",
  pump_stop: "Dừng bơm",
  water_mode: "Chế độ tưới",
  feed_now: "Cho ăn ngay",
  feed_mode: "Chế độ cho ăn",
  door_open: "Mở cửa",
  door_close: "Đóng cửa",
  clear_alert: "Xóa cảnh báo",
  config: "Lưu cấu hình",
};

let ws = null;
let settingsFilled = false;
let schedDirty = false;
let lastState = null;
const logItems = [];

const $ = (id) => document.getElementById(id);

// ------------------------------ WebSocket ------------------------------
function connect() {
  ws = new WebSocket(`ws://${location.hostname}/ws`);
  ws.onopen = () => {
    setDot("dot-ws", true);
    send({ page: "get_config" });
  };
  ws.onclose = () => {
    setDot("dot-ws", false);
    setDot("dot-now", false);
    setTimeout(connect, 2000);
  };
  ws.onmessage = (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch (e) {
      return;
    }
    handle(msg);
  };
}

function send(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  toast("Mất kết nối tới N16R8", "fail");
  return false;
}

function cmd(action, arg) {
  const value = { action };
  if (arg !== undefined) value.arg = arg;
  send({ page: "cmd", value });
}
window.cmd = cmd;

function handle(msg) {
  switch (msg.page) {
    case "config":
      if (msg.value.settings) fillSettings(msg.value.settings);
      if (msg.value.state) renderState(msg.value.state);
      if (msg.value.device) fillDevice(msg.value.device);
      if (Array.isArray(msg.value.log)) renderServerLog(msg.value.log);
      break;
    case "state":
      renderState(msg.value);
      break;
    case "device_config":
      fillDevice(msg.value);
      break;
    case "event":
      onEvent(msg.value);
      break;
    case "cmd_pending":
      toast(`Đang xử lý: ${actionVi(msg.value.action)}...`, "pending");
      break;
    case "cmd_result": {
      const v = msg.value || {};
      const ok = v.result === "success";
      toast(`${actionVi(v.action)}: ${ok ? "thành công" : "thất bại - " + (v.reason || "")}`, ok ? "ok" : "fail");
      if (v.action === "config" && ok) schedDirty = false;
      break;
    }
    case "setting_saved":
      toast("Đã lưu cấu hình mạng, N16R8 đang khởi động lại...", "ok");
      break;
  }
}

// ------------------------------- Hiển thị ------------------------------
function actionVi(a) {
  return ACTION_VI[a] || a || "Lệnh";
}

function setDot(id, on) {
  const el = $(id);
  if (el) el.classList.toggle("on", !!on);
}

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

function tile(id, text, cls) {
  const el = $(id);
  if (!el) return;
  el.textContent = text;
  const t = el.closest(".tile");
  t.classList.remove("on", "good", "bad");
  if (cls) t.classList.add(cls);
}

function fmtTime(epoch) {
  if (!epoch) return "--";
  const d = new Date((epoch + TZ_OFFSET_S) * 1000);
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())} ${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}`;
}

function modeVi(m) {
  return m === "auto" ? "AUTO" : m === "schedule" ? "THEO LỊCH" : "MANUAL";
}

function renderState(s) {
  lastState = s;
  setDot("dot-now", s.espnow);
  setDot("dot-wifi", s.wifi);
  setDot("dot-core", s.coreiot);

  const has = s.has_state && s.espnow;
  $("offline-note").textContent = !s.espnow
    ? "Mất kết nối ESP-NOW với YoloUNO, dữ liệu dưới đây có thể đã cũ."
    : s.has_state
      ? ""
      : "Đang chờ dữ liệu từ YoloUNO...";
  if (!s.has_state) return;

  const light = !!s.light_state;
  tile("t-light", light ? "ON" : "OFF", light ? "on" : null);
  setText("t-light-mode", modeVi(s.light_mode));

  const open = s.door_state === "open";
  tile("t-door", open ? "MỞ" : "ĐÓNG", open ? "on" : "good");
  setText("t-door-sub", s.lockout ? "Keypad đang khóa tạm" : open ? `Tự đóng sau ${s.door_close_in_s}s` : "");

  if (s.soil_valid) {
    tile("t-soil", `${s.soil_percent}%`, s.soil_dry ? "bad" : "good");
    setText("t-soil-sub", `ADC ${s.soil_raw} · ${s.soil_dry ? "đất khô" : "đủ ẩm"}`);
  } else {
    tile("t-soil", "LỖI", "bad");
    setText("t-soil-sub", "Cảm biến không hợp lệ");
  }

  tile("t-pump", s.pump_state ? "ON" : "OFF", s.pump_state ? "on" : null);
  setText("t-pump-sub", `${modeVi(s.watering_mode)} · hôm nay ${s.water_today_s}s`);

  setText("t-temp", s.temperature_c !== undefined ? `${s.temperature_c.toFixed(1)}°C` : "--");
  setText("t-humi", s.humidity !== undefined ? `${Math.round(s.humidity)}%` : "--");

  tile("t-visitor", s.visitor_alert ? "CÓ VẬT" : "Trống", s.visitor_alert ? "bad" : "good");
  setText("t-dist", s.distance_cm !== undefined ? `${s.distance_cm} cm` : "Không đo được");

  tile("t-feed", s.feeder_state ? "ĐANG XẢ" : `${s.feeds_today} lần`, s.feeder_state ? "on" : null);
  const next =
    s.feed_mode !== "auto" ? "MANUAL" : s.next_feed_at ? `kế tiếp ${fmtTime(s.next_feed_at)}` : "AUTO định kỳ";
  setText("t-feed-sub", `Gần nhất ${fmtTime(s.last_feed_at)} · ${next}`);

  setText("last-auth", s.last_auth || "--");

  const bar = $("alert-bar");
  const alert = s.visitor_alert ? "Có vật thể trước cửa" : s.last_alert;
  bar.classList.toggle("hidden", !alert);
  setText("alert-text", alert ? `⚠ ${alert}` : "");

  // Trang điều khiển
  setText("c-light", light ? "ON" : "OFF");
  setText("c-door", open ? `MỞ (đóng sau ${s.door_close_in_s}s)` : "ĐÓNG");
  setText("c-pump", s.pump_state ? "ĐANG BƠM" : "TẮT");
  setText("c-wmode", modeVi(s.watering_mode));
  setText("c-feed", s.feeder_state ? "ĐANG XẢ" : "đóng");
  setText("c-fmode", modeVi(s.feed_mode));
  $("w-auto").classList.toggle("active", s.watering_mode === "auto");
  $("w-manual").classList.toggle("active", s.watering_mode === "manual");
  $("f-auto").classList.toggle("active", s.feed_mode === "auto");
  $("f-manual").classList.toggle("active", s.feed_mode === "manual");

  document.querySelectorAll("#page-control .btn").forEach((b) => (b.disabled = !has));
}

// -------------------------------- Nhật ký ------------------------------
function renderServerLog(list) {
  logItems.length = 0;
  list.forEach((e) => logItems.push({ t: e.t, text: e.text }));
  drawLog();
}

function onEvent(e) {
  if (e.event === "key") return;
  logItems.unshift({ t: fmtTime(e.event_time), text: `[${e.source}] ${e.text}` });
  if (logItems.length > 50) logItems.pop();
  drawLog();
  if (e.event === "visitor" || e.event === "rfid_fail" || e.event === "pin_fail" || e.event === "lockout") {
    toast(e.text, "fail");
  }
}

function drawLog() {
  const ul = $("log-list");
  ul.innerHTML = "";
  if (!logItems.length) {
    ul.innerHTML = '<li class="muted">Chưa có sự kiện</li>';
    return;
  }
  logItems.forEach((e) => {
    const li = document.createElement("li");
    const t = document.createElement("time");
    t.textContent = e.t || "";
    const s = document.createElement("span");
    s.textContent = e.text;
    li.append(t, s);
    ul.appendChild(li);
  });
}

// ------------------------------ Lịch & chế độ --------------------------
function buildDays() {
  const box = $("s-days");
  DAY_NAMES.forEach((name, bit) => {
    const lb = document.createElement("label");
    lb.innerHTML = `<input type="checkbox" data-bit="${bit}" />${name}`;
    const cb = lb.querySelector("input");
    cb.addEventListener("change", () => {
      lb.classList.toggle("checked", cb.checked);
      schedDirty = true;
    });
    box.appendChild(lb);
  });
}

function setDays(mask) {
  document.querySelectorAll("#s-days input").forEach((cb) => {
    cb.checked = !!(mask & (1 << Number(cb.dataset.bit)));
    cb.parentElement.classList.toggle("checked", cb.checked);
  });
}

function getDays() {
  let mask = 0;
  document.querySelectorAll("#s-days input").forEach((cb) => {
    if (cb.checked) mask |= 1 << Number(cb.dataset.bit);
  });
  return mask;
}

function fillDevice(d) {
  if (d.fixed) renderFixed(d.fixed);
  if (!d.loaded || schedDirty) return; // không ghi đè khi người dùng đang sửa
  $("s-light-mode").value = d.light_mode === "schedule" ? "schedule" : "manual";
  $("s-on").value = d.light_on.time;
  $("s-off").value = d.light_off.time;
  setDays(d.light_on.days);
  $("s-water-mode").value = d.watering_mode === "manual" ? "manual" : "auto";
  $("s-feed-mode").value = d.feed_mode === "manual" ? "manual" : "auto";
}

function renderFixed(f) {
  const rows = [
    ["Cửa tự đóng sau", `${f.auto_close_seconds} s`],
    ["Phát hiện vật thể", `≤ ${f.visitor_cm} cm`],
    ["Khóa keypad sau", `${f.max_wrong} lần sai`],
    ["Mở cửa từ xa", f.allow_remote_door ? "Cho phép" : "Tắt (bảo mật)"],
    ["Đất khô / đủ ẩm", `< ${f.soil_dry_percent}% / ≥ ${f.soil_wet_percent}% (ADC khô=${f.soil_dry_raw}, ướt=${f.soil_wet_raw})`],
    ["Tưới AUTO / Tưới ngay", `${f.pump_auto_s} s / ${f.pump_manual_s} s`],
    ["Cho cá ăn AUTO", `mỗi ${f.feed_interval_s} s, mở ${f.feed_duration_s} s`],
  ];
  $("fixed-table").innerHTML = rows.map(([k, v]) => `<tr><td>${k}</td><td>${v}</td></tr>`).join("");
  document.querySelectorAll(".fx-close").forEach((e) => (e.textContent = f.auto_close_seconds));
  document.querySelectorAll(".fx-dry").forEach((e) => (e.textContent = f.soil_dry_percent));
  document.querySelectorAll(".fx-pauto").forEach((e) => (e.textContent = f.pump_auto_s));
  document.querySelectorAll(".fx-pman").forEach((e) => (e.textContent = f.pump_manual_s));
  document.querySelectorAll(".fx-fint").forEach((e) => (e.textContent = f.feed_interval_s));
  document.querySelectorAll(".fx-fdur").forEach((e) => (e.textContent = f.feed_duration_s));
}

function initSchedule() {
  buildDays();
  const form = $("sched-form");
  form.querySelectorAll("input, select").forEach((el) => el.addEventListener("input", () => (schedDirty = true)));
  form.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const days = getDays();
    if (!days) {
      toast("Chọn ít nhất một ngày cho lịch đèn", "fail");
      return;
    }
    send({
      page: "device_config",
      value: {
        light_mode: $("s-light-mode").value,
        light_on: { enabled: true, time: $("s-on").value, days },
        light_off: { enabled: true, time: $("s-off").value, days },
        watering_mode: $("s-water-mode").value,
        feed_mode: $("s-feed-mode").value,
      },
    });
  });
}

function reloadSchedule() {
  schedDirty = false;
  send({ page: "get_config" });
}
window.reloadSchedule = reloadSchedule;

// -------------------------------- Mạng ---------------------------------
function fillSettings(st) {
  setText("net-info", `AP: ${st.ap_ip || "--"} · STA: ${st.sta_ip && st.sta_ip !== "0.0.0.0" ? st.sta_ip : "chưa kết nối"}`);
  if (settingsFilled) return;
  settingsFilled = true;
  $("wifi-ssid").value = st.ssid || "";
  $("core-token").value = st.token || "";
  $("core-server").value = st.server || "";
  $("core-port").value = st.port || "";
}

function initNetwork() {
  $("settings-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (!confirm("Lưu cấu hình mạng và khởi động lại N16R8?")) return;
    send({
      page: "setting",
      value: {
        ssid: $("wifi-ssid").value.trim(),
        password: $("wifi-pass").value,
        token: $("core-token").value.trim(),
        server: $("core-server").value.trim(),
        port: $("core-port").value.trim(),
      },
    });
  });
}

window.confirmFactoryReset = function () {
  if (confirm("Xóa cấu hình Wi-Fi/CORE IoT và khởi động lại N16R8?")) send({ page: "reset_factory" });
};

// -------------------------------- Chung --------------------------------
let toastTimer = null;
function toast(text, kind) {
  const el = $("toast");
  el.textContent = text;
  el.className = "toast" + (kind === "ok" ? " ok" : kind === "fail" ? " fail" : "");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), kind === "pending" ? 8000 : 5000);
}

function initNav() {
  document.querySelectorAll(".nav-item").forEach((item) => {
    item.addEventListener("click", () => {
      document.querySelectorAll(".nav-item").forEach((i) => i.classList.toggle("active", i === item));
      document.querySelectorAll(".page").forEach((p) => p.classList.toggle("active", p.id === item.dataset.target));
    });
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initNav();
  initSchedule();
  initNetwork();
  drawLog();
  connect();
  // Làm mới nhật ký và trạng thái kết nối định kỳ (trạng thái thiết bị đã được đẩy liên tục)
  setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) send({ page: "get_config" });
  }, 10000);
});
