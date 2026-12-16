import express from "express";
import Anthropic from "@anthropic-ai/sdk";

const app = express();
app.use(express.json());

const PORT = Number(process.env.PORT ?? 3001);
const MODEL = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, model: MODEL, hasKey: Boolean(process.env.ANTHROPIC_API_KEY) });
});

// Una sola llamada a Claude para comprobar que la llave y el modelo funcionan.
app.get("/api/ping-claude", async (_req, res) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    res.status(500).json({
      ok: false,
      error: "Falta ANTHROPIC_API_KEY. Copia .env.example a .env, agrega tu llave y reinicia npm run dev.",
    });
    return;
  }
  try {
    const client = new Anthropic({ apiKey });
    const msg = await client.messages.create({
      model: MODEL,
      max_tokens: 100,
      messages: [{ role: "user", content: "Responde solo: 'pong desde Claude'." }],
    });
    const text = msg.content
      .map((b) => (b.type === "text" ? b.text : ""))
      .join("")
      .trim();
    res.json({ ok: true, model: msg.model, text });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    res.status(502).json({ ok: false, model: MODEL, error: message });
  }
});

app.listen(PORT, () => {
  console.log("API lista en http://localhost:" + PORT + " (modelo: " + MODEL + ")");
});
