FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev || true
COPY server.js ./
COPY public ./public
EXPOSE 3002
ENV PORT=3002
CMD ["node", "server.js"]
