FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates chromium chromium-sandbox fonts-liberation fonts-noto-color-emoji tini \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/center
COPY linux/package.json linux/package-lock.json ./linux/
RUN npm ci --prefix linux --omit=dev --ignore-scripts --no-fund --no-audit \
    && npm cache clean --force \
    && printf '{"type":"module"}\n' > package.json
COPY linux/start.mjs linux/host.mjs ./linux/
COPY cloudflare/engine.js ./cloudflare/
ENV CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium NODE_ENV=production CENTER_CONTAINER=1
USER node
RUN chromium --version && node -e 'import("./linux/host.mjs")'
EXPOSE 10000
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node","linux/start.mjs"]
