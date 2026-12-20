FROM node:22-alpine

ENV NODE_ENV=production

WORKDIR /app

COPY package*.json ./

RUN if [ -f package-lock.json ]; then \
      npm ci --omit=dev; \
    else \
      npm install --omit=dev; \
    fi \
    && npm cache clean --force

COPY --chown=node:node src ./src

COPY --chown=node:node tests ./tests

USER node

EXPOSE 4000

CMD ["node", "src/server.js"]
