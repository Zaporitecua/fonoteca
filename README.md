# fonoteca

**English** · [Español](README.es.md)

**Your music folder, played like a 2000s magazine ad. Self-hosted, in a container.** Point it at the folder where you keep your songs: it groups them by album, artist and folder, plays them in the browser (even the formats the browser can't), and turns whatever is playing into a full-page poster with a visual that reacts to the music.

![vibe-coded](https://img.shields.io/badge/vibe--coded-made_with_AI-b8323a)
![Docker](https://img.shields.io/badge/Docker-ready-1d1b1f?logo=docker&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.12-24346e?logo=python&logoColor=white)
![ffmpeg](https://img.shields.io/badge/ffmpeg-inside-ebe5d9)
![i18n](https://img.shields.io/badge/UI-EN_%7C_ES-ebe5d9)
![License](https://img.shields.io/badge/license-Apache_2.0-ebe5d9)

> [!NOTE]
> **This is a vibe-coded project.** Almost all of the code was written by talking to an AI (Claude, by Anthropic): I described what I wanted, how it should look and what was broken, and the AI wrote and tested the code. I use it and it works, but it hasn't gone through a formal code review. Use it with good judgment, especially if you expose it beyond your own network.

![fonoteca home screen](docs/en/home.jpg)

## What is it?

I keep my music as files on my own drive: MP3s, FLACs, the odd WMA from years ago. Most of the time I just want to hit shuffle and let it play, and the players I tried were either ugly or wanted to own my library. fonoteca is the player I wanted for that folder: it reads it as it is, never touches it, and makes every song look like the cover of a magazine. It's the third sibling of [ytdl-web](https://github.com/Zaporitecua/ytdl-web) (downloads) and [videoteca](https://github.com/Zaporitecua/videoteca) (videos).

- **Your library, three ways.** Albums as a grid of covers, every song in one long list (with a tiny cover on each row), artists and the folders exactly as you have them. Sort by artist, title, album, year, length or date added. **Search** by title, artist, album or folder, accent-insensitive (shortcut: `/`).
- **Shuffle is always one click away.** The highlighted *shuffle* button on every view plays the whole library, the list you're looking at, or a folder with all its subfolders.
- **Playlists, made while you listen.** Create one, name it and add songs from a search panel inside it, or add the song that's playing from the bottom bar (`P`) as it comes up. The menu marks the playlists that already have it; one click takes it out. Drag to reorder, export to `.m3u`. Plus four **automatic** ones: favorites (♥), most played, recently added and never played.
- **The stage.** Whatever is playing takes the right half of the screen, or all of it (`F`): huge title, cover with a format sticker (*FLAC 24/48*, *MP3 320 kbps*), the technical details and **synced lyrics**, over a **WebGL visual that reacts to the music**: *halo*, *aurora*, *halftone* and *ridge*, or none.
- **Ten color editions**, from paper to midnight, plus **auto**: it takes its colors from each cover, in light or dark.
- **Plays almost anything.** MP3, FLAC, Ogg, Opus, AAC/M4A and WAV play directly; WMA, APE, ALAC, AIFF, WavPack, Musepack, DSD and more are converted on the fly with ffmpeg (lossless to FLAC, the rest to high-quality MP3) and cached. You can always download the original.
- **Lyrics** from a `.lrc` (timed, shown line by line on the stage) or `.txt` file with the same name next to the song, or embedded in its tags.
- **Even volume** with ReplayGain tags (per song or per album), play counts, favorites, the queue that survives a reload, media keys and lock screen controls, and **drag and drop** files from your computer to play them right away (they're not uploaded).
- **Optional background image**: as a *figure* in front of the visual, like the character in an ad, or as faded *ambience*. If it has a single-color background, it's removed so only the figure remains.
- **Your files are never touched.** Your drives are mounted read-only and the music folder is chosen from the app itself.
- **English and Spanish** (follows your browser; switch with the **ES · EN** toggle), works on a phone and **works offline**: fonts are bundled.

<table>
  <tr>
    <td width="50%"><img src="docs/en/stage.jpg" alt="Full-screen stage with the ridge visual and synced lyrics"></td>
    <td width="50%"><img src="docs/en/playlist.jpg" alt="A playlist with the add-songs panel open"></td>
  </tr>
  <tr>
    <td><img src="docs/en/songs.jpg" alt="Every song in one list, in the cobalt edition with the aurora visual"></td>
    <td><img src="docs/en/settings.jpg" alt="Settings: choosing the music folder and the color edition"></td>
  </tr>
</table>

<p align="center"><img src="docs/en/mobile.jpg" width="300" alt="Phone view"></p>

> The artists, albums, covers and songs in the screenshots are fictional: the covers were drawn with code and the music was synthesized for the demo.

## Running it

All you need is **Docker** with **Docker Compose**. It was made and tested on Windows with Docker inside WSL2; on Linux and macOS it should work too, after setting `HOST_DIR` (see below).

```bash
git clone https://github.com/Zaporitecua/fonoteca.git
cd fonoteca
docker compose up -d --build
```

Open **http://localhost:8080**. The first time, settings open by themselves so you can choose the folder where your music lives: browse the drives or type the path the way Windows shows it (`C:\Users\you\Music`). You can change it anytime from **settings** (the sliders icon, top right) without touching the server.

The first build takes a couple of minutes because it installs ffmpeg; later builds take seconds. The first time it reads the tags of every song in the background, and songs show up as they're found. After that it only checks for changes every `SCAN_INTERVAL` seconds, or right away with *rescan* in settings.

**Outside WSL** (native Linux, macOS), `/mnt` isn't where your files are. Copy `.env.example` to `.env` and set `HOST_DIR` to what the app may see, for example `HOST_DIR=/home/you` or `HOST_DIR=/Users/you`. On SELinux hosts (Fedora, RHEL, Oracle Linux) use `:ro,z` on that volume.

If port 8080 is already taken (for example by [ytdl-web](https://github.com/Zaporitecua/ytdl-web), with [videoteca](https://github.com/Zaporitecua/videoteca) on 8081), create a `.env` file with `PORT=8082` and open http://localhost:8082 instead.

### Useful commands

```bash
docker compose logs -f fonoteca       # see what's going on
docker compose restart fonoteca       # restart
docker compose down                   # stop it (playlists, favorites and settings stay in the volume)
git pull && docker compose up -d --build   # update to the latest version of the project
```

### Without Compose

```bash
docker build -t fonoteca .
docker run -d --name fonoteca -p 8080:8080 \
  -v /mnt:/host:ro -v fonoteca-datos:/data \
  --restart unless-stopped fonoteca
```

`/mnt` is what the app may see of your computer (read-only). To use another folder, change it in both places: `-v /home/you:/host:ro -e HOST_DIR=/home/you`.

### Adding a password

There are no user accounts: it's meant for your own computer or home network. If other people can reach it, fill in `APP_PASSWORD` in `docker-compose.yml` and the browser will ask for a user (`APP_USER`, `admin` by default) and password before showing anything. **Don't expose it to the internet without a password**, and put it behind a reverse proxy with HTTPS (Nginx, Caddy, Traefik…): without HTTPS the password travels unencrypted.

Requests that change something (folder, playlists, settings, background) are only accepted when they come from the page itself, so another website you visit can't make them on your behalf.

## Your files stay untouched

- The container sees your drives **read-only** (`HOST_DIR` mounted with `:ro`).
- The index, playlists, favorites, play counts, settings, covers, your background image and the conversion cache live in the `datos` volume (`/data`).
- Songs are identified by their path on your computer. If you switch to another folder and come back, nothing is read again and your favorites and playlists are still there. If you rename or move a song, it's treated as a new one.
- The queue, the volume and the sort order are stored in each browser.

## Formats and conversion

Covers come from a `cover.jpg` / `folder.jpg` (and similar) in the album folder, or from the image embedded in the file. The browser plays MP3, FLAC, Ogg Vorbis, Opus, AAC/M4A and WAV directly. For everything else, ffmpeg converts the song **on the fly**: lossless formats (ALAC, APE, WavPack, TTA, AIFF, DSD, lossless WMA…) to FLAC and lossy ones (WMA, Musepack, AC-3, AMR…) to MP3 V0. The next song in the queue is prepared ahead of time, and conversions are kept in a cache capped at `TRANSCODE_CACHE_MB` (*clear conversions* in settings empties it). If a "native" song fails to play, the player asks for the converted version by itself.

## Background image

There's none by default. In **settings → background image** you upload your own (click or drag; JPG, PNG, WebP or GIF up to 30 MB) and it changes instantly.

- **Figure:** in front of the visual, on the left, center or right, like the character in a print ad. **Ambience:** covers the whole page, faded. Opacity is adjustable.
- If it has a single-color background (like a vector illustration), that color is made transparent so only the figure remains. You can turn that off with *remove solid background*.
- The server checks it's really an image and saves it again (without the original file's metadata) in the `datos` volume. *Remove my image* deletes it from the server.

## Keyboard shortcuts

`space` play / pause · `←` `→` ±5 seconds · `shift ←` `shift →` previous / next · `↑` `↓` volume · `M` mute · `S` shuffle · `R` repeat · `V` change visual · `F` stage · `shift F` fullscreen · `Q` queue · `L` lyrics · `P` what's playing, to a playlist · `/` search · `esc` close

## Configuration

Everything is set with environment variables in `docker-compose.yml` (or in `.env`):

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8080` | Port on your computer (only in `.env`; inside the container it's always 8080). |
| `HOST_DIR` | `/mnt` | What the app can see of your computer, read-only. On WSL, `/mnt` = your Windows drives. To limit it: `HOST_DIR=/mnt/c/Users/YOUR_USER`. |
| `MUSIC_DIR` | empty | Optional starting folder; it's changed later from settings. |
| `LIBRARY_NAME` | empty | Name shown on the stage and the tab. Empty = *My fonoteca* / *Mi fonoteca*. |
| `SCAN_INTERVAL` | `120` | Seconds between checks of the folder. |
| `TRANSCODE_CACHE_MB` | `2048` | Size cap of the conversion cache. |
| `TRANSCODE_JOBS` | `2` | Conversions in parallel. |
| `APP_USER` / `APP_PASSWORD` | `admin` / empty | If `APP_PASSWORD` is set, the browser asks for a user and password. |
| `MAX_UPLOAD_MB` | `30` | Largest background image that can be uploaded. |

Notes:

- It runs as an unprivileged user (UID 1000, the default one on WSL/Ubuntu). If your music is on a Linux disk and that user can't read it, add `user: "YOUR_UID:YOUR_GID"` to the service.
- `docker compose down -v` deletes the volume, and with it your playlists, favorites, play counts, settings and background. To back them up, copy `/data/fonoteca.db`, `/data/settings.json` and `/data/fondo` out of the volume.

## How it's built

- **Backend:** Python 3.12 + Flask + gunicorn, on purpose with a single worker and several threads, because the scanner and the conversion queue live in one process. SQLite (WAL) stores the index, playlists, favorites and play counts.
- **Audio:** mutagen reads the tags (ffprobe as a fallback), Pillow makes the cover thumbnails, ffmpeg does the on-the-fly conversion. Files are streamed with range requests, so seeking is instant.
- **Visuals:** WebGL shaders fed by the Web Audio analyser; the resolution drops by itself if the computer struggles (`quality: auto`).
- **Languages:** all UI text lives in `app/i18n.py`. To add a language, copy the `"en"` block, translate it and add its code to `LANGS` and `LOCALES`.
- **Frontend:** HTML, CSS and JavaScript with no frameworks and no build step. The whole library arrives as one JSON and is grouped, sorted and searched in the browser. Anton, Jost and Michroma fonts, bundled with the project.
- It works behind a reverse proxy on a sub-path, since every route on the page is relative.
- Code comments are in Spanish.

```
fonoteca/
├── app/
│   ├── app.py               # server: page, API, audio streaming
│   ├── library.py           # folder scanning, tags, index (SQLite), covers, playlists, lyrics
│   ├── media.py             # on-the-fly conversion with ffmpeg and its cache
│   ├── fondo.py             # custom background image
│   ├── i18n.py              # UI text in Spanish and English
│   ├── templates/index.html
│   └── static/              # styles, JS (app + WebGL visuals), bundled fonts
├── docs/                    # README screenshots (en/ and es/)
├── Dockerfile
├── docker-compose.yml
└── requirements.txt
```

## Disclaimer

fonoteca only plays files that are already on your computer; it doesn't download or share anything. Keep only music you own, music whose license allows it, or music you have permission to save.

## License

[Apache 2.0](LICENSE). The Anton, Jost and Michroma fonts are distributed under the SIL Open Font License; their licenses sit next to them in `app/static/vendor/fonts/`.
