# fonoteca

[English](README.md) · **Español**

**Tu carpeta de música, sonando como un anuncio de revista de los 2000. Autoalojada, en un contenedor.** Le dices dónde guardas tus canciones: las agrupa por álbum, artista y carpeta, las reproduce en el navegador (incluso los formatos que el navegador no puede) y convierte lo que está sonando en un póster de página completa con un visual que reacciona a la música.

![vibe-coded](https://img.shields.io/badge/vibe--coded-hecho_con_IA-b8323a)
![Docker](https://img.shields.io/badge/Docker-listo-1d1b1f?logo=docker&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12-24346e?logo=python&logoColor=white)
![ffmpeg](https://img.shields.io/badge/ffmpeg-incluido-ebe5d9)
![i18n](https://img.shields.io/badge/UI-ES_%7C_EN-ebe5d9)
![Licencia](https://img.shields.io/badge/licencia-Apache_2.0-ebe5d9)

> [!NOTE]
> **Este es un proyecto vibe-codeado.** Casi todo el código se escribió conversando con una IA (Claude, de Anthropic): yo describía qué quería, cómo debía verse y qué fallaba, y la IA escribía y probaba el código. Lo uso y funciona, pero no ha pasado por una revisión formal de código. Úsalo con criterio, sobre todo si lo expones fuera de tu red.

![pantalla principal de fonoteca](docs/es/home.jpg)

## ¿Qué es?

Mi música la tengo como archivos en mi propio disco: MP3, FLAC, algún WMA de hace años. Casi siempre solo quiero darle aleatorio y que suene, y los reproductores que probé o eran feos o querían adueñarse de mi biblioteca. fonoteca es el reproductor que yo quería para esa carpeta: la lee tal como está, nunca la toca, y hace que cada canción se vea como la portada de una revista. Es el tercer hermano de [ytdl-web](https://github.com/Zaporitecua/ytdl-web) (descarga) y [videoteca](https://github.com/Zaporitecua/videoteca) (videos).

- **Tu biblioteca, de tres formas.** Los álbumes en una cuadrícula de portadas, todas las canciones en una sola lista (con una portada chiquita en cada fila), los artistas y las carpetas tal como las tienes. Ordena por artista, título, álbum, año, duración o fecha en que llegó. **Búsqueda** por título, artista, álbum o carpeta, sin importar acentos (atajo: `/`).
- **El aleatorio siempre a un clic.** El botón resaltado de *aleatorio* en cada vista toca toda la biblioteca, la lista que estás viendo o una carpeta con todas sus subcarpetas.
- **Playlists que se arman mientras escuchas.** Crea una, ponle nombre y añádele canciones desde un panel de búsqueda dentro de ella, o agrega la que está sonando desde la barra de abajo (`P`) conforme van saliendo. El menú marca las playlists que ya la tienen; con un clic la quitas. Arrastra para reordenar, exporta a `.m3u`. Además, cuatro **automáticas**: favoritas (♥), más escuchadas, recién llegadas y sin escuchar.
- **El escenario.** Lo que suena ocupa la mitad derecha de la pantalla, o toda (`F`): el título enorme, la portada con una estampa del formato (*FLAC 24/48*, *MP3 320 kbps*), los datos técnicos y la **letra sincronizada**, sobre un **visual WebGL que reacciona a la música**: *halo*, *aurora*, *trama* y *cresta*, o ninguno.
- **Diez ediciones de color**, de papel a medianoche, más **auto**: toma los colores de cada portada, en claro u oscuro.
- **Reproduce casi todo.** MP3, FLAC, Ogg, Opus, AAC/M4A y WAV se tocan directo; WMA, APE, ALAC, AIFF, WavPack, Musepack, DSD y más se convierten al vuelo con ffmpeg (los sin pérdida a FLAC, los demás a MP3 de alta calidad) y se guardan en caché. Siempre puedes descargar el original.
- **Letra** desde un archivo `.lrc` (con tiempos, se muestra línea por línea en el escenario) o `.txt` con el mismo nombre al lado de la canción, o incrustada en sus etiquetas.
- **Volumen parejo** con las etiquetas ReplayGain (por canción o por álbum), conteo de reproducciones, favoritas, la cola que sobrevive a una recarga, teclas multimedia y controles en la pantalla de bloqueo, y **arrastra archivos** desde tu compu para tocarlos al momento (no se suben).
- **Imagen de fondo opcional**: como *figura* delante del visual, como el personaje de un anuncio, o como *ambiente* tenue. Si tiene un fondo de un solo color, se quita para que solo quede la figura.
- **Tus archivos nunca se tocan.** Tus discos se montan en solo lectura y la carpeta de música se elige desde la propia app.
- **Español e inglés** (sigue el idioma de tu navegador; se cambia con el selector **ES · EN**), funciona en el celular y **funciona sin internet**: las fuentes vienen incluidas.

<table>
  <tr>
    <td width="50%"><img src="docs/es/stage.jpg" alt="Escenario a pantalla completa con el visual cresta y la letra sincronizada"></td>
    <td width="50%"><img src="docs/es/playlist.jpg" alt="Una playlist con el panel para añadir canciones abierto"></td>
  </tr>
  <tr>
    <td><img src="docs/es/songs.jpg" alt="Todas las canciones en una lista, en la edición cobalto con el visual aurora"></td>
    <td><img src="docs/es/settings.jpg" alt="Ajustes: eligiendo la carpeta de música y la edición de color"></td>
  </tr>
</table>

<p align="center"><img src="docs/es/mobile.jpg" width="300" alt="Vista en el celular"></p>

> Los artistas, álbumes, portadas y canciones de las capturas son ficticios: las portadas se dibujaron con código y la música se sintetizó para la demo.

## Cómo levantarla

Solo necesitas **Docker** con **Docker Compose**. Se hizo y se probó en Windows con Docker dentro de WSL2; en Linux y macOS también debería funcionar, ajustando `HOST_DIR` (ver abajo).

```bash
git clone https://github.com/Zaporitecua/fonoteca.git
cd fonoteca
docker compose up -d --build
```

Abre **http://localhost:8080**. La primera vez los ajustes se abren solos para que elijas la carpeta donde está tu música: navega por los discos o escribe la ruta como la ves en Windows (`C:\Users\tú\Music`). La puedes cambiar cuando quieras desde **ajustes** (el ícono de deslizadores, arriba a la derecha), sin tocar el servidor.

La primera construcción tarda un par de minutos porque instala ffmpeg; las siguientes, segundos. La primera vez lee las etiquetas de todas las canciones en segundo plano, y las canciones van apareciendo conforme las encuentra. Después solo revisa si hubo cambios cada `SCAN_INTERVAL` segundos, o al momento con *volver a escanear* en ajustes.

**Fuera de WSL** (Linux nativo, macOS), `/mnt` no es donde están tus archivos. Copia `.env.example` como `.env` y pon en `HOST_DIR` lo que la app puede ver, por ejemplo `HOST_DIR=/home/tú` o `HOST_DIR=/Users/tú`. En hosts con SELinux (Fedora, RHEL, Oracle Linux) usa `:ro,z` en ese volumen.

Si el puerto 8080 ya está ocupado (por ejemplo por [ytdl-web](https://github.com/Zaporitecua/ytdl-web), con [videoteca](https://github.com/Zaporitecua/videoteca) en el 8081), crea un archivo `.env` con `PORT=8082` y abre http://localhost:8082.

### Comandos útiles

```bash
docker compose logs -f fonoteca       # ver qué está pasando
docker compose restart fonoteca       # reiniciar
docker compose down                   # apagarla (playlists, favoritas y ajustes se quedan en el volumen)
git pull && docker compose up -d --build   # actualizar a la última versión del proyecto
```

### Sin Compose

```bash
docker build -t fonoteca .
docker run -d --name fonoteca -p 8080:8080 \
  -v /mnt:/host:ro -v fonoteca-datos:/data \
  --restart unless-stopped fonoteca
```

`/mnt` es lo que la app puede ver de tu equipo (en solo lectura). Para usar otra carpeta, cámbiala en los dos lugares: `-v /home/tú:/host:ro -e HOST_DIR=/home/tú`.

### Ponerle contraseña

No hay cuentas de usuario: está pensada para tu propia compu o tu red de casa. Si otras personas pueden llegar a ella, llena `APP_PASSWORD` en `docker-compose.yml` y el navegador pedirá usuario (`APP_USER`, `admin` por defecto) y contraseña antes de mostrar nada. **No la expongas a internet sin contraseña**, y ponla detrás de un proxy inverso con HTTPS (Nginx, Caddy, Traefik…): sin HTTPS la contraseña viaja sin cifrar.

Las peticiones que cambian algo (carpeta, playlists, ajustes, fondo) solo se aceptan si vienen de la propia página, así que otro sitio que visites no puede hacerlas a tu nombre.

## Tus archivos no se tocan

- El contenedor ve tus discos en **solo lectura** (`HOST_DIR` montado con `:ro`).
- El índice, las playlists, favoritas, reproducciones, ajustes, portadas, tu imagen de fondo y la caché de conversiones viven en el volumen `datos` (`/data`).
- Cada canción se identifica por su ruta en tu equipo. Si cambias a otra carpeta y luego regresas, no se vuelve a leer nada y tus favoritas y playlists siguen ahí. Si renombras o mueves una canción, se toma como una nueva.
- La cola, el volumen y el orden de las vistas se guardan en cada navegador.

## Formatos y conversión

Las portadas salen de un `cover.jpg` / `folder.jpg` (y parecidos) en la carpeta del álbum, o de la imagen incrustada en el archivo. El navegador toca directo MP3, FLAC, Ogg Vorbis, Opus, AAC/M4A y WAV. Para todo lo demás, ffmpeg convierte la canción **al vuelo**: los formatos sin pérdida (ALAC, APE, WavPack, TTA, AIFF, DSD, WMA sin pérdida…) a FLAC y los demás (WMA, Musepack, AC-3, AMR…) a MP3 V0. La siguiente canción de la cola se prepara por adelantado, y las conversiones se guardan en una caché con tope de `TRANSCODE_CACHE_MB` (*vaciar conversiones* en ajustes la limpia). Si una canción "nativa" no se puede tocar, el reproductor pide la versión convertida por su cuenta.

## Imagen de fondo

No hay ninguna por defecto. En **ajustes → imagen de fondo** subes la tuya (clic o arrastrar; JPG, PNG, WebP o GIF de hasta 30 MB) y cambia al instante.

- **Figura:** delante del visual, a la izquierda, al centro o a la derecha, como el personaje de un anuncio impreso. **Ambiente:** cubre toda la página, tenue. La opacidad se ajusta.
- Si tiene un fondo de un solo color (como una ilustración vectorial), ese color se vuelve transparente para que solo quede la figura. Lo puedes apagar con *quitar fondo liso*.
- El servidor revisa que de verdad sea una imagen y la vuelve a guardar (sin los metadatos del archivo original) en el volumen `datos`. *Quitar mi imagen* la borra del servidor.

## Atajos de teclado

`espacio` reproducir / pausa · `←` `→` ±5 segundos · `shift ←` `shift →` anterior / siguiente · `↑` `↓` volumen · `M` silencio · `S` aleatorio · `R` repetir · `V` cambiar visual · `F` escenario · `shift F` pantalla completa · `Q` cola · `L` letra · `P` la que suena, a una playlist · `/` buscar · `esc` cerrar

## Configuración

Todo se ajusta con variables de entorno en `docker-compose.yml` (o en `.env`):

| Variable | Por defecto | Qué hace |
|---|---|---|
| `PORT` | `8080` | Puerto en tu equipo (solo en `.env`; dentro del contenedor siempre es 8080). |
| `HOST_DIR` | `/mnt` | Lo que la app puede ver de tu equipo, en solo lectura. En WSL, `/mnt` = tus discos de Windows. Para limitarla: `HOST_DIR=/mnt/c/Users/TU_USUARIO`. |
| `MUSIC_DIR` | vacío | Carpeta inicial opcional; después se cambia desde ajustes. |
| `LIBRARY_NAME` | vacío | Nombre que aparece en el escenario y en la pestaña. Vacío = *Mi fonoteca* / *My fonoteca*. |
| `SCAN_INTERVAL` | `120` | Segundos entre cada revisión de la carpeta. |
| `TRANSCODE_CACHE_MB` | `2048` | Tope de la caché de conversiones. |
| `TRANSCODE_JOBS` | `2` | Conversiones en paralelo. |
| `APP_USER` / `APP_PASSWORD` | `admin` / vacío | Si `APP_PASSWORD` tiene algo, el navegador pide usuario y contraseña. |
| `MAX_UPLOAD_MB` | `30` | Tamaño máximo de la imagen de fondo que se puede subir. |

Notas:

- Corre con un usuario sin privilegios (UID 1000, el normal en WSL/Ubuntu). Si tu música está en un disco de Linux y ese usuario no puede leerla, agrega `user: "TU_UID:TU_GID"` al servicio.
- `docker compose down -v` borra el volumen, y con él tus playlists, favoritas, reproducciones, ajustes y fondo. Para respaldarlos, copia `/data/fonoteca.db`, `/data/settings.json` y `/data/fondo` fuera del volumen.

## Cómo está hecha

- **Servidor:** Python 3.12 + Flask + gunicorn, a propósito con un solo worker y varios hilos, porque el escaneo y la cola de conversiones viven en un solo proceso. SQLite (WAL) guarda el índice, las playlists, favoritas y reproducciones.
- **Audio:** mutagen lee las etiquetas (ffprobe de respaldo), Pillow hace las miniaturas de las portadas y ffmpeg la conversión al vuelo. Los archivos se sirven con peticiones por rangos, así que adelantar es instantáneo.
- **Visuales:** shaders WebGL alimentados por el analizador de Web Audio; la resolución baja sola si la compu se atora (`calidad: auto`).
- **Idiomas:** todos los textos de la interfaz viven en `app/i18n.py`. Para agregar un idioma, copia el bloque `"en"`, tradúcelo y agrega su código a `LANGS` y `LOCALES`.
- **Interfaz:** HTML, CSS y JavaScript sin frameworks ni paso de compilación. La biblioteca completa llega en un JSON y se agrupa, ordena y busca en el navegador. Fuentes Anton, Jost y Michroma, incluidas en el proyecto.
- Funciona detrás de un proxy inverso en una subruta, porque todas las rutas de la página son relativas.
- Los comentarios del código están en español.

```
fonoteca/
├── app/
│   ├── app.py               # servidor: página, API, envío del audio
│   ├── library.py           # escaneo de la carpeta, etiquetas, índice (SQLite), portadas, playlists, letras
│   ├── media.py             # conversión al vuelo con ffmpeg y su caché
│   ├── fondo.py             # imagen de fondo personalizada
│   ├── i18n.py              # textos de la interfaz en español e inglés
│   ├── templates/index.html
│   └── static/              # estilos, JS (app + visuales WebGL), fuentes incluidas
├── docs/                    # capturas del README (en/ y es/)
├── Dockerfile
├── docker-compose.yml
└── requirements.txt
```

## Aviso

fonoteca solo reproduce archivos que ya están en tu computadora; no descarga ni comparte nada. Guarda solo música que sea tuya, cuya licencia lo permita o que tengas permiso de guardar.

## Licencia

[Apache 2.0](LICENSE). Las fuentes Anton, Jost y Michroma se distribuyen bajo la SIL Open Font License; sus licencias están junto a ellas en `app/static/vendor/fonts/`.
