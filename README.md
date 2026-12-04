<div align="center">

<img src="docs/banner.svg" alt="Itsuki AI" width="100%" />

# Itsuki AI

**A local space to chat, study, and create — with multiple AI providers, real tools, and a history that never leaves your machine.**

[![CI](https://github.com/zerolimites0001-web/itsuki/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zerolimites0001-web/itsuki/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-8b5cf6?style=for-the-badge)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-%E2%89%A520-3c873a?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![Built with Express](https://img.shields.io/badge/express-5.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com)
[![Local-first](https://img.shields.io/badge/local--first-yes-f472b6?style=for-the-badge)](#-privacy-and-security)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-22d3ee?style=for-the-badge)](CONTRIBUTING.md)

[Overview](#-overview) ·
[Features](#-features) ·
[Quick start](#-quick-start) ·
[Providers](#-ai-providers) ·
[API](#-http-api) ·
[Structure](#-project-structure) ·
[Contributing](#-contributing)

</div>

---

## 🌸 Overview

**Itsuki AI** is a lightweight web app that runs entirely on your machine. An Express server stores chats, attachments, notes, and personas on disk, while the compiled frontend delivers a chat interface with streaming, Markdown rendering, math formulas, interactive quizzes, and live model switching.

No account, no mandatory cloud: you connect your own API keys and the history stays local. Message traffic goes only to the provider **you** choose.

> **This repository is the ready-to-run compiled package.** The frontend in `client/` is already built — `npm run build` is not needed.

---

## ✨ Features

| | Feature | Description |
|---|---|---|
| 💬 | **Streaming replies** | Tokens arrive in real time over SSE, and the stop button preserves partial text in the history. |
| 🧠 | **Multiple providers** | OpenRouter, NVIDIA, OpenAI, Gemini, and Codex, selectable per conversation. |
| 🎭 | **Personas** | Create and edit personalities with their own avatar, tone, and instructions. |
| 📝 | **Notes** | A local notepad built into the app. |
| 📚 | **Quizzes** | Questions with answer history, answer keys, and explanations; results can be shared with the AI. |
| 🔎 | **Web search and reading** | Real MCP tools when the model asks for research or URL reading. |
| 🖼️ | **Multimodal attachments** | Images are forwarded only to models with confirmed visual support. |
| 📐 | **Full Markdown** | KaTeX, syntax highlighting, and automatic fixes for malformed emphasis markers. |
| 🗂️ | **Persistent history** | Conversations saved to disk with search, editing, and message resending. |
| 🌗 | **Light and dark themes** | A responsive interface focused on comfortable reading. |
| 🔒 | **Private by default** | Keys, chats, and attachments stay local; `.env` is never committed. |

---

## 🛠️ Stack

<div align="center">

![Node.js](https://img.shields.io/badge/Node.js-339933?style=flat-square&logo=node.js&logoColor=white)
![Express](https://img.shields.io/badge/Express_5-000000?style=flat-square&logo=express&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square&logo=javascript&logoColor=black)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=flat-square&logo=html5&logoColor=white)
![CSS3](https://img.shields.io/badge/CSS3-1572B6?style=flat-square&logo=css3&logoColor=white)
![KaTeX](https://img.shields.io/badge/KaTeX-329966?style=flat-square&logo=latex&logoColor=white)
![Vite](https://img.shields.io/badge/Vite_build-646CFF?style=flat-square&logo=vite&logoColor=white)

</div>

---

## 🚀 Quick start

### Requirements

- **Node.js 20 LTS** or newer (the launcher checks the version)
- **npm** 9+
- Linux, macOS, or Android/Termux

### Running

```bash
git clone https://github.com/zerolimites0001-web/itsuki.git
cd itsuki

# option 1 — launcher (installs production deps on first run)
./start.sh

# option 2 — manual
npm ci --omit=dev
npm start
```

Open **http://localhost:3001** and keep the terminal open. `Ctrl+C` stops the server.

```bash
PORT=3101 ./start.sh   # custom port
```

> If the archive did not preserve the executable bit, use `bash start.sh`.

### Setting up keys

Copy the example and fill in what you need — or add them in the **Settings** screen:

```bash
cp .env.example .env
```

```dotenv
OPENROUTER_API_KEY=
NVIDIA_API_KEY=
OPENAI_API_KEY=
GEMINI_API_KEY=
ITSUKI_TIME_ZONE=America/Fortaleza
```

Never commit a filled `.env`: it is already ignored by `.gitignore`.

---

## 🔌 AI providers

| Provider | Use case | Key |
|---|---|---|
| **OpenRouter** | Broad model catalog, routing, and free models | `OPENROUTER_API_KEY` |
| **NVIDIA** | Nemotron and vision models for attachment summaries | `NVIDIA_API_KEY` |
| **OpenAI** | GPT and Codex models | `OPENAI_API_KEY` |
| **Google Gemini** | Gemini models | `GEMINI_API_KEY` |
| **Codex** | Dedicated OAuth login managed by the app | — |

Keys can be saved from the app and are stored locally only.

---

## 🧭 Interface behavior

- *Thinking* controls are hidden by design; reasoning effort follows the saved preference and the capabilities announced by the model.
- When a reply is interrupted, the generated part stays visible and is saved as an interrupted response.
- The renderer normalizes `** bold **`, `*italic*`, and `~~strike~~` with stray spaces while preserving line breaks in unformatted replies.
- A new chat is only created on the server when the first message is sent.

---

## 🗂️ Project structure

```text
itsuki/
├── client/                 # compiled frontend (HTML, CSS, JS, assets)
│   ├── index.html
│   └── assets/             # bundles, KaTeX fonts, and images
├── docs/
│   └── banner.svg          # repository artwork
├── .github/
│   ├── workflows/ci.yml    # syntax check + smoke test
│   ├── ISSUE_TEMPLATE/
│   └── PULL_REQUEST_TEMPLATE.md
├── server.js               # Express server: API, SSE, and persistence
├── codex-bridge.js         # Codex bridge
├── mcp-client.js           # MCP client (web search/reading)
├── reasoning-config.js     # reasoning effort configuration
├── markdown-emphasis.js    # Markdown emphasis normalization
├── thinking-output.js      # reasoning block handling
├── tool-routing.js         # tool routing
├── runtime-context.js      # date/time/timezone per turn
├── visual-context.js       # multimodal context
├── start.sh                # launcher with environment checks
├── .env.example
└── package.json
```

---

## 🌐 HTTP API

The server exposes a simple JSON/SSE API used by the frontend:

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/health` | Server status |
| `GET` | `/api/config` | Public app configuration |
| `GET` | `/api/chats` | List conversations |
| `POST` | `/api/chats` | Create a conversation |
| `GET` | `/api/chats/:id` | Conversation details |
| `POST` | `/api/chats/:id/stream` | Send a message (SSE) |
| `POST` | `/api/chats/:id/compact` | Compact the context |
| `POST` | `/api/chats/:id/attachments` | Upload an attachment |
| `GET` | `/api/attachments/:chatId/:attachmentId` | Download an attachment |
| `POST` | `/api/chats/:id/tools/:toolCallId/decision` | Approve/deny a tool call |
| `GET`/`POST` | `/api/personalities` | List/create personas |
| `DELETE` | `/api/personalities/:id` | Delete a persona |
| `GET`/`PUT` | `/api/notes` | Read/save notes |
| `GET` | `/api/providers/:provider/models` | List models |
| `POST` | `/api/providers/:provider/key` | Save a provider key |
| `GET`/`POST` | `/api/codex/status` · `/api/codex/login/start` · `/api/codex/logout` | Codex session |
| `GET` | `/api/mcp/status` | MCP tool status |

---

## 🔒 Privacy and security

- Keys, chats, attachments, and custom personas stay **local**, on your machine's disk.
- No filled `.env`, credential, or history is ever committed — see [`.gitignore`](.gitignore) and the [security policy](SECURITY.md).
- Messages and attachments are sent only to the selected provider; searches go to Exa or Parallel when the tool is active.
- **Do not expose the app port publicly** without proper authentication and protection — it is designed for local use.

---

## 🤝 Contributing

Suggestions, fixes, and improvements are very welcome. Read the [contributing guide](CONTRIBUTING.md) and open an issue using one of the templates.

```bash
git checkout -b feat/my-improvement
git commit -m "feat: my improvement"
git push origin feat/my-improvement
```

---

## 📄 License

Distributed under the **MIT License** — see [`LICENSE`](LICENSE).

<div align="center">

Made with care, tea, and a little bit of magic 🌸

</div>
