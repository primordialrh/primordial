# Primordial: sequencer + website + world data, on one Fly machine
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund ethers@6 && npm cache clean --force
COPY engine.js proof.js ./
COPY sequencer/ ./sequencer/
COPY server/ ./server/
COPY dist/ ./dist/
EXPOSE 8080
CMD ["node", "server/server.js"]
