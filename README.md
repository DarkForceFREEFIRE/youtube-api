# YouTube & YouTube Music Metadata API

A serverless REST API built for Cloudflare Workers that extracts structured metadata for YouTube Music tracks, YouTube videos, playlists, channels, and live subscriber counts. It combines YouTube Music's InnerTube catalog search with the official YouTube Data API v3 for full metadata enrichment, and includes a dedicated Shields.io endpoint for dynamic subscriber badges.

## Features

- **Auto-Detected Generic Endpoint**: Automatically distinguishes between playlist URLs/IDs, video URLs/IDs, channel handles/IDs/URLs, and music search queries.
- **YouTube Music Catalog Search**: Queries YouTube Music's InnerTube API for official songs and enriches results with view counts, likes, durations, and channel statistics via the YouTube Data API v3 (with automatic Data API fallback).
- **Full Video & Track Metadata**: Returns snippet details, ISO and formatted durations, view/like/comment statistics, content details, status, live streaming details, recording details, embed player HTML, and multi-resolution artwork URLs.
- **Paginated Playlist Extraction**: Retrieves playlist metadata, owner channel information, and up to 50 enriched tracks per page using `pageToken`.
- **Comprehensive Channel Details**: Resolves channels by `UC...` ID, `@handle`, legacy `/user/` or `/c/` URLs, or channel name, and includes the 10 most recent uploads.
- **Dedicated Subscriber Count & Shields.io Badge Endpoints**: Lightweight endpoints with 5-minute edge caching (`Cache-Control: public, max-age=300`) returning raw/formatted subscriber counts or Shields.io Endpoint JSON.
- **CORS Enabled**: Ready for direct client-side browser requests (`Access-Control-Allow-Origin: *`).

## Prerequisites

