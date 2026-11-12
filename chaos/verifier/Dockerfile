FROM node:22-alpine AS builder
WORKDIR /app
COPY package.json tsconfig.base.json ./
COPY packages/sre-core/package.json packages/sre-core/
COPY chaos/verifier/package.json chaos/verifier/
RUN npm install --workspace=@sre/core --workspace=@sre/chaos-verifier
COPY packages/sre-core/ packages/sre-core/
COPY chaos/verifier/ chaos/verifier/
RUN npm run build --workspace=@sre/core --workspace=@sre/chaos-verifier

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
USER 10001
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/sre-core/dist ./packages/sre-core/dist
COPY --from=builder /app/packages/sre-core/package.json ./packages/sre-core/package.json
COPY --from=builder /app/chaos/verifier/dist ./chaos/verifier/dist
COPY --from=builder /app/chaos/verifier/package.json ./chaos/verifier/package.json
CMD ["node", "chaos/verifier/dist/index.js"]

