# Node built-ins only; context should be the repo root or ./microservices.
FROM node:22-alpine
WORKDIR /app
COPY . .
CMD ["node", "order-service/src/server.js"]
