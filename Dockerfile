# Imagem do Despacho: Node puro, sem etapa de build. O banco fica fora (Postgres próprio).
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY banco ./banco
COPY src ./src
COPY public ./public
# fotos de comprovante: monte um volume aqui para não perder a cada publicação
RUN mkdir -p /app/dados/arquivos && chown -R node:node /app/dados
USER node
EXPOSE 3400
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD wget -qO- http://127.0.0.1:3400/saude || exit 1
CMD ["node", "src/servidor.js"]
