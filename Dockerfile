FROM node:26-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY src ./src
RUN npm run build

FROM node:26-alpine AS packages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund

FROM node:26-alpine
WORKDIR /app
# deploy/update.sh finds old versions by this.
LABEL app=marketing-desk
ENV NODE_ENV=production APP_MODE=server DATA_DIR=/data PORT=4600
COPY --from=packages /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json LICENSE ./
COPY src/server ./src/server
COPY src/shared ./src/shared
# The app needs no administrator rights, so it does not get them.
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 4600
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:4600/api/health || exit 1
CMD ["node", "src/server/main.ts"]
