const MAX_TEXT_LENGTH = 420;

function setCors(response) {
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  response.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
}

async function readBody(request) {
  if (request.body) {
    return typeof request.body === "string" ? JSON.parse(request.body) : request.body;
  }

  let raw = "";
  for await (const chunk of request) {
    raw += chunk;
  }
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(request, response) {
  setCors(response);

  if (request.method === "OPTIONS") {
    response.status(204).end();
    return;
  }

  if (request.method === "GET") {
    response.status(process.env.OPENAI_API_KEY ? 200 : 503).json({
      ready: Boolean(process.env.OPENAI_API_KEY),
      model: "gpt-4o-mini-tts",
      voice: "marin",
    });
    return;
  }

  if (request.method !== "POST") {
    response.setHeader("Allow", "GET,POST,OPTIONS");
    response.status(405).json({ error: "Method not allowed" });
    return;
  }

  if (!process.env.OPENAI_API_KEY) {
    response.status(503).json({ error: "OPENAI_API_KEY is not configured" });
    return;
  }

  try {
    const body = await readBody(request);
    const text = String(body.text ?? "").trim();
    const slow = Boolean(body.slow);

    if (!text || text.length > MAX_TEXT_LENGTH) {
      response.status(400).json({ error: "Text must be 1-420 characters" });
      return;
    }

    const upstream = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: "gpt-4o-mini-tts",
        voice: "marin",
        input: text,
        response_format: "mp3",
        instructions: slow
          ? "Speak Italian as a native Italian teacher from central Italy. Use clear, warm pronunciation, natural Italian stress, and a slow learner-friendly pace. Do not sound Czech or English."
          : "Speak Italian as a native Italian teacher from central Italy. Use clear, warm pronunciation, natural Italian stress, and a natural conversational pace. Do not sound Czech or English.",
      }),
    });

    if (!upstream.ok) {
      const detail = await upstream.text();
      response.status(502).json({ error: "Speech generation failed", detail });
      return;
    }

    const audio = Buffer.from(await upstream.arrayBuffer());
    response.setHeader("Content-Type", "audio/mpeg");
    response.setHeader("Cache-Control", "public, max-age=0, s-maxage=604800, stale-while-revalidate=604800");
    response.status(200).send(audio);
  } catch (error) {
    response.status(500).json({ error: "Unexpected speech error" });
  }
}
