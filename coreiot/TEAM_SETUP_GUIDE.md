# Dựng Smart Living IoT trên máy thành viên mới

## Chuẩn bị CoreIoT

Mỗi thành viên dùng tenant CoreIoT của mình và cần hai thông tin riêng:

1. **MQTT Gateway device access token**: tạo một device tên `SmartLiving_Gateway_N16R8`, bật **Is gateway**, rồi sao chép access token vào `COREIOT_ACCESS_TOKEN`. Gateway phải được tạo trong CoreIoT trước; token thiết bị này không có quyền tạo Gateway hoặc dashboard.
2. **REST token của Tenant Admin**: cần token có quyền quản lý dashboard trong tenant. Có thể lấy JWT bằng cách đăng nhập vào REST API CoreIoT; lệnh PowerShell dưới đây hỏi thông tin đăng nhập mà không ghi mật khẩu vào lệnh và chép access token vào clipboard:

   ```powershell
   $credential = Get-Credential
   $body = @{ username = $credential.UserName; password = $credential.GetNetworkCredential().Password } | ConvertTo-Json
   $session = Invoke-RestMethod -Method Post -Uri 'https://app.coreiot.io/api/auth/login' -ContentType 'application/json' -Body $body
   $session.token | Set-Clipboard
   Remove-Variable credential, body, session
   ```

   Dán token vào `COREIOT_REST_TOKEN` và chạy Compose ngay sau đó. Mặc định token được gửi dưới dạng `Bearer`. JWT có thời hạn; nếu tenant có cấp API key, có thể dùng API key với `COREIOT_REST_AUTH_SCHEME=ApiKey` để bootstrap lại thuận tiện hơn.

Giữ hai token khác nhau. Không gửi file `.env` cho thành viên khác và không commit file đó.

## Dựng WebServer, Gateway và Dashboard

Tại thư mục gốc của dự án:

```powershell
Copy-Item .env.example .env
```

Điền `COREIOT_ACCESS_TOKEN` và `COREIOT_REST_TOKEN` trong `.env`, rồi chạy:

```powershell
docker compose up -d --build
```

Compose dựng WebServer, PostgreSQL, MQTT local và backend. Backend kết nối CoreIoT rồi tự đăng ký Gateway cùng bốn thiết bị con bằng Gateway API; CoreIoT nhận tên profile trong bản tin đăng ký thiết bị. Dịch vụ bootstrap sẽ nhập dashboard **Smart Living IoT - Gateway & Child Devices** nếu dashboard cùng tên chưa có trong tenant. Dashboard có telemetry, biểu đồ, cảnh báo, kết quả lệnh, điều khiển đèn/tưới/cho ăn/cửa bằng RPC và chỉnh lịch cho cả ba nhóm thiết bị. Các alias trong dashboard dùng tên thiết bị, nên không phụ thuộc UUID của tenant khác.

- WebServer: `http://localhost:8080`
- Backend: `http://localhost:4000/api/health`
- Gateway và thiết bị con: CoreIoT → **Entities → Devices**
- Dashboard bootstrap: `docker compose logs coreiot-dashboard-bootstrap`

Dashboard bootstrap mặc định dùng `ensure`: nếu dashboard cùng tên đã có, nó giữ nguyên dashboard và các chỉnh sửa của thành viên. Khi cần nhận các điều khiển RPC và màn hình lịch mới từ JSON đi kèm, đặt `COREIOT_DASHBOARD_IMPORT_MODE=replace` rồi chạy:

```powershell
docker compose run --rm coreiot-dashboard-bootstrap
```

Sau khi import thành công bằng JWT, có thể đặt `COREIOT_DASHBOARD_AUTO_IMPORT=false` và xóa token REST khỏi `.env`. Khi cần cập nhật dashboard về sau, lấy REST token mới, bật lại auto import và chạy lệnh bootstrap ở trên.

`replace` thay cấu hình dashboard hiện có bằng file trong dự án. Nếu dashboard trên tenant đã được nhóm chỉnh sửa riêng, hãy export bản đó trước khi thay thế.

## Phạm vi tự khởi tạo

