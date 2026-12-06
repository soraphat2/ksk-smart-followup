# KSK Smart Follow-up — container image (BMS Developer Portal / Kubernetes / Docker)
# ค่าตั้งทั้งหมดส่งผ่าน environment variables — ดู docs/DEPLOY-CONTAINER.md

FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build:server && npm prune --omit=dev   # เซิร์ฟเวอร์ Node (Dedicated) — โหมด SPA ใช้ npm run build

FROM node:22-alpine
ENV NODE_ENV=production TZ=Asia/Bangkok PORT=3000 HOST=0.0.0.0
# ลดช่องโหว่ใน image ที่ใช้รันจริง:
#  - อัปเดตแพ็กเกจ Alpine ทั้งหมดเป็นรุ่นที่แก้ช่องโหว่แล้ว
#  - ลบ npm / npx / yarn / corepack (ตอนรันแอปไม่ใช้ และเป็นที่มาของช่องโหว่ส่วนใหญ่ที่สแกนเจอ)
RUN apk upgrade --no-cache \
 && apk add --no-cache tzdata \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg /root/.npm /tmp/*
WORKDIR /app
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
COPY --chown=node:node package.json ./
COPY --chown=node:node views ./views
COPY --chown=node:node public ./public
COPY --chown=node:node data ./data
COPY --chown=node:node config/examples ./config/examples
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3000/healthz || exit 1
CMD ["node", "dist/server.js"]
