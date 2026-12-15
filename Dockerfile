FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HOST_MOUNT=/host \
    DATA_DIR=/data

# ffmpeg convierte al vuelo los formatos que el navegador no reproduce (WMA, APE, ALAC, AIFF, DSD...)
RUN apt-get update \
 && apt-get install -y --no-install-recommends ffmpeg \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app/ .

# Corre sin root. UID 1000 es el usuario normal de WSL/Ubuntu, así que puede leer tu música.
RUN useradd -u 1000 -M -d /app fonoteca \
 && mkdir -p /data && chown fonoteca:fonoteca /data
USER fonoteca

EXPOSE 8080
VOLUME ["/data"]
HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8080/healthz', timeout=4)" || exit 1

# Un solo proceso con varios hilos: el escaneo y las conversiones viven en memoria.
# Sin sendfile: sobre el disco de Windows montado en WSL es poco confiable.
CMD ["gunicorn", "-w", "1", "--threads", "24", "-b", "0.0.0.0:8080", "--timeout", "300", "--no-sendfile", "app:app"]
