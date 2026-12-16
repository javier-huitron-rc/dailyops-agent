import { useState } from "react";

type Ping = { ok: boolean; text?: string; model?: string; error?: string };

export default function App() {
  const [result, setResult] = useState<Ping | null>(null);
  const [loading, setLoading] = useState(false);

  async function ping() {
    setLoading(true);
    try {
      const r = await fetch("/api/ping-claude");
      setResult((await r.json()) as Ping);
    } catch (e) {
      setResult({ ok: false, error: String(e) });
    } finally {
      setLoading(false);
    }
  }

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", padding: 40, maxWidth: 720, margin: "0 auto" }}>
      <h1>Hackatón – Agente</h1>
      <button onClick={ping} disabled={loading} style={{ padding: "8px 16px", fontSize: 16 }}>
        {loading ? "Llamando a Claude…" : "Probar conexión con Claude"}
      </button>
      {result && (
        <pre style={{ marginTop: 20, padding: 16, background: result.ok ? "#e8f5e9" : "#ffebee", whiteSpace: "pre-wrap" }}>
          {JSON.stringify(result, null, 2)}
        </pre>
      )}
    </main>
  );
}
