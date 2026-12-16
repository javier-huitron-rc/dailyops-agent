// Modo "claude": las decisiones las toma Claude a través de Claude Code (`claude -p`) con la sesión de la cuenta
// de la empresa, sin API key. Las herramientas de DailyPilot se le dan como un servidor MCP que vive en este mismo
// Express, así que cada llamada pasa por el motor de reglas igual que en los otros modos.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import express from "express";
import { store, contexto } from "../store.js";
import { TOOL_DEFS, ejecutarTool, type ToolResult } from "../tools/index.js";
import type { Subagente } from "./agentes.js";

/** Dónde buscar Claude Code: CLAUDE_BIN, o las rutas en que suele instalarse (en la terminal a veces es solo un alias). */
function buscarClaude(): string {
  if (process.env.CLAUDE_BIN) return process.env.CLAUDE_BIN;
  const h = homedir();
  const rutas = [join(h, ".claude", "local", "claude"), join(h, ".local", "bin", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude",
    join(h, ".npm-global", "bin", "claude"), join(h, ".volta", "bin", "claude"), join(h, ".bun", "bin", "claude")];
  return rutas.find((r) => existsSync(r)) ?? "claude";
}
export const CLAUDE_BIN = buscarClaude();
export const modeloClaudeCode = () => process.env.CLAUDE_CODE_MODEL || "sonnet";
const TIMEOUT_MS = Number(process.env.CLAUDE_CODE_TIMEOUT_MS ?? 5 * 60 * 1000);
let puerto = Number(process.env.PORT ?? 3001);
export const configurarPuerto = (p: number) => { puerto = p; };

/** Cada ejecución de `claude -p` tiene su propia URL de MCP: así sabemos de qué caso y subagente es cada llamada. */
type Corrida = { caso: string; agente: Subagente; sesion: number; llamadas: { tool: string; r: ToolResult }[] };
const corridas = new Map<string, Corrida>();

// ---------- Servidor MCP mínimo (JSON-RPC sobre HTTP, respuestas JSON) ----------
export const rutaMcp = express.Router();

function atender(m: any, c: Corrida | undefined): any {
  const responder = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  const fallar = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
  switch (m.method) {
    case "initialize":
      return responder({ protocolVersion: m.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "dailypilot", version: "1.0.0" } });
    case "ping":
      return responder({});
    case "tools/list": {
      const mias = new Set(c?.agente.herramientas ?? []);
      return responder({ tools: TOOL_DEFS.filter((t) => mias.has(t.name)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.input_schema })) });
    }
    case "tools/call": {
      if (!c) return fallar(-32001, "Esta ejecución ya terminó");
      if (c.sesion !== store.sesion) return responder({ content: [{ type: "text", text: "Se reinició la demo: no hagas nada más." }], isError: true });
      const nombre = String(m.params?.name ?? "");
      const input = m.params?.arguments ?? {};
      // Corre en el contexto del caso: los pasos salen en su línea de tiempo y con su subagente como actor.
      const r = contexto.run({ caso: c.caso, agente: c.agente.id }, () => ejecutarTool(nombre, input, c.agente.id));
      c.llamadas.push({ tool: nombre, r });
      const texto = JSON.stringify(r) + (r.fin ? "\n\nNo hay más pasos para este evento. Termina ahora con una sola frase de resumen para el equipo interno." : "");
      return responder({ content: [{ type: "text", text: texto }], isError: !r.ok });
    }
    default:
      return m.id === undefined ? null : fallar(-32601, `Método no soportado: ${m.method}`);
  }
}

rutaMcp.post("/:run", (req, res) => {
  const c = corridas.get(req.params.run);
  const lote = Array.isArray(req.body) ? req.body : [req.body];
  const respuestas = lote.map((m) => (m && m.id !== undefined ? atender(m, c) : (atender(m, c), null))).filter(Boolean);
  if (!respuestas.length) return res.status(202).end();   // solo notificaciones (p. ej. notifications/initialized)
  res.json(Array.isArray(req.body) ? respuestas : respuestas[0]);
});
// Sin notificaciones del servidor: no abrimos stream SSE.
rutaMcp.get("/:run", (_req, res) => res.status(405).set("Allow", "POST").end());
rutaMcp.delete("/:run", (_req, res) => res.status(200).end());

// ---------- Ejecutar Claude Code ----------

