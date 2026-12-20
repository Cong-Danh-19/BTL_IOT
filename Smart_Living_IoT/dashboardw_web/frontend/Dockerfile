# ======================================================
# STAGE 1 — BUILD REACT FRONTEND
# ======================================================

FROM node:22-alpine AS builder

WORKDIR /app

COPY package*.json ./

RUN if [ -f package-lock.json ]; then \
      npm ci; \
    else \
      npm install; \
    fi

# Copy only required frontend source and build config.

COPY index.html ./

COPY vite.config.js ./

COPY tailwind.config.js ./

COPY postcss.config.js ./

COPY src ./src

RUN npm run build


# ======================================================
# STAGE 2 — NGINX PRODUCTION SERVER
# ======================================================

FROM nginx:alpine

COPY --from=builder \
  /app/dist \
  /usr/share/nginx/html

COPY nginx.conf \
  /etc/nginx/conf.d/default.conf

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]
