FROM node:22-bookworm-slim

ENV NODE_ENV=production \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv python3-pip ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY Rag_model/requirements.txt ./Rag_model/requirements.txt
RUN python3 -m venv /app/Rag_model/venv \
  && /app/Rag_model/venv/bin/pip install --no-cache-dir --upgrade pip \
  && /app/Rag_model/venv/bin/pip install --no-cache-dir -r /app/Rag_model/requirements.txt

COPY server ./server
COPY Rag_model ./Rag_model
COPY data ./data

RUN mkdir -p /app/Rag_model/chroma_db /app/Rag_model/pipeline/data

ENV PYTHON_EXECUTABLE=/app/Rag_model/venv/bin/python \
    PORT=10000

EXPOSE 10000

CMD ["node", "server/server.js"]
