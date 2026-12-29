# One container for the whole app: the API also serves the built website.

# 1. Build the website
FROM node:22-slim AS client
WORKDIR /app/client
COPY client/package.json client/package-lock.json ./
RUN npm ci
COPY client/ ./
# Website and API share one address, so no full URL is needed
ENV VITE_API_URL=/api
RUN npm run build

# 2. Run the server
FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev
COPY server/ ./
COPY --from=client /app/client/dist /app/client/dist
USER node
# The host (Railway) sets PORT; it is 5000 otherwise
EXPOSE 5000
CMD ["node", "server.js"]
