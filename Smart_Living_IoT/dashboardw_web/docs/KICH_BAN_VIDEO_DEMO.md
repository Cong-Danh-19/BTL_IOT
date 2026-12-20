2# Kịch bản video demo – Smart Living IoT

Thời lượng: 7 phút 30 giây. Các mốc 01:10–06:45 giữ đúng với Bảng tự đánh giá trong báo cáo.

| Mốc | Cảnh | Mã minh chứng |
|---|---|---|
| 00:00–00:30 | 1. Giới thiệu | – |
| 00:30–01:10 | 2. Kiến trúc và phần cứng | – |
| 01:10–02:30 | 3. ESP-NOW hai chiều, ACK/NACK | T06 |
| 02:30–03:30 | 4. Webserver trên N16R8 | T07 |
| 03:30–04:45 | 5. Gateway trên PC và dashboard cục bộ | T08, T10, N06 (từ 04:00) |
| 04:45–06:00 | 6. Dashboard CoreIOT và đồng bộ Gateway | T11, T15 (từ 05:15) |
| 06:00–06:15 | 7. Rule Chain | T12 (*) |
| 06:15–06:45 | 8. Cảnh báo và notification | T13 |
| 06:45–07:30 | 9. Mất gateway và kết luận | – |

(*) Chỉ quay khi Rule Chain đã có và chạy trên tenant CoreIOT. Nếu chưa có, bỏ cảnh 7 và kéo dài cảnh 8 thành 06:00–06:45.


---

## Chuẩn bị trước khi quay

**Phân vai:** A thao tác phần cứng và quay mô hình. B thao tác máy tính và quay màn hình. C đọc lời thoại. Nhóm 2 người thì B đọc luôn.

**Cửa sổ mở sẵn, theo thứ tự dùng:**

1. Sơ đồ kiến trúc.
2. Serial Monitor của YoloUNO và N16R8, đặt cạnh nhau, 115200 baud.
3. `http://localhost:8080`, đã đăng nhập.
4. Terminal chạy `docker compose ps`.
5. Terminal chạy `docker compose logs -f --tail 20 backend`.
6. CoreIOT: dashboard, trang Devices, Rule Chain, chuông thông báo.
7. Điện thoại hoặc laptop thứ hai nối Wi-Fi `ESP32 LOCAL`, đã đăng nhập trang quản trị. Trang này không mở được từ mạng Wi-Fi nhà.

**Trạng thái ban đầu:**

- [ ] Hai board chạy firmware mới nhất, huy hiệu kết nối trên dashboard đều ONLINE.
- [ ] Cửa đóng, đèn tắt, bơm tắt, cho ăn ở MANUAL.
- [ ] Bình bơm có nước, ống đặt vào chậu. Phễu có hạt.
- [ ] Không có vật nào trong 15 cm trước cảm biến siêu âm.
- [ ] Có thẻ RFID hợp lệ và một thẻ lạ. Quẹt thử cả hai, vì database chưa từng ghi nhận lần quẹt thẻ lạ nào.
- [ ] Số lần cho ăn hôm nay không phải 255. Đó là mức trần của bộ đếm; bộ đếm về 0 khi sang ngày mới.
- [ ] Chạy thử trọn kịch bản một lần. Nếu có lệnh báo `Qua han (timeout)`, đặt hai board gần nhau hơn rồi thử lại.

**Không để lộ trên hình:** file `.env`, access token CoreIOT, mật khẩu Wi-Fi, mật khẩu trang quản trị, PIN.

---

## Cảnh 1 – Giới thiệu (00:00–00:30)

**Hình:** toàn cảnh mô hình, lia qua cửa, đèn, chậu cây, hồ cá. Chèn tên đề tài, mã nhóm, thành viên.

**Lời thoại:**
> Xin chào thầy và các bạn. Đây là Smart Living IoT, mô hình nhà thông minh gồm bốn nhóm chức năng: cửa và an ninh, chiếu sáng, tưới cây và cho cá ăn. Hệ thống điều khiển được tại chỗ, qua web cục bộ và từ xa qua CoreIOT.