- [Node.js](https://nodejs.org/) (v18 or later)
- A [Cloudflare](https://dash.cloudflare.com/) account
- A YouTube Data API v3 key from the [Google Cloud Console](https://console.cloud.google.com/)

## Project Structure

```text
.
├── .github/
│   └── workflows/
│       └── deploy.yml
├── .dev.vars.example
├── .gitignore
├── LICENSE
├── package.json
├── README.md
├── worker.js
└── wrangler.toml
```

## Setup and Local Development

1. **Clone the repository**

   ```bash
   git clone https://github.com/DarkForceFREEFIRE/youtube-api.git
   cd youtube-api
   ```

2. **Install dependencies**

   ```bash
   npm install
   ```

3. **Configure your local API key**

   Copy `.dev.vars.example` to `.dev.vars` and add your YouTube Data API v3 key:

   ```bash
   cp .dev.vars.example .dev.vars
   ```

   Edit `.dev.vars`:

   ```ini
   YOUTUBE_API_KEY=your_youtube_data_api_v3_key
   ```

4. **Start the local development server**

   ```bash
   npm run dev
   ```

   The worker will be available locally at `http://localhost:8787`.

## Deployment

1. **Authenticate with Cloudflare**

   ```bash
   npx wrangler login
   ```

2. **Set the production secret**

   ```bash
   npx wrangler secret put YOUTUBE_API_KEY
   ```

3. **Deploy to Cloudflare Workers**

   ```bash
   npm run deploy
   ```

> **Note on `YOUTUBE_API_KEY`**: Basic InnerTube music search can run without an API key, but `YOUTUBE_API_KEY` is required for video details, playlists, channels, subscriber counts, search enrichment, and Data API fallback.

## API Reference

All endpoints accept `GET` and `OPTIONS` requests and return `application/json`. Replace `https://your-worker.workers.dev` with your deployed worker URL.

---

### 1. Auto-Detected Query Endpoint

Automatically routes playlists, videos, channels, or music searches.

**Supported Query Parameters**

| Parameter   | Description |
| ----------- | ----------- |
| `""` (empty key), `url`, `q`, `id` | A search query, video ID/URL, playlist ID/URL, or channel ID/handle/URL. |
| `pageToken` | Optional pagination token for playlist results (`nextPageToken` / `prevPageToken`). |

#### Music Search

```http
GET /?=nomyn farewell
GET /?q=nomyn%20farewell
```

**Response (`200 OK`)**

```json
{
  "type": "search_results",
  "source": "youtube_music_catalog",
  "query": "nomyn farewell",
  "count": 10,
  "results": [
    {
      "type": "track",
      "track_type": "official_song",
      "videoId": "exampleVideoId",
      "title": "Farewell",
      "artist_or_channel": "Nomyn",
      "album": "Example Album",
      "duration": {
        "raw": "PT3M42S",
        "formatted": "3:42",
        "totalSeconds": 222
      },
      "statistics": {
        "viewCount": 125000,
        "formattedViewCount": "125K",
        "likeCount": 4200,
        "formattedLikeCount": "4.2K",
        "favoriteCount": 0,
        "commentCount": 110,
        "formattedCommentCount": "110"
      },
      "music_url": "https://music.youtube.com/watch?v=exampleVideoId",
      "youtube_url": "https://www.youtube.com/watch?v=exampleVideoId",
      "artwork": {
        "maxres": "https://lh3.googleusercontent.com/...",
        "high": "https://lh3.googleusercontent.com/...",
        "default": "https://i.ytimg.com/vi/exampleVideoId/default.jpg"
      }
    }
  ]
}
```

#### Single Video or Track

Accepts standard YouTube URLs (`watch?v=`, `youtu.be/`, `/shorts/`, `/live/`, `/embed/`, `/v/`) or an 11-character video ID.

```http
GET /?=https://www.youtube.com/watch?v=dQw4w9WgXcQ
GET /?id=dQw4w9WgXcQ
```

Returns `type: "track"` with full `snippet`, `contentDetails`, `statistics`, `status`, `topicDetails`, `liveStreamingDetails`, `recordingDetails`, `player`, `artwork`, and embedded `channel` metadata.

#### Playlist

Accepts playlist URLs (`list=...`) or playlist IDs (`PL...`, `OLAK5uy_...`, `UU...`, `RD...`, `LL...`, `FL...`, `WL...`). Note that URLs containing both `/watch?v=` and `list=` are treated as single videos unless passed purely as a playlist URL or ID.

```http
GET /?=https://www.youtube.com/playlist?list=PLxxxxxxxxxxxxxxxx
GET /?id=PLxxxxxxxxxxxxxxxx&pageToken=NEXT_PAGE_TOKEN
```

Returns `type: "playlist"` containing playlist metadata, `itemCount`, `total_tracks_returned`, `nextPageToken`, `prevPageToken`, `channel`, and an array of enriched `tracks`.

---

### 2. Channel Endpoint

Retrieves full public channel metadata and up to 10 recent uploads.

**Routes**

- `GET /channel/<id_or_handle>`
- `GET /channel?channel=<target>` (also accepts `id`, `url`, or `q`)
- `GET /?channel=<target>`

**Examples**

```http
GET /channel/UC0NFkbrL8PgchN6zmX96zlw
GET /channel/@GoogleDevelopers
GET /?=@GoogleDevelopers
```

**Response (`200 OK`)**

```json
{
  "type": "channel",
  "channelId": "UC0NFkbrL8PgchN6zmX96zlw",
  "title": "Channel Name",
  "description": "Channel description...",
  "customUrl": "@handle",
  "publishedAt": "2020-01-01T00:00:00Z",
  "country": "US",
  "channel_url": "https://www.youtube.com/channel/UC0NFkbrL8PgchN6zmX96zlw",
  "handle_url": "https://www.youtube.com/@handle",
  "music_channel_url": "https://music.youtube.com/channel/UC0NFkbrL8PgchN6zmX96zlw",
  "statistics": {
    "subscriberCount": 152000,
    "formattedSubscriberCount": "152K",
    "hiddenSubscriberCount": false,
    "viewCount": 12400000,
    "formattedViewCount": "12.4M",
    "videoCount": 85,
    "formattedVideoCount": "85"
  },
  "recentUploads": []
}
```

---

### 3. Subscriber Count Endpoint

Lightweight endpoint returning only subscriber statistics with a 300-second cache header (`Cache-Control: public, max-age=300`).

**Routes**

- `GET /subscribers/<id_or_handle>`
- `GET /subs/<id_or_handle>`
- `GET /subscribers?id=<target>` (also accepts `subs`, `channel`, `url`, or `q`)
- `GET /?subs=<target>`

**Example**

```http
GET /subscribers/UC0NFkbrL8PgchN6zmX96zlw
GET /subscribers/@GoogleDevelopers
```

**Response (`200 OK`)**

```json
{
  "channelId": "UC0NFkbrL8PgchN6zmX96zlw",
  "subscriberCount": 152000,
  "formatted": "152K",
  "hiddenSubscriberCount": false
}
```

---

### 4. Shields.io Subscriber Badge Endpoint

Returns a JSON payload compatible with [Shields.io Endpoint Badges](https://shields.io/badges/endpoint-badge).

**Routes**

- `GET /badge/subscribers/<id_or_handle>`
- `GET /subscribers/<id_or_handle>?format=shields`

**Optional Query Parameters**

| Parameter    | Default       | Description |
| ------------ | ------------- | ----------- |
| `label`      | `Subscribers` | Left-side badge text. |
| `color`      | `7A1628`      | Right-side background hex color. |
| `labelColor` | `9E1B32`      | Left-side background hex color. |
| `logo`       | `youtube`     | Simple Icons slug (`namedLogo`). |
| `logoColor`  | `FFD166`      | Logo hex color. |

**Example**

```http
GET /badge/subscribers/@GoogleDevelopers?label=YouTube&color=CC0000
```

**Response (`200 OK`)**

```json
{
  "schemaVersion": 1,
  "label": "YouTube",
  "message": "2.4M",
  "color": "CC0000",
  "labelColor": "9E1B32",
  "namedLogo": "youtube",
  "logoColor": "FFD166",
  "cacheSeconds": 300
}
```

**Markdown Badge Usage**

```markdown
![Subscribers](https://img.shields.io/endpoint?url=https%3A%2F%2Fyour-worker.workers.dev%2Fbadge%2Fsubscribers%2F%40GoogleDevelopers)
```

---

## Error Responses

Errors return a JSON object with a descriptive message and an appropriate HTTP status code:

```json
{
  "error": "Channel not found."
}
```

| Status Code | Cause |
| ----------- | ----- |
| `400`       | Missing required input parameter or channel target. |
| `404`       | Video is private/not found, or channel could not be resolved. |
| `405`       | HTTP method other than `GET` or `OPTIONS`. |
| `500`       | Missing `YOUTUBE_API_KEY`, upstream API failure, or unexpected runtime error. |

## YouTube Data API Quota Notes

Default YouTube Data API v3 projects receive 10,000 quota units per day:

- `videos.list`, `channels.list`, `playlists.list`, `playlistItems.list`: **1 unit** per request (this worker batches up to 50 video/channel IDs into a single call).
- `search.list`: **100 units** per request (only used as a fallback if InnerTube search fails or if a raw channel name cannot be resolved by `forHandle`).

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.