/** Entorno limpio: que Claude Code use la sesión de la cuenta y no la URL de Ollama ni llaves del .env. */
function entornoClaude() {
  const env = { ...process.env };
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "ANTHROPIC_MODEL", "ANTHROPIC_AUTH_TOKEN"]) delete env[k];
  return env;
}
const carpeta = () => { const d = join(tmpdir(), "dailypilot-claude"); mkdirSync(d, { recursive: true }); return d; };

/** Traduce fallas comunes de Claude Code a algo accionable. */
export function errorClaudeCode(msg: string): string {
  if (/ENOENT/.test(msg)) return `No encontré Claude Code (busqué "${CLAUDE_BIN}"). En una terminal corre: which claude (o: type claude) y pon esa ruta en .env como CLAUDE_BIN=/ruta/a/claude.`;
  if (/login|log in|authenticat|api key|unauthorized|401/i.test(msg)) return "Claude Code no tiene sesión iniciada. Abre una terminal, corre `claude` y entra con tu cuenta de la empresa; luego intenta de nuevo.";
  if (/rate|limit|429|credit|usage/i.test(msg)) return `Claude Code respondió que se alcanzó un límite de uso: ${msg.slice(0, 200)}`;
  return msg.slice(0, 400);
}

function ejecutar(args: string[], señal?: AbortSignal): Promise<{ result: string; raw: any }> {
  return new Promise((resolve, reject) => {
    const hijo = spawn(CLAUDE_BIN, args, { cwd: carpeta(), env: entornoClaude(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    hijo.stdout.on("data", (d) => (out += d));
    hijo.stderr.on("data", (d) => (err += d));
    const cortar = () => hijo.kill("SIGTERM");
    señal?.addEventListener("abort", cortar, { once: true });
    const reloj = setTimeout(() => { cortar(); reject(new Error("Claude Code tardó demasiado en responder.")); }, TIMEOUT_MS);
    hijo.on("error", (e) => { clearTimeout(reloj); reject(new Error(errorClaudeCode(String(e)))); });
    hijo.on("close", (code) => {
      clearTimeout(reloj);
      señal?.removeEventListener("abort", cortar);
      if (señal?.aborted) return reject(new Error("Cancelado"));
      const linea = out.trim().split("\n").filter(Boolean).at(-1) ?? "";
      let raw: any;
      try { raw = JSON.parse(linea); } catch { /* no fue JSON */ }
      if (code !== 0 || !raw || raw.is_error) return reject(new Error(errorClaudeCode(raw?.result || err || out || `claude terminó con código ${code}`)));
      resolve({ result: String(raw.result ?? ""), raw });
    });
  });
}

/** Un evento con Claude: el subagente solo ve sus herramientas, y todas pasan por el motor de reglas. */
export async function correrClaudeCode(prompt: string, agente: Subagente, caso: string, sesion: number, llamadas: { tool: string; r: ToolResult }[]): Promise<string> {
  const run = randomUUID();
  corridas.set(run, { caso, agente, sesion, llamadas });
  try {
    const mcp = { mcpServers: { dailypilot: { type: "http", url: `http://127.0.0.1:${puerto}/mcp/${run}` } } };
    const args = [
      "-p", prompt,
      "--output-format", "json",
      "--model", modeloClaudeCode(),
      "--system-prompt", `${agente.prompt}\n\nTus herramientas son las del servidor dailypilot (se llaman mcp__dailypilot__<nombre>). No tienes otras.`,
      "--mcp-config", JSON.stringify(mcp),
      "--strict-mcp-config",                 // solo nuestro servidor, nada de lo configurado en la Mac
      "--tools", "",                         // sin herramientas propias de Claude Code (archivos, terminal, web)
      "--allowedTools", agente.herramientas.map((t) => `mcp__dailypilot__${t}`).join(","),
      "--max-turns", String(Number(process.env.CLAUDE_CODE_MAX_TURNS ?? 12)),
    ];
    const { result } = await ejecutar(args, store.abort.signal);
    return result;
  } finally {
    corridas.delete(run);
  }
}

/** Para /api/ping-claude: una respuesta corta que confirma que Claude Code está instalado y con sesión. */
export async function pingClaudeCode() {
  const { result, raw } = await ejecutar(["-p", "Responde solo: pong desde Claude Code", "--output-format", "json", "--model", modeloClaudeCode(), "--tools", "", "--strict-mcp-config", "--max-turns", "1"]);
  return { text: result.trim(), model: Object.keys(raw?.modelUsage ?? {})[0] ?? modeloClaudeCode() };
}
