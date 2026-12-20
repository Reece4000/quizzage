# Node runs the server's TypeScript as it is. Only the pages are built.
FROM node:24-slim AS pages
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npx vite build

FROM node:24-slim
ENV NODE_ENV=production QUIZZAGE_DATA=/tmp/quizzage
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY game ./game
COPY server ./server
COPY questions ./questions
COPY --from=pages /app/dist ./dist
USER node
CMD ["node", "server/main.ts"]
