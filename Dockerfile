# Meshora: the CLI and the dashboard in one image. See docker-compose.yml.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY web ./web
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    MCP_HUB_HOME=/data
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY mcp-hub.example.json .env.example LICENSE ./
RUN mkdir -p /data && chown node:node /data
USER node
EXPOSE 3847
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://127.0.0.1:3847/api/servers').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"
# 0.0.0.0 inside the container only; docker-compose.yml publishes it on 127.0.0.1
CMD ["node", "dist/index.js", "serve", "--host", "0.0.0.0", "--port", "3847"]