## Cảnh 2 – Kiến trúc (00:30–01:10)

**Hình:** sơ đồ kiến trúc, sau đó cận cảnh YoloUNO, N16R8 và màn hình TFT.

**Lời thoại:**
> YoloUNO đọc cảm biến và điều khiển cửa, đèn, bơm, bộ cho ăn. Nó nói chuyện với board N16R8 qua ESP-NOW. N16R8 chuyển dữ liệu sang MQTT về Gateway chạy trên máy tính bằng Docker. Gateway lưu PostgreSQL, phục vụ dashboard cục bộ và đồng bộ với CoreIOT. Mọi trạng thái hiển thị đều lấy từ báo cáo thật của YoloUNO.

## Cảnh 3 – ESP-NOW (01:10–02:30) · T06

**Hình:** chia màn hình: bên trái là mô hình, bên phải là hai cửa sổ Serial.

| Mốc | Thao tác | Phải thấy |
|---|---|---|
| 01:10 | Nhấn reset YoloUNO | YoloUNO: `[NOW] Gateway linked \| CH: …`. N16R8: `[LOG] [NOW] YoloUNO connected` |
| 01:30 | Chạm Touch Mini | Đèn sáng. YoloUNO: `[EVT] light src=local …` |
| 01:45 | Trên web, tab **Đèn 3 LED**, bấm **Tắt cả 3 LED** | YoloUNO: `[CMD] #… light_set src=web -> OK`. N16R8: `[LOG] #… [web] light_set OK: OK` |
| 02:00 | Tab **Cửa & An ninh**, nhập **sai** PIN một lần | Cửa không mở. Cả hai Serial báo `Sai mat khau` |
| 02:15 | Nhập đúng PIN | Servo mở cửa. Serial báo `OK` |

**Lời thoại:**
> YoloUNO tự dò kênh Wi-Fi và ghép cặp với gateway. Chiều lên, khi chạm nút, sự kiện được gửi ngay qua ESP-NOW. Chiều xuống, mỗi lệnh có một mã riêng và YoloUNO phải trả lời. Lệnh tắt đèn được chấp nhận, đó là ACK. Khi nhập sai PIN, thiết bị từ chối kèm lý do, đó là NACK. Nếu chưa nhận được trả lời, gateway gửi lại một lần. YoloUNO nhận ra mã lệnh trùng nên không thực hiện hai lần.

**Lưu ý:** chỉ nhập sai một lần. Sai 3 lần liên tiếp sẽ khoá mở cửa bằng PIN ít nhất 30 giây.

## Cảnh 4 – Webserver trên thiết bị (02:30–03:30) · T07

**Hình:** màn hình điện thoại đang nối `ESP32 LOCAL`, kèm cận cảnh N16R8.

| Mốc | Thao tác | Phải thấy |
|---|---|---|
| 02:30 | Quay phần Wi-Fi đang nối `ESP32 LOCAL`, mở địa chỉ AP in trên Serial (`[WEB] AP address: …`) | Trang **Smart Living IoT – N16R8 Gateway** |
| 02:45 | Cuộn phần **Gateway Status** | Wi-Fi, ESP-NOW: `CONNECTED`; YoloUNO data: `FRESH` |
| 03:00 | Chạm nút đèn, bấm **Refresh Status** | Trạng thái đèn trong **YoloUNO State** đổi theo |
| 03:15 | Cuộn phần **Gateway Configuration**, không bấm lưu | Form cấu hình Wi-Fi và server |

**Lời thoại:**
> Webserver này do nhóm tự viết, chạy ngay trên ESP32-S3. Điện thoại nối thẳng vào Wi-Fi của thiết bị nên không cần Internet. Trang hiển thị tình trạng kết nối và dữ liệu mới nhất từ YoloUNO, đồng thời cho phép cấu hình Wi-Fi và máy chủ ngay tại chỗ. Trang có đăng nhập và chỉ truy cập được từ mạng nội bộ của thiết bị.