- Gateway local đăng ký các thiết bị con `SmartLiving_Door_Security`, `SmartLiving_Lighting`, `SmartLiving_Garden`, `SmartLiving_Fish_Feeder` cùng profile tương ứng qua MQTT Gateway API. Nếu thiết bị/profile chưa tồn tại, CoreIoT có thể tạo chúng từ bản tin đăng ký. Gateway cần bật **Is gateway** trước khi chạy.
- REST token chỉ phục vụ nhập dashboard. Nếu không điền token này, WebServer và thiết bị vẫn chạy; có thể import `coreiot/smart_living_iot_-_gateway_&_child_devices.json` thủ công trên CoreIoT.
- Quy tắc alarm tùy chỉnh nằm trong Device Profile trên tenant CoreIoT, không được lưu trong file dashboard. Tenant mới cần cấu hình các quy tắc alarm của đề tài trong profile tương ứng một lần; không sửa hoặc xóa quy tắc phát hiện vật thể đã có.
- Gateway gửi `soil_raw`, `soil_percent`, `soil_threshold` cùng một gói **Latest Telemetry** cho `SmartLiving_Garden`; `soil_threshold` cũng có trong Client Attributes để hiển thị/cấu hình. `temperature_c` là tùy chọn khi nhóm có cảm biến DHT20. Dùng các tên khóa chuẩn của đặc tả cho dữ liệu phần cứng; các khóa như `pump_on` hoặc `feeder_active` chỉ là giá trị tiện ích dẫn xuất cho widget.
- Rule đất khô: arguments `soil_percent` và `soil_threshold`; trigger `soil_percent < soil_threshold` với Value source **Dynamic** trỏ tới argument `soil_threshold`; clear `soil_percent >= soil_threshold` cũng dùng Dynamic. Không dùng ngưỡng cố định `35` vì WebServer cho phép thay đổi `soil_threshold`.
- Nhiệt độ không có trong danh sách kịch bản nghiệm thu; `temperature_c` chỉ là trường tùy chọn khi nhóm lắp DHT20. Không cấu hình ngưỡng hoặc alarm nhiệt độ cho phạm vi đề tài này.
- Nếu rule đất hiện tại chỉ có argument `soil_percent` và hằng số `35`, sửa rule để thêm argument `soil_threshold` và chọn Dynamic. Việc chỉ thấy Client Attribute không thay thế được argument Latest Telemetry đang được rule cấu hình theo dõi.

## Vòng đời alarm theo đặc tả

- **Đất quá khô là alarm trạng thái:** tạo khi `soil_percent < soil_threshold`, tự đóng khi `soil_percent >= soil_threshold`. Không đặt thời lượng tự đóng vài giây; đất vẫn khô thì alarm cần tiếp tục active. `Acknowledge` chỉ xác nhận đã xem, không giải quyết điều kiện.
- **T01 là alarm sự kiện ngắn:** dùng rule phát hiện vật thể hiện có, tạo khi `visitor_detected > 0`, clear khi `visitor_detected <= 0`. Simulator trả trạng thái bình thường sau 8 giây; firmware thật cần gửi lại trạng thái bình thường khi vật thể rời vùng phát hiện.
- **T03 là alarm sự kiện ngắn:** tạo rule cho `keypad_fail > 0` và `rfid_fail > 0`, mỗi rule clear khi giá trị tương ứng `<= 0`. Gateway phát xung lỗi trong 2,5 giây rồi gửi giá trị 0. Khi có nhiều lần sai liên tiếp, thời gian clear được tính lại từ lần sai gần nhất.
- CoreIoT giữ alarm đã đóng trong lịch sử. Dashboard alarm widget đi kèm đang để trống bộ lọc trạng thái và xem 30 ngày, nên hiển thị cả alarm đã đóng. Đó là lịch sử, không phải alarm còn active. Nếu alarm cũ của đất vẫn active sau khi số đo đã đạt ngưỡng, đóng một lần các alarm tồn đọng từ cấu hình thử cũ; nếu đất vẫn dưới ngưỡng thì giữ alarm active.
- Tenant cần thêm rule `rfid_fail` cho `SmartLiving_Door_Profile`; rule `keypad_fail` hiện có tiếp tục hoạt động. Các rule alarm được cấu hình trong Device Profile trên CoreIoT, không nằm trong JSON dashboard.
- Các widget lịch trên dashboard có biểu mẫu lưu qua RPC `setLightSchedule`, `setWateringSchedule`, `setFeedSchedule`. Backend ghi lịch vào PostgreSQL dùng chung với WebServer; bộ lập lịch cục bộ thực thi lịch và phát lệnh đến N16R8. CoreIoT là giao diện sửa lịch, không phải kho lịch độc lập trên cloud.
- Nếu dashboard tenant chỉ có các giá trị lịch đọc được mà không có nút **Điều chỉnh lịch**, nó đang dùng bản dashboard cũ. Chế độ bootstrap `ensure` không ghi đè dashboard đã tồn tại; import JSON mới hoặc dùng `replace` một lần sau khi export bản hiện tại.
- Chưa cần tạo Rule Chain riêng: lệnh RPC và lịch được xử lý ở backend Gateway; cảnh báo điều kiện được xử lý bằng Alarm Rules trong Device Profile. Chỉ thêm Rule Chain nếu cần chuyển đổi/định tuyến dữ liệu hoặc lập lịch và thông báo hoàn toàn trên cloud.

## Chẩn đoán nhanh

```powershell
docker compose ps
docker compose logs backend
docker compose logs coreiot-dashboard-bootstrap
```

Nếu bootstrap báo `401` hoặc `403`, kiểm tra REST token, auth scheme và quyền Tenant Admin. Nếu thiết bị con chưa xuất hiện, kiểm tra token MQTT, hostname/port CoreIoT và trạng thái **Is gateway** của Gateway.
