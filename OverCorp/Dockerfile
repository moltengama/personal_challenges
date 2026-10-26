FROM python:3.11-slim

WORKDIR /app

RUN apt-get update && apt-get install -y \
    libldap2-dev \
    libsasl2-dev \
    gcc \
    supervisor \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN pip install fastapi uvicorn

COPY app/ ./app/
COPY supervisord.conf /etc/supervisor/conf.d/overcorp.conf

CMD ["supervisord", "-c", "/etc/supervisor/conf.d/overcorp.conf"]