**Lưu ý:** bấm lưu sẽ khởi động lại N16R8. Không nói trang này điều khiển được đèn hay cửa, vì bản hiện tại chỉ hiển thị và cấu hình.

## Cảnh 5 – Gateway và dashboard cục bộ (03:30–04:45) · T08, T10, N06

**Hình:** quay màn hình máy tính, chèn khung nhỏ quay mô hình.

| Mốc | Thao tác | Phải thấy | Mã |
|---|---|---|---|
| 03:30 | `docker compose ps` | 4 dịch vụ: postgres, mosquitto, backend, frontend, đều `healthy` | T08 |
| 03:40 | Dashboard, tab **Tổng quan** | Nhiệt độ, độ ẩm không khí, khoảng cách, biểu đồ | T10 |
| 03:50 | Tab **Sân vườn**, bấm **Tưới ngay** | Bơm chạy rồi tự dừng sau thời lượng đã đặt | T08, T10 |
| 04:00 | Đưa tay cách cảm biến dưới 10 cm, giữ 3 giây | Banner **Cảnh báo HC-SR04**, còi kêu | N06 |
| 04:15 | Quẹt thẻ lạ, rồi thẻ hợp lệ | Thẻ lạ bị từ chối, thẻ đúng mở cửa. Nhật ký an ninh thêm 2 dòng | N06 |
| 04:30 | Tab **Kiểm thử & Xuất JSON** | Bảng lệnh có nguồn, kết quả, độ trễ. Bấm **Xuất dữ liệu & Log JSON** | N06 |

**Lời thoại:**
> Gateway chạy trên máy tính bằng Docker, gồm MQTT broker, backend và cơ sở dữ liệu. Dashboard do nhóm tự thiết kế, cập nhật theo thời gian thực. Khi bấm tưới, lệnh đi từ web qua Gateway xuống bơm, và bơm tự dừng để tránh tràn nước.
>
> Dashboard cũng phát hiện và ghi nhận sự kiện. Có người trước cửa, hệ thống báo ngay. Thẻ lạ bị từ chối, thẻ hợp lệ mở cửa. Mỗi sự kiện và mỗi lệnh đều được lưu kèm thời gian, kết quả, độ trễ và xuất được ra JSON.

**Lưu ý:** tab **Cửa & An ninh** có ô thêm thẻ RFID. Không bấm, backend hiện chưa hỗ trợ.

## Cảnh 6 – CoreIOT (04:45–06:00) · T11, T15

**Hình:** dashboard CoreIOT, khung nhỏ quay mô hình. Từ 05:15 đặt dashboard cục bộ bên cạnh.

| Mốc | Thao tác | Phải thấy | Mã |
|---|---|---|---|
| 04:45 | Lướt dashboard **Smart Living IoT** | Khí hậu, biểu đồ cảm biến, lịch, cảnh báo | T11 |
| 04:55 | Bật đèn bằng widget **Đèn 3 LED** | Đèn thật sáng, **Kết quả lệnh gần nhất** báo ACK | T11 |
| 05:05 | **Thao tác nhanh**: cho ăn, bấm **một lần** | Servo quay, thả hạt | T11 |
| 05:15 | Trang **Devices** | Gateway và 4 thiết bị con: Door_Security, Lighting, Garden, Fish_Feeder | T15 |
| 05:25 | Log backend | `[COREIOT] Cloud gateway ready`, `Child devices: CONNECTED` | T15 |
| 05:35 | Chạm nút đèn trên mô hình | Dashboard cục bộ đổi trước, CoreIOT đổi theo sau vài giây | T15 |
| 05:45 | Tắt đèn từ CoreIOT | Đèn tắt. Dashboard cục bộ đổi theo, bảng lệnh ghi nguồn `CORE_IOT` | T15 |

**Lời thoại:**
> Dashboard CoreIOT được nhóm phát triển từ template nhà thông minh, giám sát và điều khiển được từ bất kỳ đâu có Internet. Bật đèn từ đây, lệnh đi từ CoreIOT về Gateway cục bộ, qua N16R8 rồi tới YoloUNO.
>
> Gateway cục bộ đăng ký bốn thiết bị con lên CoreIOT qua Gateway API. Đồng bộ diễn ra hai chiều: thay đổi tại nhà hiện lên cloud, lệnh từ cloud được ghi nhận ở dashboard cục bộ với nguồn là CORE_IOT.

