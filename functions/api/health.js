export async function onRequestGet({ env }) {
  return Response.json({
    ok: true,
    service: "RePodcast",
    integrations: {
      transcription: Boolean(env.DEEPGRAM_API_KEY),
      writing: Boolean(env.MINIMAX_API_KEY)
    }
  }, { headers: { "Cache-Control": "no-store" } });
}