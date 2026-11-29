# RePodcast

Podcast-to-text and AI editorial workspace built for Cloudflare Pages.

## Features
- Resolve public RSS feeds and direct audio URLs.
- Transcribe remote audio with Deepgram (timestamped utterances).
- Rewrite, summarize, and translate transcripts with MiniMax.
- Export TXT / Markdown and keep a local browser history.

## Live preview\n\nCloudflare Pages project: https://repodcast.pages.dev\n\n## Deploy
1. Connect this repository to Cloudflare Pages.
2. Build command: leave empty. Build output directory: `.`.
3. Add Pages Function secrets:
   - `DEEPGRAM_API_KEY`
   - `MINIMAX_API_KEY`
4. Optional variable: `MINIMAX_BASE_URL` (defaults to `https://api.minimaxi.com/v1`).

The app does not bypass platform restrictions or DRM. Use public audio/RSS URLs or content you are authorized to process. Some podcast platform share links do not expose audio; use the show's RSS feed or episode audio URL in that case.

## API
- `POST /api/resolve` — resolve RSS, episode page metadata, or direct audio URL.
- `POST /api/transcribe` — submit a public audio URL for Deepgram transcription.
- `POST /api/rewrite` — generate an original editorial adaptation or summary with MiniMax.
- `GET /api/health` — report configured integrations.

## Local preview
Serve the repository root with any static HTTP server. API routes require Cloudflare Pages Functions and configured secrets.
