<div align="center">

<img src="docs/banner.svg" alt="Itsuki AI" width="100%" />

# Itsuki AI

**Um espaço local para conversar, estudar e criar — com múltiplos provedores de IA, ferramentas reais e histórico que nunca sai da sua máquina.**

[![CI](https://github.com/zerolimites0001-web/itsuki/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/zerolimites0001-web/itsuki/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-8b5cf6?style=for-the-badge)](LICENSE)
[![Node.js 20+](https://img.shields.io/badge/node-%E2%89%A520-3c873a?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org)
[![Feito com Express](https://img.shields.io/badge/express-5.x-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com)
[![Local-first](https://img.shields.io/badge/local--first-sim-f472b6?style=for-the-badge)](#-privacidade-e-segurança)
[![PRs bem-vindos](https://img.shields.io/badge/PRs-bem--vindos-22d3ee?style=for-the-badge)](CONTRIBUTING.md)

[Visão geral](#-visão-geral) ·
[Recursos](#-recursos) ·
[Início rápido](#-início-rápido) ·
[Provedores](#-provedores-de-ia) ·
[API](#-api-http) ·
[Estrutura](#-estrutura-do-projeto) ·
[Contribuir](#-contribuindo)

</div>

---

## 🌸 Visão geral

O **Itsuki AI** é uma aplicação web leve que roda inteiramente na sua máquina. O servidor Express guarda chats, anexos, notas e personas em disco; o frontend compilado entrega uma interface de conversa com streaming, renderização de Markdown, fórmulas matemáticas, quizzes interativos e troca de modelo em tempo real.

Nada de conta, nada de nuvem obrigatória: você conecta suas próprias chaves de API e o histórico permanece local. O tráfego de mensagens vai apenas para o provedor que **você** escolher.

> **Este repositório é o pacote compilado pronto para rodar.** A interface em `client/` já está buildada — não é necessário `npm run build`.

---

## ✨ Recursos

| | Recurso | Descrição |
|---|---|---|
| 💬 | **Streaming de respostas** | Tokens chegam em tempo real via SSE, com botão de parar que preserva o texto parcial no histórico. |
| 🧠 | **Múltiplos provedores** | OpenRouter, NVIDIA, OpenAI, Gemini e Codex, selecionáveis por conversa. |
| 🎭 | **Personas** | Crie e edite personalidades com avatar próprio, tom e instruções dedicadas. |
| 📝 | **Notas** | Bloco de anotações local integrado ao app. |
| 📚 | **Quizzes** | Perguntas com histórico de respostas, gabarito e explicações; resultado compartilhável com a IA. |
| 🔎 | **Busca e leitura web** | Ferramentas MCP reais quando o modelo pede pesquisa ou leitura de URL. |
| 🖼️ | **Anexos multimodais** | Imagens encaminhadas apenas a modelos com suporte visual confirmado. |
| 📐 | **Markdown completo** | KaTeX, syntax highlighting e correção automática de ênfase mal formatada. |
| 🗂️ | **Histórico persistente** | Conversas salvas em disco, com busca, edição e reenvio de mensagens. |
| 🌗 | **Tema claro/escuro** | Interface responsiva com foco em leitura confortável. |
| 🔒 | **Privacidade por padrão** | Chaves, chats e anexos ficam locais; `.env` nunca é versionado. |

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

## 🚀 Início rápido

### Requisitos

- **Node.js 20 LTS** ou superior (o launcher verifica a versão)
- **npm** 9+
- Linux, macOS ou Android/Termux

### Rodando

```bash
git clone https://github.com/zerolimites0001-web/itsuki.git
cd itsuki

# opção 1 — launcher (instala deps de produção na primeira execução)
./start.sh

# opção 2 — manual
npm ci --omit=dev
npm start
```

Abra **http://localhost:3001** e mantenha o terminal aberto. `Ctrl+C` encerra o servidor.

```bash
PORT=3101 ./start.sh   # outra porta
```

> Se o extrator não preservar a permissão de execução, use `bash start.sh`.

### Configurando as chaves

Copie o exemplo e preencha o que for usar — ou cadastre direto na tela de **Configurações**:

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

Nunca faça commit do `.env` preenchido: ele já está no `.gitignore`.

---

## 🔌 Provedores de IA

| Provedor | Uso | Chave |
|---|---|---|
| **OpenRouter** | Catálogo amplo de modelos, incluindo roteamento e modelos gratuitos | `OPENROUTER_API_KEY` |
| **NVIDIA** | Nemotron e modelos de visão para resumo de anexos | `NVIDIA_API_KEY` |
| **OpenAI** | Modelos GPT e Codex | `OPENAI_API_KEY` |
| **Google Gemini** | Modelos Gemini | `GEMINI_API_KEY` |
| **Codex** | Login OAuth dedicado, gerenciado pelo app | — |

As chaves podem ser salvas pelo app e ficam apenas no armazenamento local.

---

## 🧭 Estilo de interface

- Controles de *Thinking* ficam ocultos por decisão de design; o esforço de raciocínio segue a preferência salva e as capacidades anunciadas pelo modelo.
- Ao interromper uma resposta, a parte já gerada permanece visível e é gravada como resposta interrompida.
- O renderizador normaliza `** negrito **`, `*itálico*` e `~~tachado~~` com espaços sobrando, preservando quebras de linha de respostas sem formatação.
- Um chat novo só é criado no servidor quando a primeira mensagem é enviada.

---

## 🗂️ Estrutura do projeto

```text
itsuki/
├── client/                 # frontend compilado (HTML, CSS, JS e assets)
│   ├── index.html
│   └── assets/             # bundles, fontes KaTeX e imagens
├── docs/
│   └── banner.svg          # arte do repositório
├── .github/
│   ├── workflows/ci.yml    # lint de sintaxe + smoke test
│   ├── ISSUE_TEMPLATE/
│   └── PULL_REQUEST_TEMPLATE.md
├── server.js               # servidor Express: API, SSE e persistência
├── codex-bridge.js         # ponte com o Codex
├── mcp-client.js           # cliente MCP (busca/leitura web)
├── reasoning-config.js     # configuração de esforço de raciocínio
├── markdown-emphasis.js    # normalização de Markdown
├── thinking-output.js      # tratamento de blocos de raciocínio
├── tool-routing.js         # roteamento de ferramentas
├── runtime-context.js      # data/hora/fuso por turno
├── visual-context.js       # contexto multimodal
├── start.sh                # launcher com checagens de ambiente
├── .env.example
└── package.json
```

---

## 🌐 API HTTP

O servidor expõe uma API JSON/SSE simples, consumida pelo frontend:

| Método | Rota | Função |
|---|---|---|
| `GET` | `/api/health` | Estado do servidor |
| `GET` | `/api/config` | Configuração pública do app |
| `GET` | `/api/chats` | Lista conversas |
| `POST` | `/api/chats` | Cria conversa |
| `GET` | `/api/chats/:id` | Detalha conversa |
| `POST` | `/api/chats/:id/stream` | Envia mensagem (SSE) |
| `POST` | `/api/chats/:id/compact` | Compacta contexto |
| `POST` | `/api/chats/:id/attachments` | Envia anexo |
| `GET` | `/api/attachments/:chatId/:attachmentId` | Baixa anexo |
| `POST` | `/api/chats/:id/tools/:toolCallId/decision` | Aprova/recusa ferramenta |
| `GET`/`POST` | `/api/personalities` | Lista/cria personas |
| `DELETE` | `/api/personalities/:id` | Remove persona |
| `GET`/`PUT` | `/api/notes` | Lê/salva notas |
| `GET` | `/api/providers/:provider/models` | Lista modelos |
| `POST` | `/api/providers/:provider/key` | Salva chave do provedor |
| `GET`/`POST` | `/api/codex/status` · `/api/codex/login/start` · `/api/codex/logout` | Sessão Codex |
| `GET` | `/api/mcp/status` | Estado das ferramentas MCP |

---

## 🔒 Privacidade e segurança

- Chaves, chats, anexos e personas personalizadas ficam **locais**, no disco da máquina.
- Nenhum `.env` preenchido, credencial ou histórico é versionado — veja o [`.gitignore`](.gitignore) e a [política de segurança](SECURITY.md).
- Mensagens e anexos são enviados apenas ao provedor selecionado; buscas vão para Exa ou Parallel quando a ferramenta está ativa.
- **Não exponha a porta do app publicamente** sem autenticação e proteção adequadas — ele foi desenhado para uso local.

---

## 🤝 Contribuindo

Sugestões, correções e melhorias são muito bem-vindas. Leia o [guia de contribuição](CONTRIBUTING.md) e abra uma issue usando um dos templates.

```bash
git checkout -b feat/minha-melhoria
git commit -m "feat: minha melhoria"
git push origin feat/minha-melhoria
```

---

## 📄 Licença

Distribuído sob a **Licença MIT** — veja [`LICENSE`](LICENSE).

<div align="center">

Feito com cuidado, chá e um pouco de magia 🌸

</div>