**Lưu ý:** hai lần cho ăn cách nhau ít nhất 15 giây, nếu không lệnh sẽ bị từ chối.

## Cảnh 7 – Rule Chain (06:00–06:15) · T12

**Điều kiện quay:** Rule Chain thật sự tồn tại và có xử lý sự kiện. Chuẩn bị sẵn tab Events của một node, có bật Debug.

**Hình:** toàn bộ Rule Chain, sau đó mở Events của node lọc điều kiện.

**Lời thoại** (sửa theo luồng thật trên tenant):
> Đây là Rule Chain nhóm xây dựng trên CoreIOT. Dữ liệu từ cửa đi qua node lọc điều kiện. Khi phát hiện có người, luồng này tạo cảnh báo và gửi thông báo.

## Cảnh 8 – Cảnh báo và notification (06:15–06:45) · T13

**Hình:** chia đôi: mô hình cửa và CoreIOT.

| Mốc | Thao tác | Phải thấy |
|---|---|---|
| 06:15 | Đưa tay cách cảm biến dưới 10 cm, **giữ ít nhất 5 giây** | Còi kêu. Alarm mới trong **Cảnh báo hệ thống** |
| 06:25 | Mở chuông thông báo CoreIOT | Thông báo mới, đúng thời điểm |
| 06:35 | Rút tay ra | Alarm chuyển sang trạng thái đã xoá |

**Lời thoại:**
> Ngưỡng cảnh báo là 10 cm. Khi khoảng cách xuống dưới ngưỡng, CoreIOT tạo cảnh báo và gửi thông báo tới người dùng. Khi người rời đi, cảnh báo tự đóng nhưng lịch sử vẫn được giữ.

**Lưu ý:** Gateway đồng bộ lên cloud mỗi 3 giây, nên rút tay quá sớm thì CoreIOT không nhận được. Câu cuối chỉ đọc khi rule đã có điều kiện xoá cảnh báo.

## Cảnh 9 – Mất gateway và kết luận (06:45–07:30)

| Mốc | Thao tác | Phải thấy |
|---|---|---|
| 06:45 | Rút nguồn N16R8, chờ khoảng 15 giây (dựng phim thì cắt bớt) | Dashboard báo gateway OFFLINE. YoloUNO: `[NOW] Local functions remain active` |
| 07:00 | Quẹt thẻ hợp lệ, chạm nút đèn | Cửa vẫn mở, đèn vẫn sáng |
| 07:10 | Cắm lại N16R8 | Kết nối tự phục hồi |
| 07:20 | Toàn cảnh mô hình, chèn link GitHub | – |

**Lời thoại:**
> Khi mất gateway, chức năng tại chỗ vẫn hoạt động, dashboard báo mất kết nối thay vì hiển thị dữ liệu cũ. Cắm lại, hệ thống tự kết nối. Nhóm đã trình bày các tính năng đăng ký trong bảng tự đánh giá. Cảm ơn thầy và các bạn đã theo dõi.

---

## Phương án khi quay lỗi

| Sự cố | Xử lý |
|---|---|
| Lệnh báo `Qua han (timeout)` | Chờ 5 giây, bấm lại. Còn lỗi thì đặt hai board gần nhau hơn |
| Lệnh báo `Chua het thoi gian nghi` hoặc `Thiet bi dang ban` | Chờ 15 giây, bấm lại một lần |
| Huy hiệu N16R8 hoặc ESP-NOW OFFLINE | Reset N16R8, chờ ONLINE rồi quay lại cảnh |
| PIN bị khoá | Dùng thẻ RFID, hoặc chờ hết thời gian khoá |
| CoreIOT không có thiết bị con | Kiểm tra ESP-NOW. Thiết bị con chỉ kết nối khi phần cứng ONLINE |
