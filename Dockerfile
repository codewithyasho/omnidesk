FROM node:22-alpine
WORKDIR /app
COPY server/package*.json ./
RUN npm ci --omit=dev
COPY server/ ./
ENV PORT=3080
EXPOSE 3080
CMD ["node", "server.js"]
