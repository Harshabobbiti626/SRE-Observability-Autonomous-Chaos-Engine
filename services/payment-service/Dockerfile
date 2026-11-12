FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/sre-core/package.json packages/sre-core/
COPY services/payment-service/package.json services/payment-service/
RUN npm install --workspace=@sre/core --workspace=@sre/payment-service
COPY packages/sre-core/ packages/sre-core/
COPY services/payment-service/ services/payment-service/
RUN npm run build --workspace=@sre/core --workspace=@sre/payment-service

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
USER 10001
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/sre-core/dist ./packages/sre-core/dist
COPY --from=builder /app/packages/sre-core/package.json ./packages/sre-core/package.json
COPY --from=builder /app/services/payment-service/dist ./services/payment-service/dist
COPY --from=builder /app/services/payment-service/package.json ./services/payment-service/package.json
EXPOSE 8080
CMD ["node", "services/payment-service/dist/server.js"]

