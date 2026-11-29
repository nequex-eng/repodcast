# RePodcast

Podcast-to-text and AI editorial workspace built for Cloudflare Pages.

## Features
- Resolve public RSS feeds and direct audio URLs.
- Extract published podcast transcripts/captions directly.
- If no transcript is published, transcribe audio with Cloudflare Workers AI Whisper (Deepgram is not required).
- Rewrite, summarize, and translate transcripts with MiniMax.
- Export TXT / Markdown and keep a local browser history.

## Live preview
https://repodcast.pages.dev

## Deploy
1. Connect this repository to Cloudflare Pages.
2. Build command: leave empty. Build output directory: `.`.
3. The included `wrangler.toml` configures the Pages Functions Workers AI binding named `AI`.
4. Add the Pages Function secret `MINIMAX_API_KEY`.
5. Optional variable: `MINIMAX_BASE_URL` (defaults to `https://api.minimaxi.com/v1`).

Workers AI Whisper usage is billed by Cloudflare (currently listed at $0.000513 per audio minute for whisper-large-v3-turbo). Long audio chunking and background jobs are not yet implemented; the current single-request limit is 25 MB.

The app does not bypass platform restrictions or DRM. Use public audio/RSS URLs or content you are authorized to process. Some podcast platform share links do not expose audio; use the show's RSS feed or episode audio URL in that case.

## API
- `POST /api/resolve` — resolve RSS, episode page metadata, transcript URL, or direct audio URL.
- `POST /api/transcribe` — extract published VTT/SRT/text transcripts, or transcribe audio with Cloudflare Workers AI Whisper.
- `POST /api/rewrite` — generate an original editorial adaptation or summary with MiniMax.
- `GET /api/health` — report configured integrations.

## Local preview
Serve the repository root with any static HTTP server. API routes require Cloudflare Pages Functions and configured bindings/secrets.
