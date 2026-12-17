FROM node:22-alpine AS builder

WORKDIR /app

ARG VITE_API_URL=/api/v1
ENV VITE_API_URL=$VITE_API_URL

COPY package*.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM node:22-alpine AS runner

WORKDIR /app
ENV NODE_ENV=production

RUN npm install -g serve
COPY --from=builder --chown=node:node /app/dist ./dist

USER node

EXPOSE 5173
CMD ["serve", "-s", "dist", "-l", "5173"]
