# Groker-App Setup Guide

This guide covers prerequisites, installation, configuration, and running the application locally.

## Overview

Groker-App is a local GROK expression debugger with a React frontend and Node/Express backend.
The app uses Vite for the client dev server and a separate Node server for the API.

## Prerequisites

### Required

- **Node.js**: v18+ recommended (v20+ OK). The backend uses modern ES modules.
- **npm**: Comes with Node.js.
- **Git**: Only required if you plan to clone the repository.

### Optional

- **nvm** (Node Version Manager) for easy switching between Node versions.

## Directory Layout

```
groker-app/
  groker-server/       # Express backend
  src/                 # React frontend source
  public/              # Static assets
  patterns/            # Pattern libraries (each file = group)
  package.json         # Scripts and dependencies
  SETUP.md             # This guide
```

## Installation

From the project root:

```bash
npm install
```

This installs all dependencies for both the client and server.

## Running in Development

```bash
npm run dev
```

This starts two processes:

- `groker-server`: Backend API (default `http://localhost:3001`)
- `groker-client`: Vite dev server (default `http://localhost:5173`)

Open the client URL in your browser.

## Running in Production (Local)

1. Build the client:

```bash
npm run build
```

2. Start the backend (serves API + built frontend from `dist/`):

```bash
npm start
```

The server will listen on `http://localhost:3001` by default.

## Environment Variables

- `PORT` (optional): Overrides backend port (default: `3001`).

Example:

```bash
PORT=4000 npm start
```

## Pattern Libraries

Pattern files live in:

```
/home/mrsqr/codex/groker-app/patterns
```

Each file represents a **group** and becomes a **sub‑tab** in the Pattern Library view.

### Format

Each line should use:

```
PATTERN_NAME REGEX
```

- Blank lines and lines starting with `#` are ignored.
- Use GROK pattern references inside regex: `%{PATTERN_NAME}`

### Adding a New Group

1. Create a new file in `patterns/`, e.g. `nginx`.
2. Add pattern definitions in the `NAME REGEX` format.
3. Restart the server to reload pattern files.

## Common Issues

### “Loading…” or API Not Responding

- Ensure the backend is running (`npm run dev`).
- The API runs on port `3001` by default.
- The Vite dev server proxies `/api` to `http://localhost:3001`.

### Pattern Not Matching

- Confirm the correct pattern is used (some patterns match only partial segments).
- Check the Match Breakdown debug section for hidden characters and regex details.

## Scripts

From `package.json`:

- `npm run dev` — Run backend + frontend in dev mode
- `npm run dev:groker-server` — Backend only (nodemon)
- `npm run dev:groker-client` — Frontend only (Vite)
- `npm run build` — Build frontend
- `npm run start` — Run backend + serve built frontend

## Notes

- This app is designed for local use and does not expose public endpoints by default.
- Pattern files are loaded at server start; restart the backend after editing.
