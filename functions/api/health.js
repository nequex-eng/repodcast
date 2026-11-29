export async function onRequestGet({ env }) {
  return Response.json({
    ok: true,
    service: "RePodcast",
    integrations: {
      transcription: Boolean(env.AI),\n      transcriptionProvider: env.AI ? "Cloudflare Workers AI Whisper" : "public-transcript-only",
      writing: Boolean(env.MINIMAX_API_KEY)
    }
  }, { headers: { "Cache-Control": "no-store" } });
}