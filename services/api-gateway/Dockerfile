FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/sre-core/package.json packages/sre-core/
COPY services/api-gateway/package.json services/api-gateway/
RUN npm install --workspace=@sre/core --workspace=@sre/api-gateway
COPY packages/sre-core/ packages/sre-core/
COPY services/api-gateway/ services/api-gateway/
RUN npm run build --workspace=@sre/core --workspace=@sre/api-gateway

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
USER 10001
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/sre-core/dist ./packages/sre-core/dist
COPY --from=builder /app/packages/sre-core/package.json ./packages/sre-core/package.json
COPY --from=builder /app/services/api-gateway/dist ./services/api-gateway/dist
COPY --from=builder /app/services/api-gateway/package.json ./services/api-gateway/package.json
EXPOSE 8080
CMD ["node", "services/api-gateway/dist/server.js"]

