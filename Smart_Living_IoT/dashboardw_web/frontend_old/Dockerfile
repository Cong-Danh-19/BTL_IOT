# ======================================================
# SMART LIVING IoT - UI CŨ (bản đang dùng)
# html/ = bản build gốc lấy từ image btl_iot-frontend
#         (build 08/12/2026 10:43). Không cần Node/npm.
# nginx.conf = cấu hình reverse proxy hiện tại
#         (/api, /socket.io, /healthz) - tương thích UI cũ.
# ======================================================

FROM nginx:alpine

COPY html /usr/share/nginx/html

COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
