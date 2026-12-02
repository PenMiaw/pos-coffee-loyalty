FROM node:20-alpine
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev || true
COPY server.js ./
COPY data ./data
RUN mkdir -p data
EXPOSE 3100
ENV PORT=3100
CMD ["node", "server.js"]
