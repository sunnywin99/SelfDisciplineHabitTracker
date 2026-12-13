FROM node:22-alpine
WORKDIR /app
COPY server ./server
COPY web ./web
COPY package.json ./
ENV PORT=8787 DATA_DIR=/data
VOLUME /data
EXPOSE 8787
CMD ["node", "server/server.js"]
