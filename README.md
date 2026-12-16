# Hackatón RC – Proyecto base

Base mínima: backend Express + TypeScript y frontend Vite + React, con `@anthropic-ai/sdk` ya instalado.

## Requisitos
- Node 20 o superior (`node -v`)
- Una llave de API de Anthropic (https://console.anthropic.com)

## Arranque
```bash
npm install
cp .env.example .env   # pon tu ANTHROPIC_API_KEY
npm run dev
```

- Frontend: http://localhost:5173 (botón "Probar conexión con Claude")
- API: http://localhost:3001
  - `GET /api/health`: estado y si hay llave
  - `GET /api/ping-claude`: una llamada a Claude (si falta la llave regresa un error claro)

El frontend redirige `/api/*` al backend, así que desde React basta con `fetch("/api/...")`.

## Otros comandos
- `npm run build`: revisa tipos y compila el backend (`server-dist/`) y el frontend (`web/dist/`)
- `npm start`: corre el backend compilado

## Dónde editar
- `server/index.ts`: endpoints y llamadas a Claude
- `web/src/App.tsx`: interfaz
- `.env`: `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL` (por defecto `claude-sonnet-5-5`) y `PORT`
# dailyops-agent
