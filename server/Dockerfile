FROM node:22-alpine

RUN apk add --no-cache ffmpeg

WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

COPY src ./src
RUN node --input-type=module -e "await import('./src/app.js')"
RUN mkdir -p /app/uploads && chown -R node:node /app

USER node
EXPOSE 4000
CMD ["npm", "start"]
