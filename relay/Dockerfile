FROM node:24-alpine
WORKDIR /srv/relay
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY main.mjs server.mjs ./
USER node
ENV PORT=8787 BIND=0.0.0.0
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:8787/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","main.mjs"]
