FROM node:22-bookworm-slim AS node-dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM python:3.13-slim-bookworm

ENV NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app
COPY --from=node-dependencies /usr/local/bin/node /usr/local/bin/node
COPY --from=node-dependencies /app/node_modules ./node_modules
COPY package.json ./

COPY Rag_model/requirements.txt ./Rag_model/requirements.txt
RUN python3 -m venv /app/Rag_model/venv \
  && /app/Rag_model/venv/bin/pip install --no-cache-dir --upgrade pip \
  && /app/Rag_model/venv/bin/pip install --no-cache-dir -r /app/Rag_model/requirements.txt

COPY server ./server
COPY client/package.json ./client/package.json
COPY client/src/lib/portfolioRisk.js ./client/src/lib/portfolioRisk.js
COPY Rag_model ./Rag_model
COPY data ./data

RUN mkdir -p /app/Rag_model/chroma_db /app/Rag_model/pipeline/data /app/data \
  && chown -R 10001:10001 /app/Rag_model/chroma_db /app/Rag_model/pipeline/data /app/data

ENV PYTHON_EXECUTABLE=/app/Rag_model/venv/bin/python \
    NUMBA_CACHE_DIR=/tmp/finsense-numba \
    PORT=10000

EXPOSE 10000
USER 10001:10001

CMD ["node", "server/server.js"]
