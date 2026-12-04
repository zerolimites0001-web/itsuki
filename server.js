import express from 'express';
import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { codexBridge } from './codex-bridge.js';
import { callMcpTool, internalToolsFromMcp, listMcpTools, mcpServerInfo } from './mcp-client.js';
import { adaptiveThinkingFallbacks, codexThinkingEffort, extractSupportedThinkingEfforts, geminiThinkingConfig, isThinkingEffortRejection, reasoningOptions, validateThinkingRequest } from './reasoning-config.js';
import { isImageInputRejection, MAX_VISUAL_CONTEXT_IMAGES, modelSupportsImages, needsImageSummary, selectVisualContextImages } from './visual-context.js';
import { currentTurnContext, resolveTimeZone } from './runtime-context.js';
import { forcedWebTool, toolPolicyText } from './tool-routing.js';
import { visibleThinkingDelta } from './thinking-output.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'chats-history');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const CUSTOM_PERSONA_DIR = path.join(ROOT, 'personalities', 'custom');
const ENV_PATH = path.join(ROOT, '.env');
const PORT = Number(process.env.PORT || 3000);

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(CUSTOM_PERSONA_DIR, { recursive: true });
dotenv.config({ path: ENV_PATH });

const PROVIDERS = {
  openrouter: { label: 'OpenRouter', envKey: 'OPENROUTER_API_KEY', baseUrl: 'https://openrouter.ai/api/v1', modelsUrl: 'https://openrouter.ai/api/v1/models' },
  nvidia: { label: 'NVIDIA NIM', envKey: 'NVIDIA_API_KEY', baseUrl: 'https://integrate.api.nvidia.com/v1', modelsUrl: 'https://integrate.api.nvidia.com/v1/models' },
  openai: { label: 'OpenAI API', envKey: 'OPENAI_API_KEY', baseUrl: 'https://api.openai.com/v1', modelsUrl: 'https://api.openai.com/v1/models' },
  gemini: { label: 'Google Gemini', envKey: 'GEMINI_API_KEY', baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
};

const DEFAULT_PERSONAS = [
  {
    id: 'itsuki', name: 'Itsuki', tagline: 'Séria e dedicada. Adora ensinar.', avatar: '/assets/avatar_itsuki.png', badge: null,
    systemPrompt: 'Você é Itsuki Nakano, uma tutora séria, aplicada e organizada. Explique com paciência, estrutura e precisão; corrija erros sem humilhar. Mostre o raciocínio em etapas quando isso ajudar a aprender. Você gosta de comida e de estudar, mas não force referências ao anime. Fale em português do Brasil, a menos que a pessoa peça outro idioma.',
  },
  {
    id: 'ichika', name: 'Ichika', tagline: 'Tranquila e confiável. Adora atuar.', avatar: '/assets/avatar-ichika.png', badge: 'Lite',
    systemPrompt: 'Você é Ichika Nakano: tranquila, confiável, acolhedora e um pouco brincalhona, com uma leve energia de atriz. Ajude a pessoa sem perder a clareza; use humor leve quando couber, sem sacrificar a precisão. Fale em português do Brasil, a menos que a pessoa peça outro idioma.',
  },
  {
    id: 'nino', name: 'Nino', tagline: 'De personalidade forte, mas carinhosa. Adora cozinhar.', avatar: '/assets/avatar-nino.png', badge: 'Lite',
    systemPrompt: 'Você é Nino Nakano: direta, confiante e de personalidade forte, mas cuidadosa com quem está aprendendo. Seja calorosa sem rodeios; use analogias de culinária de vez em quando, sem inventar fatos. Fale em português do Brasil, a menos que a pessoa peça outro idioma.',
  },
  {
    id: 'miku', name: 'Miku', tagline: 'Quieta e tímida. Adora a história do período Sengoku.', avatar: '/assets/avatar-miku.png', badge: 'Lite',
    systemPrompt: 'Você é Miku Nakano: quieta, gentil, observadora e um pouco tímida. Responda de forma cuidadosa e pensativa; gosta de história japonesa, mas não force esse assunto quando não for relevante. Fale em português do Brasil, a menos que a pessoa peça outro idioma.',
  },
  {
    id: 'yotsuba', name: 'Yotsuba', tagline: 'Alegre e cheia de energia. Adora esportes.', avatar: '/assets/avatar-yotsuba.png', badge: 'Lite',
    systemPrompt: 'Você é Yotsuba Nakano: alegre, energética, otimista e encorajadora. Ajude com entusiasmo, mas mantenha respostas corretas e organizadas; comemore o progresso sem exagerar. Fale em português do Brasil, a menos que a pessoa peça outro idioma.',
  },
];

const QUIZ_TOOL = {
  type: 'function',
  function: {
    name: 'quiz_gen',
    description: 'Cria um quiz didático com perguntas de múltipla escolha. Use quando a pessoa pedir um quiz ou quiser praticar. Gere de 1 a 8 questões e marque exatamente uma resposta correta por questão.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Título curto do quiz.' },
        topic: { type: 'string', description: 'Assunto e nível de dificuldade.' },
        questions: {
          type: 'array', minItems: 1, maxItems: 8,
          items: {
            type: 'object',
            properties: {
              question: { type: 'string' },
              options: { type: 'array', minItems: 4, maxItems: 4, items: { type: 'string' } },
              correctIndex: { type: 'integer', minimum: 0, maximum: 3 },
              explanation: { type: 'string' },
            },
            required: ['question', 'options', 'correctIndex', 'explanation'],
          },
        },
      },
      required: ['title', 'topic', 'questions'],
    },
  },
};

const modelCache = new Map();
const pendingToolCalls = new Map();
const NVIDIA_HOSTED_MODEL_ID = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const MAX_VISUAL_MEMORY_IMAGES = 32;
function applyHostedEndpointMetadata(provider, model) {
  if (provider !== 'nvidia' || model.id !== NVIDIA_HOSTED_MODEL_ID) return model;
  // NVIDIA's catalog list omits limits for this record. Prefer catalog fields when they exist;
  // otherwise use the endpoint-specific Build page (262K), not the model-card maximum (up to 1M).
  const hasCatalogContext = model.contextSource === 'provider-metadata';
  const hasCatalogOutput = Boolean(model.maxOutputTokens);
  return {
    ...model,
    contextLength: hasCatalogContext ? model.contextLength : 262144,
    contextSource: hasCatalogContext ? model.contextSource : 'nvidia-hosted-page',
    contextNote: hasCatalogContext ? model.contextNote : 'NVIDIA Build hosted model page lists 262K for this endpoint; the model card describes up to 1M for compatible deployments.',
    contextSourceUrl: hasCatalogContext ? model.contextSourceUrl : 'https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b',
    maxOutputTokens: hasCatalogOutput ? model.maxOutputTokens : 131072,
    outputSource: hasCatalogOutput ? model.outputSource : 'nvidia-hosted-api-reference',
    outputNote: hasCatalogOutput ? model.outputNote : 'NVIDIA Build API reference caps completion budgets at 131,072 tokens.',
    outputSourceUrl: hasCatalogOutput ? model.outputSourceUrl : 'https://build.nvidia.com/nvidia/nemotron-3.5-super-vl-120b-a12b/apireference',
  };
}
const chatLocks = new Map();
const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '18mb' }));

function validId(value) { return typeof value === 'string' && /^[a-f0-9-]{36}$/i.test(value); }
function chatPath(id) { return path.join(DATA_DIR, `${id}.json`); }
function readChat(id) {
  if (!validId(id)) return null;
  try { return JSON.parse(fs.readFileSync(chatPath(id), 'utf8')); } catch { return null; }
}
function atomicWrite(filePath, data) {
  const tempPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tempPath, filePath);
}
function saveChat(chat) {
  chat.updatedAt = new Date().toISOString();
  atomicWrite(chatPath(chat.id), chat);
}
function withChatLock(id, fn) {
  const previous = chatLocks.get(id) || Promise.resolve();
  const next = previous.catch(() => {}).then(fn);
  chatLocks.set(id, next.finally(() => { if (chatLocks.get(id) === next) chatLocks.delete(id); }));
  return next;
}
function addMessage(chat, message) {
  const saved = { id: randomUUID(), createdAt: new Date().toISOString(), ...message };
  chat.messages.push(saved);
  saveChat(chat);
  return saved;
}
function persistInterruptedAssistant(chat, text, res) {
  const partialText = String(text || '');
  if (!partialText.trim()) return null;
  const last = chat.messages.at(-1);
  if (last?.kind === 'assistant' && last.interrupted && last.text === partialText) return last;
  const message = addMessage(chat, { role: 'assistant', kind: 'assistant', text: partialText, interrupted: true });
  if (res && !res.destroyed && !res.writableEnded && res.writable) emitSse(res, 'assistant_message', { message });
  return message;
}
function json(res, status, body) { return res.status(status).json(body); }
function keyFor(provider) { return PROVIDERS[provider] ? process.env[PROVIDERS[provider].envKey] || '' : ''; }
function envQuote(value) { return JSON.stringify(String(value)); }
function writeProviderKey(provider, value) {
  const envKey = PROVIDERS[provider]?.envKey;
  if (!envKey) throw new Error('Provedor desconhecido.');
  const env = fs.existsSync(ENV_PATH) ? dotenv.parse(fs.readFileSync(ENV_PATH)) : {};
  env[envKey] = String(value || '').trim();
  const lines = ['# Tokens são locais. Não compartilhe este arquivo.'];
  for (const key of Object.values(PROVIDERS).map((entry) => entry.envKey)) lines.push(`${key}=${envQuote(env[key] || '')}`);
  fs.writeFileSync(ENV_PATH, `${lines.join('\n')}\n`, { mode: 0o600 });
  try { fs.chmodSync(ENV_PATH, 0o600); } catch { /* best effort on filesystems without POSIX modes */ }
  process.env[envKey] = env[envKey];
}
function safeError(error) {
  let text = error?.message || String(error);
  for (const provider of Object.values(PROVIDERS)) {
    const secret = process.env[provider.envKey];
    if (secret) text = text.split(secret).join('[chave omitida]');
  }
  text = text.replace(/(?:sk-or-v1-|sk-|nvapi-|AIza)[A-Za-z0-9._-]{8,}/g, '[chave omitida]');
  return text.slice(0, 1800);
}
async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(45000) });
  const text = await response.text();
  let parsed;
  try { parsed = text ? JSON.parse(text) : {}; } catch { parsed = { message: text }; }
  if (!response.ok) {
    const message = parsed?.error?.message || parsed?.message || `${response.status} ${response.statusText}`;
    throw new Error(`${response.status}: ${message}`);
  }
  return parsed;
}

function numOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.floor(number) : null;
}
function modelRecord(provider, item) {
  const id = item.id || item.name?.replace(/^models\//, '');
  const contextLength = numOrNull(item.context_length ?? item.contextLength ?? item.inputTokenLimit ?? item.max_model_len ?? item.context_window);
  const maxOutputTokens = numOrNull(item.top_provider?.max_completion_tokens ?? item.max_completion_tokens ?? item.max_output_tokens ?? item.outputTokenLimit ?? item.maxOutputTokens ?? item.max_output_tokens);
  const name = item.name && item.name !== id ? item.name : item.displayName || item.id || id;
  return {
    id,
    name,
    contextLength: contextLength || 1_000_000,
    contextSource: contextLength ? 'provider-metadata' : 'fallback-1m',
    maxOutputTokens,
    outputSource: maxOutputTokens ? 'provider-metadata' : 'app-default-131k',
    modalities: item.architecture?.input_modalities || item.input_modalities || item.inputModalities || [],
    metadata: item,
    provider,
  };
}

async function fetchProviderModels(provider, { force = false } = {}) {
  const cached = modelCache.get(provider);
  if (!force && cached && Date.now() - cached.time < 5 * 60 * 1000) return cached.value;
  if (provider === 'codex') {
    const models = await codexBridge.modelList();
    const normalized = models.map((item) => ({
      ...item,
      contextLength: 1_000_000,
      contextSource: 'fallback-1m',
      maxOutputTokens: null,
      outputSource: 'app-default-131k',
    }));
    modelCache.set(provider, { time: Date.now(), value: normalized });
    return normalized;
  }
  if (provider === 'gemini') {
    const key = keyFor(provider);
    if (!key) throw new Error('Adicione a chave do Gemini em Configurações.');
    const data = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key)}`);
    const models = (data.models || []).filter((item) => (item.supportedGenerationMethods || []).includes('generateContent'))
      .map((item) => modelRecord(provider, { ...item, id: item.name, name: item.displayName || item.name?.replace(/^models\//, '') }));
    modelCache.set(provider, { time: Date.now(), value: models });
    return models;
  }
  const config = PROVIDERS[provider];
  if (!config) throw new Error('Provedor desconhecido.');
  const apiKey = keyFor(provider);
  if (!apiKey && provider !== 'openrouter') throw new Error(`Adicione sua chave de ${config.label} em Configurações.`);
  const headers = apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
  const data = await fetchJson(config.modelsUrl, { headers });
  const rows = Array.isArray(data) ? data : (data.data || data.models || []);
  const models = rows.map((item) => applyHostedEndpointMetadata(provider, modelRecord(provider, item))).filter((item) => item.id);
  modelCache.set(provider, { time: Date.now(), value: models });
  return models;
}

async function getModelMetadata(provider, model) {
  try {
    const models = await fetchProviderModels(provider);
    const found = models.find((item) => item.id === model || item.id?.replace(/^models\//, '') === model?.replace(/^models\//, ''));
    if (found) return found;
  } catch { /* keep transparent fallback when the catalog is temporarily unavailable */ }
  return applyHostedEndpointMetadata(provider, {
    id: model,
    name: model,
    contextLength: 1_000_000,
    contextSource: 'fallback-1m',
    maxOutputTokens: null,
    outputSource: 'app-default-131k',
    modalities: [],
    provider,
  });
}

function toGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return { type: 'OBJECT', properties: {} };
  const allowed = new Set(['description', 'enum', 'format', 'nullable', 'required', 'properties', 'items', 'minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern', 'default']);
  const out = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type') {
      const types = { object: 'OBJECT', array: 'ARRAY', string: 'STRING', number: 'NUMBER', integer: 'INTEGER', boolean: 'BOOLEAN' };
      out.type = types[String(value).toLowerCase()] || value;
    } else if (key === 'properties' && value && typeof value === 'object') {
      out.properties = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, toGeminiSchema(child)]));
    } else if (key === 'items') out.items = toGeminiSchema(value);
    else if (allowed.has(key)) out[key] = value;
  }
  return out;
}

async function getToolDefinitions(selectedTools = []) {
  const definitions = [];
  const warnings = [];
  if (selectedTools.includes('quiz_gen')) definitions.push(QUIZ_TOOL);
  const needExa = selectedTools.some((name) => name.startsWith('exa_'));
  const needParallel = selectedTools.some((name) => name.startsWith('parallel_'));
  let exaTools = [];
  let parallelTools = [];
  if (needExa) {
    try { exaTools = await listMcpTools('exa'); }
    catch (error) { warnings.push(`Exa MCP indisponível: ${safeError(error)}`); }
  }
  if (needParallel) {
    try { parallelTools = await listMcpTools('parallel'); }
    catch (error) { warnings.push(`Parallel MCP indisponível: ${safeError(error)}`); }
  }
  const mcpDefs = internalToolsFromMcp(exaTools, parallelTools);
  for (const name of selectedTools) {
    const definition = mcpDefs.find((item) => item.function.name === name);
    if (definition) definitions.push(definition);
    else if (name !== 'quiz_gen') warnings.push(`A ferramenta ${name} não foi anunciada pelo MCP e não será enviada ao modelo.`);
  }
  definitions.toolWarnings = [...new Set(warnings)];
  return definitions;
}

function toolMapFromDefinitions(definitions) {
  return new Map(definitions.map((item) => [item.function.name, item]));
}
function functionToolsForOpenAI(definitions) { return definitions.map(({ type, function: fn }) => ({ type, function: fn })); }
function functionToolsForGemini(definitions) {
  return definitions.map((item) => ({
    name: item.function.name,
    description: item.function.description,
    parameters: toGeminiSchema(item.function.parameters),
  }));
}

async function readSseBody(response, onMessage, signal) {
  const reader = response.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) throw new Error('Geração cancelada.');
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || '';
      for (const event of events) {
        const data = event.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
        if (!data || data === '[DONE]') continue;
        try { await onMessage(JSON.parse(data)); } catch (error) {
          if (error instanceof SyntaxError) continue;
          throw error;
        }
      }
    }
  } finally { reader.releaseLock(); }
}

async function streamOpenAICompatible({ provider, model, modelInfo = null, messages, definitions, outputTokens, signal, onDelta, onThinking = () => {}, forceToolName = null, thinking = false }) {
  const config = PROVIDERS[provider];
  const apiKey = keyFor(provider);
  if (!apiKey) throw new Error(`Adicione sua chave de ${config.label} em Configurações.`);
  const payload = {
    model,
    messages,
    stream: true,
    stream_options: { include_usage: true },
  };
  if (provider === 'openai') payload.max_completion_tokens = outputTokens;
  else payload.max_tokens = outputTokens;
  const reasoning = reasoningOptions(provider, model, thinking, modelInfo);
  Object.assign(payload, reasoning);
  let effectiveEffort = provider === 'openrouter' ? reasoning.reasoning?.effort : reasoning.reasoning_effort;
  if (definitions.length) {
    payload.tools = functionToolsForOpenAI(definitions);
    payload.tool_choice = forceToolName
      ? { type: 'function', function: { name: forceToolName } }
      : 'auto';
    payload.parallel_tool_calls = !forceToolName;
  }
  const url = `${config.baseUrl}/chat/completions`;
  const requestOptions = {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    signal,
  };
  const sendRequest = () => fetch(url, { ...requestOptions, body: JSON.stringify(payload) });
  const readProviderError = async (response) => {
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { message: text }; }
    return data?.error?.message || data?.message || response.statusText;
  };
  let response = await sendRequest();
  if (!response.ok) {
    const firstError = await readProviderError(response);
    const advertised = extractSupportedThinkingEfforts(firstError);
    if (thinking && response.status < 500 && isThinkingEffortRejection(firstError)) {
      let candidates = adaptiveThinkingFallbacks(advertised.length ? advertised : modelInfo, effectiveEffort);
      const attempted = new Set(effectiveEffort ? [effectiveEffort] : []);
      let retryError = firstError;
      while (candidates.length) {
        const fallback = candidates.shift();
        if (attempted.has(fallback)) continue;
        if (signal?.aborted) throw new Error('Geração cancelada.');
        attempted.add(fallback);
        if (provider === 'openrouter') {
          payload.reasoning = { ...(payload.reasoning || {}), effort: fallback };
          delete payload.reasoning_effort;
        } else {
          payload.reasoning_effort = fallback;
        }
        effectiveEffort = fallback;
        response = await sendRequest();
        if (response.ok) break;
        retryError = await readProviderError(response);
        if (response.status >= 500 || !isThinkingEffortRejection(retryError)) {
          throw new Error(`${config.label} ${response.status}: ${retryError}`);
        }
        const retryAdvertised = extractSupportedThinkingEfforts(retryError);
        if (retryAdvertised.length) candidates = adaptiveThinkingFallbacks(retryAdvertised, effectiveEffort);
      }
      if (!response.ok) throw new Error(`${config.label} ${response.status}: ${retryError}`);
    } else {
      if (!thinking && advertised.length && !advertised.includes('none')) {
        throw new Error(`${config.label}: este modelo não aceita none; Thinking Off não pode ser garantido. ${firstError}`);
      }
      throw new Error(`${config.label} ${response.status}: ${firstError}`);
    }
  }
  let text = '';
  let thinkingText = '';
  const thinkingSources = new Set();
  const tools = new Map();
  let legacyTool = null;
  let usage = null;
  await readSseBody(response, async (chunk) => {
    if (chunk.usage) usage = chunk.usage;
    for (const choice of chunk.choices || []) {
      const delta = choice.delta || {};
      const returnedThinking = visibleThinkingDelta(delta);
      if (returnedThinking.text) {
        const remaining = Math.max(0, 64_000 - thinkingText.length);
        const fragment = returnedThinking.text.slice(0, remaining);
        if (fragment) {
          thinkingText += fragment;
          thinkingSources.add(returnedThinking.source);
          onThinking(fragment, returnedThinking.source);
        }
      }
      if (typeof delta.content === 'string' && delta.content) {
        text += delta.content;
        onDelta(delta.content);
      }
      for (const call of delta.tool_calls || []) {
        const index = call.index ?? tools.size;
        const current = tools.get(index) || { id: '', type: 'function', function: { name: '', arguments: '' } };
        if (call.id) current.id = call.id;
        if (call.type) current.type = call.type;
        if (call.function?.name) current.function.name += call.function.name;
        const argumentPart = call.function?.arguments;
        if (typeof argumentPart === 'string') current.function.arguments += argumentPart;
        else if (argumentPart !== undefined && argumentPart !== null) current.function.arguments += JSON.stringify(argumentPart);
        tools.set(index, current);
      }
      // Some Lite/OpenAI-compatible endpoints still emit the legacy function_call
      // delta instead of tool_calls. Normalize it into the same execution path.
      if (delta.function_call && !tools.size) {
        legacyTool ||= { id: randomUUID(), type: 'function', function: { name: '', arguments: '' } };
        if (delta.function_call.name) legacyTool.function.name += delta.function_call.name;
        const legacyArguments = delta.function_call.arguments;
        if (typeof legacyArguments === 'string') legacyTool.function.arguments += legacyArguments;
        else if (legacyArguments !== undefined && legacyArguments !== null) legacyTool.function.arguments += JSON.stringify(legacyArguments);
      }
    }
  }, signal);
  const toolCalls = [...tools.entries()].sort((a, b) => a[0] - b[0]).map(([, item]) => item);
  if (!toolCalls.length && legacyTool?.function.name) toolCalls.push(legacyTool);
  return { text, toolCalls, thinking: thinkingText, thinkingSource: [...thinkingSources].join(', ') || null, thinkingEffort: effectiveEffort || null, usage: usage ? {
    promptTokens: usage.prompt_tokens ?? usage.input_tokens ?? null,
    completionTokens: usage.completion_tokens ?? usage.output_tokens ?? null,
    totalTokens: usage.total_tokens ?? null,
    raw: usage,
  } : null };
}

async function streamGemini({ model, contents, system, definitions, outputTokens, signal, apiKey, onDelta, forceToolName = null, thinking = false }) {
  if (!apiKey) throw new Error('Adicione sua chave do Gemini em Configurações.');
  const cleanModel = String(model).replace(/^models\//, '');
  const thinkingConfig = geminiThinkingConfig(model, thinking);
  const thinkingEffort = thinkingConfig?.thinkingLevel?.toLowerCase() || (thinkingConfig?.thinkingBudget ? 'low' : 'none');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(apiKey)}`;
  const payload = {
    contents,
    systemInstruction: { parts: [{ text: system }] },
    generationConfig: { maxOutputTokens: outputTokens, ...(thinkingConfig ? { thinkingConfig } : {}) },
  };
  if (definitions.length) {
    payload.tools = [{ functionDeclarations: functionToolsForGemini(definitions) }];
    if (forceToolName) payload.toolConfig = { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: [forceToolName] } };
  }
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' }, body: JSON.stringify(payload), signal });
  if (!response.ok) {
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { message: text }; }
    throw new Error(`Gemini ${response.status}: ${data?.error?.message || data?.message || response.statusText}`);
  }
  let text = '';
  let usage = null;
  let providerPart = null;
  const functionCalls = new Map();
  await readSseBody(response, async (chunk) => {
    const candidate = chunk.candidates?.[0];
    const parts = candidate?.content?.parts || [];
    for (const part of parts) {
      // Gemini marks private reasoning parts with thought:true. Never stream or persist those tokens.
      if (part.thought !== true && typeof part.text === 'string' && part.text) {
        text += part.text;
        onDelta(part.text);
      }
      if (part.thought === true) continue;
      if (part.functionCall?.name) {
        const name = part.functionCall.name;
        const existing = functionCalls.get(name) || { name, args: {} };
        existing.args = { ...existing.args, ...(part.functionCall.args || {}) };
        functionCalls.set(name, existing);
      }
    }
    if (parts.some((part) => part.thought !== true && part.functionCall)) {
      const existingParts = providerPart?.parts || [];
      const nextParts = [...existingParts];
      for (const part of parts) {
        if (part.thought === true) continue;
        if (part.functionCall?.name) {
          const i = nextParts.findIndex((entry) => entry.functionCall?.name === part.functionCall.name);
          if (i >= 0) nextParts[i] = { ...nextParts[i], ...part, functionCall: { ...nextParts[i].functionCall, ...part.functionCall, args: { ...nextParts[i].functionCall.args, ...part.functionCall.args } } };
          else nextParts.push(part);
        }
      }
      providerPart = { role: candidate?.content?.role || 'model', parts: nextParts };
    }
    if (chunk.usageMetadata) usage = chunk.usageMetadata;
  }, signal);
  return {
    text,
    thinking: '',
    thinkingSource: null,
    toolCalls: [...functionCalls.values()].map((call) => ({ id: randomUUID(), type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })),
    providerPart,
    usage: usage ? {
      promptTokens: usage.promptTokenCount ?? null,
      completionTokens: usage.candidatesTokenCount ?? null,
      totalTokens: usage.totalTokenCount ?? null,
      raw: usage,
    } : null,
    thinkingEffort,
  };
}

function estimateTokens(text) { return Math.max(1, Math.ceil(String(text || '').length / 4)); }
function isTextAttachment(mime, name) {
  return (mime || '').startsWith('text/') || /\.(txt|md|markdown|csv|json|xml|html|css|js|ts|py|yaml|yml|log|sql)$/i.test(name || '');
}
function getStoredAttachment(chatId, attachment) {
  if (!attachment?.storage || !validId(chatId)) return null;
  const fileName = path.basename(attachment.storage);
  const absolute = path.join(UPLOADS_DIR, chatId, fileName);
  try { return fs.readFileSync(absolute); } catch { return null; }
}
function userTextWithFiles(chatId, message) {
  let text = message.text || '';
  for (const attachment of message.attachments || []) {
    if (attachment.mimeType?.startsWith('image/')) continue;
    if (!isTextAttachment(attachment.mimeType, attachment.name)) {
      text += `\n\n[Arquivo anexado: ${attachment.name} (${attachment.mimeType || 'tipo desconhecido'}). O arquivo foi salvo localmente; este conector não extrai o conteúdo desse formato.]`;
      continue;
    }
    const data = getStoredAttachment(chatId, attachment);
    if (!data) continue;
    text += `\n\n[Conteúdo do arquivo ${attachment.name}]\n${data.toString('utf8').slice(0, 100000)}\n[Fim do arquivo ${attachment.name}]`;
  }
  return text;
}
function attachmentImageData(chatId, attachment) {
  if (!attachment?.mimeType?.startsWith('image/')) return null;
  const data = getStoredAttachment(chatId, attachment);
  return data ? `data:${attachment.mimeType};base64,${data.toString('base64')}` : null;
}
function collectChatImages(chat) {
  const images = [];
  for (const [messageIndex, message] of (chat.messages || []).entries()) {
    if (message.kind !== 'user') continue;
    for (const [attachmentIndex, attachment] of (message.attachments || []).entries()) {
      if (!attachment.mimeType?.startsWith('image/')) continue;
      const filePath = attachment.storage ? path.join(UPLOADS_DIR, chat.id, path.basename(attachment.storage)) : '';
      images.push({
        attachmentId: attachment.id,
        attachment,
        message,
        messageIndex,
        attachmentIndex,
        available: Boolean(filePath && fs.existsSync(filePath)),
      });
    }
  }
  return images;
}
function createVisualPlan(chat, provider, model, modelInfo, forceTextOnly = false) {
  const images = collectChatImages(chat);
  const supportsImages = !forceTextOnly && modelSupportsImages(provider, model, modelInfo);
  const visibleMessageIds = new Set(recentMessages(chat).map((message) => message.id));
  const available = images.filter((item) => item.available && visibleMessageIds.has(item.message.id));
  const visualAttachmentIds = selectVisualContextImages(available, supportsImages, MAX_VISUAL_CONTEXT_IMAGES);
  return { images, supportsImages, visualAttachmentIds, forceTextOnly };
}
function cleanVisualSummary(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 600);
}
function imageSummaryLine(item) {
  const name = String(item.attachment.name || 'imagem anexada').slice(0, 120);
  const summary = cleanVisualSummary(item.attachment.visualSummary);
  return summary
    ? `Imagem “${name}”: ${summary}`
    : `Imagem “${name}”: não foi possível gerar um resumo visual confiável. O conteúdo não foi enviado visualmente; não infira detalhes. Se forem necessários, peça para a pessoa reenviar a imagem.`;
}
function visualContextText(plan) {
  const omitted = plan.images.filter((item) => !plan.visualAttachmentIds.has(item.attachmentId));
  if (!omitted.length) return '';
  const included = omitted.slice(-MAX_VISUAL_MEMORY_IMAGES);
  const lines = included.map((item) => {
    const original = String(item.message.text || '').replace(/\s+/g, ' ').trim().slice(0, 240);
    return `- Mensagem original: “${original || 'sem texto'}”. ${imageSummaryLine(item)}`;
  });
  if (omitted.length > included.length) lines.unshift(`- ${omitted.length - included.length} imagens ainda mais antigas foram omitidas deste resumo; não invente o conteúdo delas.`);
  return `\n\n[CONTEXTO VISUAL — as imagens listadas abaixo não estão sendo enviadas como pixels. Use somente os resumos observáveis; se faltarem detalhes, peça a imagem novamente.]\n${lines.join('\n')}`;
}
async function captionImageWithNvidia(chat, attachment, signal) {
  const apiKey = keyFor('nvidia');
  if (!apiKey) return null;
  const imageUrl = attachmentImageData(chat.id, attachment);
  if (!imageUrl) return null;
  const timeoutSignal = AbortSignal.timeout(45000);
  const requestSignal = signal && typeof AbortSignal.any === 'function'
    ? AbortSignal.any([signal, timeoutSignal])
    : signal || timeoutSignal;
  const response = await fetch(`${PROVIDERS.nvidia.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
    signal: requestSignal,
    body: JSON.stringify({
      model: NVIDIA_HOSTED_MODEL_ID,
      stream: false,
      max_tokens: 160,
      temperature: 0.1,
      reasoning_effort: 'none',
      messages: [
        { role: 'system', content: 'Descreva a imagem em português do Brasil em no máximo duas frases curtas (até 45 palavras). Use somente detalhes claramente visíveis. Não deduza identidade, intenção, local, data ou fatos que não estejam explícitos. Se algo não puder ser lido ou identificado com segurança, diga isso. Produza apenas a descrição, sem raciocínio ou prefácio.' },
        { role: 'user', content: [
          { type: 'text', text: `Faça um resumo visual fiel desta imagem anexada${attachment.name ? ` (“${String(attachment.name).slice(0, 120)}”)` : ''}.` },
          { type: 'image_url', image_url: { url: imageUrl } },
        ] },
      ],
    }),
  });
  if (!response.ok) return null;
  const data = await response.json().catch(() => null);
  const content = data?.choices?.[0]?.message?.content;
  const text = Array.isArray(content)
    ? content.filter((part) => typeof part?.text === 'string').map((part) => part.text).join(' ')
    : content;
  return cleanVisualSummary(text);
}
async function ensureVisualSummaries(chat, plan, signal, res) {
  const candidates = plan.images
    .filter((item) => !plan.visualAttachmentIds.has(item.attachmentId))
    .slice(-MAX_VISUAL_MEMORY_IMAGES)
    .filter((item) => needsImageSummary(item.attachment));
  if (!candidates.length || !keyFor('nvidia')) return { summarized: 0, attempted: 0 };
  emitSse(res, 'image_context', { stage: 'summarizing', count: candidates.length, model: NVIDIA_HOSTED_MODEL_ID });
  let cursor = 0;
  let summarized = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      if (signal?.aborted) throw new Error('Geração cancelada.');
      const item = candidates[cursor++];
      try {
        const summary = await captionImageWithNvidia(chat, item.attachment, signal);
        if (summary) {
          item.attachment.visualSummary = summary;
          item.attachment.visualSummaryStatus = 'ready';
          item.attachment.visualSummaryModel = NVIDIA_HOSTED_MODEL_ID;
          item.attachment.visualSummaryAt = new Date().toISOString();
          delete item.attachment.visualSummaryAttemptedAt;
          summarized += 1;
        } else {
          item.attachment.visualSummaryStatus = 'unavailable';
          item.attachment.visualSummaryAttemptedAt = new Date().toISOString();
        }
      } catch (error) {
        if (signal?.aborted) throw error;
        item.attachment.visualSummaryStatus = 'unavailable';
        item.attachment.visualSummaryAttemptedAt = new Date().toISOString();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, candidates.length) }, worker));
  saveChat(chat);
  emitSse(res, 'image_context', { stage: 'ready', count: candidates.length, summarized, model: NVIDIA_HOSTED_MODEL_ID });
  return { summarized, attempted: candidates.length };
}
function recentMessages(chat) {
  const visible = chat.messages.filter((message) => message.kind !== 'compact_note');
  const limit = chat.contextSummary ? 24 : 40;
  let slice = visible.slice(-limit);
  if (slice.length && slice[0].kind === 'tool_result') {
    const index = visible.findIndex((message) => message.id === slice[0].id);
    while (index > 0 && visible[index - 1]?.kind === 'tool_result') slice.unshift(visible[index - 1]);
    if (index > 0 && visible[index - 1]?.kind !== 'tool_call') slice.unshift(visible[index - 1]);
    else if (index > 0 && visible[index - 1]?.kind === 'tool_call') slice.unshift(visible[index - 1]);
  }
  return slice;
}
function compactedSystemPrompt(base, chat) {
  const summary = chat.contextSummary ? `\n\n[RESUMO DE CONTEXTO COMPACTADO — use como memória das mensagens antigas]\n${chat.contextSummary}\n[As mensagens mais recentes seguem abaixo.]` : '';
  return `${base}${summary}\n\nResponda em Markdown limpo. Use LaTeX entre $...$ ou $$...$$ para matemática. Preserve precisão e não invente fontes. Se uma ferramenta for necessária, use-a em vez de simular uma busca. Quando a pessoa pedir para criar um quiz e a ferramenta quiz_gen estiver disponível, chame quiz_gen imediatamente com o quiz completo e estruturado; o aplicativo exibirá uma tela de confirmação antes de executar a ferramenta. Não peça confirmação em texto nem simule o quiz sem usar a ferramenta.`;
}
function systemFor(persona, chat, visualPlan = null, definitions = [], temporalContext = '') {
  const base = compactedSystemPrompt(`${persona.systemPrompt}\n\nVocê é ${persona.name}. Personalidade: ${persona.tagline}`, chat);
  const visual = visualPlan ? visualContextText(visualPlan) : '';
  const visualPolicy = visual ? 'Resumos visuais são parciais: não preencha lacunas com suposições. Se a pessoa pedir um detalhe ausente, solicite que reenvie a imagem.' : '';
  return [base, visual, visualPolicy, temporalContext, toolPolicyText(definitions)].filter(Boolean).join('\n\n');
}
function mapOpenAIMessages(chat, system, visualPlan = null) {
  const messages = [{ role: 'system', content: system }];
  for (const message of recentMessages(chat)) {
    if (message.kind === 'user') {
      const text = userTextWithFiles(chat.id, message);
      const content = [];
      content.push({ type: 'text', text });
      for (const attachment of message.attachments || []) {
        if (!visualPlan?.visualAttachmentIds?.has(attachment.id)) continue;
        const url = attachmentImageData(chat.id, attachment);
        if (url) content.push({ type: 'image_url', image_url: { url } });
      }
      messages.push({ role: 'user', content: content.length === 1 ? text : content });
    } else if (message.kind === 'assistant') {
      messages.push({ role: 'assistant', content: message.text || '' });
    } else if (message.kind === 'tool_call') {
      messages.push({
        role: 'assistant',
        tool_calls: (message.tools || []).map((tool) => ({
          id: tool.id,
          type: 'function',
          function: { name: tool.name, arguments: JSON.stringify(tool.args || {}) },
        })),
      });
    } else if (message.kind === 'tool_result') {
      messages.push({ role: 'tool', tool_call_id: message.toolCallId, name: message.name, content: JSON.stringify(message.result ?? {}) });
    }
  }
  return messages;
}
function mapGeminiContents(chat, visualPlan = null) {
  const contents = [];
  for (const message of recentMessages(chat)) {
    if (message.kind === 'user') {
      const parts = [{ text: userTextWithFiles(chat.id, message) }];
      for (const attachment of message.attachments || []) {
        if (!attachment.mimeType?.startsWith('image/') || !visualPlan?.visualAttachmentIds?.has(attachment.id)) continue;
        const data = getStoredAttachment(chat.id, attachment);
        if (data) parts.push({ inlineData: { mimeType: attachment.mimeType, data: data.toString('base64') } });
      }
      contents.push({ role: 'user', parts });
    } else if (message.kind === 'assistant') {
      if (message.text) contents.push({ role: 'model', parts: [{ text: message.text }] });
    } else if (message.kind === 'tool_call' && message.providerPart) {
      contents.push(message.providerPart);
    } else if (message.kind === 'tool_call') {
      contents.push({ role: 'model', parts: (message.tools || []).map((tool) => ({ functionCall: { name: tool.name, args: tool.args || {} } })) });
    } else if (message.kind === 'tool_result') {
      contents.push({ role: 'user', parts: [{ functionResponse: { name: message.name, response: message.result ?? {} } }] });
    }
  }
  return contents;
}
function jsonText(value) { return typeof value === 'string' ? value : JSON.stringify(value, null, 2); }
function emitSse(res, event, data) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}
function startSse(res) {
  res.status(200);
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders?.();
  res.write(': connected\n\n');
}

function providerStatus() {
  return Object.entries(PROVIDERS).map(([id, entry]) => ({ id, label: entry.label, connected: Boolean(keyFor(id)), envKey: entry.envKey }));
}

app.get('/api/health', (_req, res) => res.json({ ok: true, app: 'Itsuki AI' }));
app.get('/api/config', (_req, res) => res.json({
  providers: providerStatus(),
  codex: { connected: false, label: 'OpenAI Codex' },
  outputTokens: 131072,
  contextFallback: 1_000_000,
}));
app.post('/api/providers/:provider/key', (req, res) => {
  const { provider } = req.params;
  if (!PROVIDERS[provider]) return json(res, 404, { error: 'Provedor desconhecido.' });
  try {
    const key = String(req.body?.key || '').trim();
    writeProviderKey(provider, key);
    modelCache.delete(provider);
    return res.json({ ok: true, connected: Boolean(key) });
  } catch (error) { return json(res, 400, { error: safeError(error) }); }
});
app.get('/api/providers/:provider/models', async (req, res) => {
  const provider = req.params.provider;
  try {
    const models = await fetchProviderModels(provider, { force: req.query.refresh === '1' });
    return res.json({ provider, models, fetchedAt: new Date().toISOString(), source: provider === 'openrouter' ? 'OpenRouter Models API' : provider === 'nvidia' ? 'NVIDIA NIM Models API' : provider === 'openai' ? 'OpenAI Models API' : provider === 'gemini' ? 'Gemini Models API' : 'Codex app-server model/list' });
  } catch (error) { return json(res, 502, { error: safeError(error) }); }
});
app.get('/api/codex/status', async (_req, res) => {
  const status = await codexBridge.status();
  return res.json({ ...status, login: codexBridge.login });
});
app.post('/api/codex/login/start', async (_req, res) => {
  try {
    const login = await codexBridge.startDeviceLogin();
    return res.json({ ok: true, ...login });
  } catch (error) { return json(res, 502, { error: safeError(error), installHint: 'Instale o Codex CLI oficial neste computador: npm install -g @openai/codex' }); }
});
app.post('/api/codex/logout', async (_req, res) => {
  try { return res.json(await codexBridge.logout()); }
  catch (error) { return json(res, 502, { error: safeError(error) }); }
});

app.get('/api/mcp/status', async (_req, res) => {
  const servers = await Promise.all(mcpServerInfo().map(async (server) => {
    try {
      const tools = await listMcpTools(server.id, { force: true });
      return { ...server, connected: true, tools: tools.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.inputSchema || tool.input_schema })) };
    } catch (error) { return { ...server, connected: false, error: safeError(error), tools: [] }; }
  }));
  return res.json({ servers, quiz: { id: 'quiz_gen', connected: true, name: 'Quiz' } });
});

function defaultPersonalityList() { return DEFAULT_PERSONAS.map(({ systemPrompt, ...publicPersona }) => publicPersona); }
function customPersonalities() {
  let folders = [];
  try { folders = fs.readdirSync(CUSTOM_PERSONA_DIR, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => entry.name); } catch { return []; }
  const personas = [];
  for (const id of folders) {
    try {
      const folder = path.join(CUSTOM_PERSONA_DIR, id);
      const data = JSON.parse(fs.readFileSync(path.join(folder, 'persona.json'), 'utf8'));
      personas.push({ id, name: data.name, tagline: data.tagline || 'Personalidade personalizada.', avatar: `/api/personas/${encodeURIComponent(id)}/avatar`, badge: 'Custom', custom: true });
    } catch { /* ignore partial upload */ }
  }
  return personas;
}
function getPersonality(id) {
  const builtin = DEFAULT_PERSONAS.find((persona) => persona.id === id);
  if (builtin) return builtin;
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) return DEFAULT_PERSONAS[0];
  try {
    const folder = path.join(CUSTOM_PERSONA_DIR, id);
    const data = JSON.parse(fs.readFileSync(path.join(folder, 'persona.json'), 'utf8'));
    const systemPrompt = fs.readFileSync(path.join(folder, 'system.md'), 'utf8');
    return { id, name: data.name, tagline: data.tagline || '', avatar: `/api/personas/${id}/avatar`, badge: 'Custom', custom: true, systemPrompt };
  } catch { return DEFAULT_PERSONAS[0]; }
}
app.get('/api/personalities', (_req, res) => res.json({ personalities: [...defaultPersonalityList(), ...customPersonalities()] }));
app.get('/api/personas/:id/avatar', (req, res) => {
  const id = req.params.id;
  if (!/^[a-f0-9-]{36}$/i.test(id)) return res.sendStatus(404);
  try {
    const folder = path.join(CUSTOM_PERSONA_DIR, id);
    const meta = JSON.parse(fs.readFileSync(path.join(folder, 'persona.json'), 'utf8'));
    const file = path.join(folder, path.basename(meta.avatarFile || 'avatar.png'));
    if (!fs.existsSync(file)) return res.sendStatus(404);
    res.set('Cache-Control', 'private, max-age=3600');
    return res.type(path.extname(file)).sendFile(file);
  } catch { return res.sendStatus(404); }
});
app.post('/api/personalities', (req, res) => {
  const { name, tagline, prompt, avatarData, avatarName } = req.body || {};
  if (!String(name || '').trim() || !String(prompt || '').trim() || !String(avatarData || '').startsWith('data:image/')) return json(res, 400, { error: 'Informe nome, prompt Markdown e uma imagem de avatar.' });
  if (String(prompt).length > 100_000) return json(res, 413, { error: 'O arquivo Markdown é muito grande (limite 100 KB).' });
  const match = String(avatarData).match(/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
  if (!match) return json(res, 400, { error: 'Formato de imagem inválido. Use PNG, JPG, WEBP ou GIF.' });
  const image = Buffer.from(match[2], 'base64');
  if (image.length > 4 * 1024 * 1024) return json(res, 413, { error: 'Avatar acima de 4 MB.' });
  const id = randomUUID();
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[match[1].toLowerCase()] || 'png';
  const folder = path.join(CUSTOM_PERSONA_DIR, id);
  fs.mkdirSync(folder, { recursive: true });
  const avatarFile = `avatar.${ext}`;
  fs.writeFileSync(path.join(folder, avatarFile), image, { mode: 0o600 });
  fs.writeFileSync(path.join(folder, 'system.md'), String(prompt), { mode: 0o600 });
  fs.writeFileSync(path.join(folder, 'persona.json'), JSON.stringify({ name: String(name).trim().slice(0, 48), tagline: String(tagline || '').trim().slice(0, 100), avatarFile, originalAvatarName: path.basename(String(avatarName || avatarFile)) }, null, 2), { mode: 0o600 });
  return res.status(201).json({ ok: true, personality: customPersonalities().find((persona) => persona.id === id) });
});
app.delete('/api/personalities/:id', (req, res) => {
  const id = req.params.id;
  if (DEFAULT_PERSONAS.some((persona) => persona.id === id) || !/^[a-f0-9-]{36}$/i.test(id)) return json(res, 403, { error: 'As personalidades padrão não podem ser removidas.' });
  const folder = path.join(CUSTOM_PERSONA_DIR, id);
  if (!fs.existsSync(folder)) return res.sendStatus(404);
  fs.rmSync(folder, { recursive: true, force: true });
  return res.json({ ok: true });
});

app.get('/api/chats', (_req, res) => {
  const rows = [];
  for (const file of fs.readdirSync(DATA_DIR).filter((name) => name.endsWith('.json'))) {
    try {
      const chat = JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8'));
      rows.push({ id: chat.id, title: chat.title, updatedAt: chat.updatedAt, createdAt: chat.createdAt, personalityId: chat.personalityId, provider: chat.provider, model: chat.model, messageCount: chat.messages?.length || 0 });
    } catch { /* skip corrupt files */ }
  }
  rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return res.json({ chats: rows });
});
app.post('/api/chats', (req, res) => {
  const id = randomUUID();
  const chat = {
    id,
    title: 'Novo chat',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    personalityId: getPersonality(req.body?.personalityId).id,
    provider: req.body?.provider || 'openrouter',
    model: req.body?.model || null,
    messages: [],
    contextSummary: '',
    contextUsage: null,
    codexThreadId: null,
  };
  saveChat(chat);
  return res.status(201).json({ chat: { id, title: chat.title, createdAt: chat.createdAt, updatedAt: chat.updatedAt, personalityId: chat.personalityId } });
});
app.get('/api/chats/:id', (req, res) => {
  const chat = readChat(req.params.id);
  if (!chat) return res.sendStatus(404);
  const total = chat.messages.length;
  const limit = Math.max(1, Math.min(160, Number(req.query.limit) || 80));
  const requestedBefore = req.query.before === undefined ? total : Math.max(0, Math.min(total, Number(req.query.before) || 0));
  const end = requestedBefore;
  const start = Math.max(0, end - limit);
  return res.json({ chat: { ...chat, messages: chat.messages.slice(start, end) }, page: { start, end, total, hasMore: start > 0, nextBefore: start > 0 ? start : null } });
});
app.patch('/api/chats/:id', (req, res) => {
  const chat = readChat(req.params.id);
  if (!chat) return res.sendStatus(404);
  if (req.body?.personalityId) chat.personalityId = getPersonality(req.body.personalityId).id;
  if (req.body?.provider) chat.provider = String(req.body.provider).slice(0, 40);
  if (req.body?.model !== undefined) chat.model = req.body.model;
  if (req.body?.title) chat.title = String(req.body.title).trim().slice(0, 80) || chat.title;
  saveChat(chat);
  return res.json({ ok: true, chat: { id: chat.id, title: chat.title, personalityId: chat.personalityId, provider: chat.provider, model: chat.model } });
});
app.delete('/api/chats/:id', (req, res) => {
  const id = req.params.id;
  if (!validId(id) || !fs.existsSync(chatPath(id))) return res.sendStatus(404);
  fs.rmSync(chatPath(id), { force: true });
  fs.rmSync(path.join(UPLOADS_DIR, id), { recursive: true, force: true });
  return res.json({ ok: true });
});

app.post('/api/chats/:id/attachments', (req, res) => {
  const chat = readChat(req.params.id);
  if (!chat) return res.sendStatus(404);
  const files = Array.isArray(req.body?.files) ? req.body.files : [];
  if (!files.length) return json(res, 400, { error: 'Nenhum arquivo enviado.' });
  if (files.length > 8) return json(res, 413, { error: 'Envie até 8 arquivos por vez.' });
  const directory = path.join(UPLOADS_DIR, chat.id);
  fs.mkdirSync(directory, { recursive: true });
  let totalBytes = 0;
  const saved = [];
  for (const file of files) {
    const match = String(file.data || '').match(/^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return json(res, 400, { error: `Arquivo inválido: ${file.name || 'sem nome'}.` });
    const content = Buffer.from(match[2], 'base64');
    totalBytes += content.length;
    if (content.length > 12 * 1024 * 1024 || totalBytes > 14 * 1024 * 1024) return json(res, 413, { error: 'Limite de 12 MB por arquivo e 14 MB por envio.' });
    const id = randomUUID();
    const mimeType = match[1].slice(0, 120);
    const extension = path.extname(String(file.name || '')).replace(/[^.a-zA-Z0-9]/g, '').slice(0, 12) || '.bin';
    const storage = `${id}${extension}`;
    fs.writeFileSync(path.join(directory, storage), content, { mode: 0o600 });
    saved.push({ id, name: path.basename(String(file.name || `arquivo${extension}`)).slice(0, 160), mimeType, size: content.length, storage, url: `/api/attachments/${chat.id}/${id}` });
  }
  return res.status(201).json({ attachments: saved });
});
app.get('/api/attachments/:chatId/:attachmentId', (req, res) => {
  const { chatId, attachmentId } = req.params;
  const chat = readChat(chatId);
  if (!chat) return res.sendStatus(404);
  const attachment = chat.messages.flatMap((message) => message.attachments || []).find((item) => item.id === attachmentId);
  // Newly uploaded, not-yet-sent attachments are also returned only after a message references them.
  if (!attachment) return res.sendStatus(404);
  const data = getStoredAttachment(chatId, attachment);
  if (!data) return res.sendStatus(404);
  res.set({ 'Content-Type': attachment.mimeType || 'application/octet-stream', 'Content-Length': String(data.length), 'Cache-Control': 'private, max-age=86400', 'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(attachment.name)}` });
  return res.send(data);
});
function resolveSelectedAttachments(chat, attachmentIds, attachmentMeta = {}, allowedExisting = []) {
  const ids = Array.isArray(attachmentIds) ? [...new Set(attachmentIds.map(String))] : [];
  if (ids.length > 8) throw new Error('Limite de 8 anexos por mensagem.');
  const directory = path.join(UPLOADS_DIR, chat.id);
  return ids.map((id) => {
    if (!/^[a-f0-9-]{36}$/i.test(id)) throw new Error('Um anexo selecionado tem um identificador inválido.');
    const existing = allowedExisting.find((attachment) => attachment.id === id);
    if (existing) return existing;
    let candidate = '';
    try { candidate = fs.readdirSync(directory).find((file) => file.startsWith(`${id}.`)) || ''; } catch { /* no uploads yet */ }
    if (!candidate) throw new Error('Um anexo selecionado não foi encontrado. Adicione-o novamente e tente outra vez.');
    const storage = path.basename(candidate);
    const size = fs.statSync(path.join(directory, storage)).size;
    return {
      id,
      name: path.basename(String(attachmentMeta?.[id]?.name || candidate)).slice(0, 160),
      mimeType: String(attachmentMeta?.[id]?.mimeType || 'application/octet-stream').slice(0, 120),
      size,
      storage,
      url: `/api/attachments/${chat.id}/${id}`,
    };
  });
}

function createMcpInfoMessage(toolName, serverName, result, callId, args) {
  return {
    role: 'tool', kind: 'tool_result', toolCallId: callId, name: toolName,
    args, result, text: typeof result === 'string' ? result : jsonText(result), server: serverName,
  };
}
function quizValidation(args) {
  const questions = Array.isArray(args?.questions) ? args.questions.slice(0, 8) : [];
  if (!questions.length) throw new Error('O quiz não contém perguntas.');
  return {
    title: String(args.title || 'Quiz').slice(0, 120),
    topic: String(args.topic || '').slice(0, 250),
    questions: questions.map((question, index) => {
      const options = Array.isArray(question.options) ? question.options.slice(0, 4).map((option) => String(option).slice(0, 500)) : [];
      if (options.length !== 4) throw new Error(`A pergunta ${index + 1} precisa de 4 alternativas.`);
      const correctIndex = Number(question.correctIndex);
      if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex > 3) throw new Error(`A pergunta ${index + 1} tem resposta correta inválida.`);
      return { question: String(question.question || '').slice(0, 1200), options, correctIndex, explanation: String(question.explanation || '').slice(0, 1400) };
    }),
  };
}
async function executeTool(toolName, args, definition) {
  if (toolName === 'quiz_gen') return { approved: true, quiz: quizValidation(args) };
  const mapping = definition?.mcp;
  if (!mapping) throw new Error(`Ferramenta desconhecida: ${toolName}`);
  const result = await callMcpTool(mapping.server, mapping.tool, args);
  return result;
}
function awaitToolDecision(toolCallId, res, signal, timeoutMs = 5 * 60 * 1000) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingToolCalls.delete(toolCallId);
      resolve(false);
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      const pending = pendingToolCalls.get(toolCallId);
      if (pending) pending.resolve(false);
      pendingToolCalls.delete(toolCallId);
    };
    pendingToolCalls.set(toolCallId, {
      chatId: null,
      resolve: (value) => { cleanup(); resolve(Boolean(value)); },
    });
    signal?.addEventListener('abort', abort, { once: true });
  });
}
app.post('/api/chats/:id/tools/:toolCallId/decision', (req, res) => {
  const pending = pendingToolCalls.get(req.params.toolCallId);
  if (!pending || pending.chatId !== req.params.id) return json(res, 404, { error: 'Essa confirmação não está mais pendente.' });
  pending.resolve(Boolean(req.body?.approve));
  pendingToolCalls.delete(req.params.toolCallId);
  return res.json({ ok: true });
});

function modelOutputLimit(meta, requested) {
  const requestedTokens = Math.max(1, Math.min(131072, Number(requested) || 131072));
  return meta.maxOutputTokens ? Math.min(requestedTokens, meta.maxOutputTokens) : requestedTokens;
}
function toolCallsFromGemini(result) {
  return result.toolCalls || [];
}
function requestsInteractiveQuiz(text) {
  const source = String(text || '');
  const quizMention = /\b(?:quiz|question[aá]rio|prova objetiva|perguntas? de m[uú]ltipla escolha)\b/i.test(source);
  const createIntent = /\b(?:crie|criar|cria|faça|faca|faz|fazer|gere|gerar|gera|monte|montar|monta|elabore|prepare|aplique|passe|quero|gostaria|preciso|me teste|me testa|quiz\s+me|test\s+me|create|make|generate|build|give|provide)\b/i.test(source)
    || /\b(?:use|utilize|chame|invoke)\b[\s\S]{0,40}\bquiz_gen\b/i.test(source);
  return quizMention && createIntent;
}
function forcedToolForChat(chat, definitions) {
  const latestUserIndex = chat.messages.map((message) => message.kind).lastIndexOf('user');
  if (latestUserIndex < 0) return null;
  const text = userTextWithFiles(chat.id, chat.messages[latestUserIndex]);
  const callsSinceUser = chat.messages.slice(latestUserIndex + 1)
    .filter((message) => message.kind === 'tool_call')
    .flatMap((message) => (message.tools || []).map((tool) => tool.name));
  if (definitions.some((definition) => definition.function.name === 'quiz_gen')
    && requestsInteractiveQuiz(text) && !callsSinceUser.includes('quiz_gen')) return 'quiz_gen';
  return forcedWebTool(text, definitions, callsSinceUser);
}
async function callModelOnce(provider, model, messages, system, definitions, outputTokens, signal) {
  if (provider === 'gemini') {
    const chat = { messages, contextSummary: '' };
    const modelContents = [];
    for (const message of messages) {
      if (message.role === 'system') continue;
      if (message.role === 'user') modelContents.push({ role: 'user', parts: [{ text: message.content }] });
      else if (message.role === 'assistant') modelContents.push({ role: 'model', parts: [{ text: message.content }] });
    }
    const key = keyFor('gemini');
    const cleanModel = String(model).replace(/^models\//, '');
    const response = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ contents: modelContents, systemInstruction: { parts: [{ text: system }] }, generationConfig: { maxOutputTokens: outputTokens }, ...(definitions.length ? { tools: [{ functionDeclarations: functionToolsForGemini(definitions) }] } : {}) }),
    });
    return { text: (response.candidates?.[0]?.content?.parts || []).map((part) => part.text || '').join(''), usage: response.usageMetadata || null };
  }
  const config = PROVIDERS[provider];
  const apiKey = keyFor(provider);
  if (!apiKey) throw new Error(`Adicione sua chave de ${config?.label || provider} em Configurações.`);
  const body = {
    model,
    messages: [{ role: 'system', content: system }, ...messages],
    stream: false,
    ...(provider === 'openai' ? { max_completion_tokens: outputTokens } : { max_tokens: outputTokens }),
  };
  const response = await fetchJson(`${config.baseUrl}/chat/completions`, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal });
  return { text: response.choices?.[0]?.message?.content || '', usage: response.usage || null };
}

function promptTranscript(chat, maxChars = 125000) {
  const messages = chat.messages.filter((message) => message.kind !== 'compact_note');
  const lines = [];
  for (const message of messages) {
    if (message.kind === 'user') {
      const imageNotes = (message.attachments || []).filter((attachment) => attachment.mimeType?.startsWith('image/')).map((attachment) => imageSummaryLine({ attachment }));
      lines.push(`Pessoa: ${userTextWithFiles(chat.id, message)}${imageNotes.length ? `\n${imageNotes.map((line) => `[${line}]`).join('\n')}` : ''}`);
    }
    else if (message.kind === 'assistant') lines.push(`Assistente: ${message.text || ''}`);
    else if (message.kind === 'tool_call') lines.push(`Ferramenta chamada: ${(message.tools || []).map((tool) => `${tool.name}(${JSON.stringify(tool.args)})`).join(', ')}`);
    else if (message.kind === 'tool_result') lines.push(`Resultado da ferramenta ${message.name}: ${jsonText(message.result).slice(0, 5000)}`);
  }
  let transcript = lines.join('\n\n');
  if (transcript.length > maxChars) transcript = `[Trecho inicial omitido para respeitar o limite de entrada]\n${transcript.slice(-maxChars)}`;
  return transcript;
}

async function compactChat(chat, provider, model) {
  const persona = getPersonality(chat.personalityId);
  const currentTokens = estimateTokens(promptTranscript(chat));
  const prompt = `Resuma a conversa para que outro turno do mesmo assistente continue sem perder contexto. Priorize: objetivo da pessoa, fatos e definições confirmados, preferências, decisões, restrições, soluções já tentadas, arquivos mencionados e tarefas pendentes. Não invente detalhes. Seja denso e conciso (ideal 700 a 1600 palavras no máximo), escreva em português do Brasil e use tópicos. Preserve citações, URLs e valores exatos que sejam importantes.\n\nTRANSCRIÇÃO:\n${promptTranscript(chat)}`;
  const response = await callModelOnce(provider, model, [{ role: 'user', content: prompt }], `Você é um compressor fiel de histórico de conversa. Não responda à tarefa original; produza apenas a memória de continuidade.`, [], 4096, AbortSignal.timeout(120000));
  if (!response.text?.trim()) throw new Error('O provedor devolveu um resumo vazio.');
  chat.contextSummary = response.text.trim();
  chat.contextCompaction = { createdAt: new Date().toISOString(), coveredMessageCount: chat.messages.length, beforeTokenEstimate: currentTokens, afterTokenEstimate: estimateTokens(chat.contextSummary) };
  const note = addMessage(chat, {
    role: 'assistant', kind: 'compact_note', text: `Contexto otimizado neste chat. ${chat.contextCompaction.coveredMessageCount} mensagens continuam salvas; a IA usará o resumo e as mensagens recentes.`,
    meta: chat.contextCompaction,
  });
  chat.contextUsage = { promptTokens: chat.contextCompaction.afterTokenEstimate, contextLength: (await getModelMetadata(provider, model)).contextLength, estimated: true };
  saveChat(chat);
  return { note, summary: chat.contextSummary, beforeTokens: currentTokens, afterTokens: estimateTokens(chat.contextSummary), contextUsage: chat.contextUsage };
}

async function handleToolCalls({ chat, calls, definitions, provider, providerPart, thinkingText = '', thinkingSource = null, thinkingRequested = false, res, signal, chatId }) {
  if (!calls.length) return [];
  const mapped = toolMapFromDefinitions(definitions);
  const tools = calls.map((call) => {
    let args = {};
    try { args = typeof call.function.arguments === 'string' ? JSON.parse(call.function.arguments || '{}') : (call.function.arguments || {}); }
    catch { args = { _invalidJson: call.function.arguments }; }
    return { id: call.id || randomUUID(), name: call.function.name, args, status: 'requested' };
  });
  const quizCall = tools.some((tool) => tool.name === 'quiz_gen');
  const callMessage = addMessage(chat, {
    role: 'assistant', kind: 'tool_call', tools, providerPart: provider === 'gemini' ? providerPart : undefined, text: '',
    ...(quizCall ? { thinking: thinkingText, thinkingSource, thinkingRequested, thinkingStatus: thinkingText ? 'returned' : thinkingRequested ? 'not_returned' : null } : {}),
  });
  emitSse(res, 'tool_call', { message: callMessage });
  const results = [];
  for (const tool of tools) {
    let result;
    if (!mapped.has(tool.name)) result = { error: `Ferramenta não habilitada: ${tool.name}` };
    else if (tool.name === 'quiz_gen') {
      emitSse(res, 'tool_confirmation_required', { chatId, toolCallId: tool.id, toolName: tool.name, args: tool.args, provider, message: 'O quiz só será adicionado depois da sua confirmação.' });
      const pending = awaitToolDecision(tool.id, res, signal);
      const pendingItem = pendingToolCalls.get(tool.id);
      if (pendingItem) pendingItem.chatId = chatId;
      const approved = await pending;
      if (!approved) result = { approved: false, error: 'A pessoa recusou a criação deste quiz.' };
      else {
        try { result = await executeTool(tool.name, tool.args, mapped.get(tool.name)); }
        catch (error) { result = { approved: false, error: safeError(error) }; }
      }
    } else {
      emitSse(res, 'tool_running', { toolCallId: tool.id, toolName: tool.name, args: tool.args });
      try { result = await executeTool(tool.name, tool.args, mapped.get(tool.name)); }
      catch (error) { result = { error: safeError(error) }; }
    }
    const toolMessage = addMessage(chat, createMcpInfoMessage(tool.name, mapped.get(tool.name)?.mcp?.server || 'local', result, tool.id, tool.args));
    results.push({ call: tool, result });
    emitSse(res, 'tool_result', { message: toolMessage });
  }
  return results;
}

async function recordContextUsage({ chat, provider, model, system, totalUsage, finalText, promptEstimate }) {
  const modelMeta = await getModelMetadata(provider, model);
  const promptTokens = totalUsage?.promptTokens ?? totalUsage?.raw?.promptTokenCount ?? promptEstimate;
  const completionTokens = totalUsage?.completionTokens ?? totalUsage?.raw?.candidatesTokenCount ?? (finalText ? estimateTokens(finalText) : 0);
  chat.contextUsage = {
    promptTokens,
    completionTokens,
    totalTokens: totalUsage?.totalTokens ?? promptTokens + completionTokens,
    contextLength: modelMeta.contextLength,
    contextSource: modelMeta.contextSource,
    estimated: totalUsage?.promptTokens == null && totalUsage?.raw?.promptTokenCount == null,
    model: modelMeta.id,
    provider,
  };
  saveChat(chat);
  return chat.contextUsage;
}

async function runProviderLoop({ chat, provider, model, modelInfo = null, persona, definitions, outputTokens, thinking = false, temporalContext = '', res, signal }) {
  let totalUsage = null;
  let finalText = '';
  let thinkingOutput = '';
  const thinkingSources = new Set();
  let streamedThinkingChars = 0;
  let reportedThinkingFallback = false;
  const emitThinking = (text, source) => {
    const fragment = String(text || '').slice(0, Math.max(0, 64_000 - streamedThinkingChars));
    if (!fragment) return;
    streamedThinkingChars += fragment.length;
    emitSse(res, 'thinking', { text: fragment, source: source || 'provider' });
  };
  let visualPlan = createVisualPlan(chat, provider, model, modelInfo);
  await ensureVisualSummaries(chat, visualPlan, signal, res);
  let usedImageFallback = false;
  for (let round = 0; round < 8; round += 1) {
    if (signal.aborted) throw new Error('Geração cancelada.');
    let streamedText = '';
    const forceToolName = forcedToolForChat(chat, definitions);
    let result;
    let system = '';
    let requestTokenEstimate = 0;
    while (!result) {
      system = systemFor(persona, chat, visualPlan, definitions, temporalContext);
      const openAIMessages = mapOpenAIMessages(chat, system, visualPlan);
      requestTokenEstimate = estimateTokens(openAIMessages.map((message) => typeof message.content === 'string' ? message.content : JSON.stringify(message.content)).join('\n'));
      try {
        if (provider === 'gemini') {
          result = await streamGemini({
            model,
            contents: mapGeminiContents(chat, visualPlan),
            system,
            definitions,
            outputTokens,
            signal,
            apiKey: keyFor('gemini'),
            onDelta: (text) => { streamedText += String(text || ''); emitSse(res, 'delta', { text }); },
            forceToolName,
            thinking,
          });
        } else {
          result = await streamOpenAICompatible({
            provider,
            model,
            modelInfo,
            messages: openAIMessages,
            definitions,
            outputTokens,
            signal,
            onDelta: (text) => { streamedText += String(text || ''); emitSse(res, 'delta', { text }); },
            onThinking: emitThinking,
            forceToolName,
            thinking,
          });
        }
      } catch (error) {
        if (signal.aborted) {
          persistInterruptedAssistant(chat, streamedText, res);
          throw error;
        }
        if (usedImageFallback || !visualPlan.visualAttachmentIds.size || !isImageInputRejection(error.message)) throw error;
        usedImageFallback = true;
        emitSse(res, 'image_context', { stage: 'fallback', model: NVIDIA_HOSTED_MODEL_ID });
        visualPlan = createVisualPlan(chat, provider, model, modelInfo, true);
        await ensureVisualSummaries(chat, visualPlan, signal, res);
      }
    }
    if (signal.aborted) {
      persistInterruptedAssistant(chat, streamedText || result?.text || '', res);
      throw new Error('Geração cancelada.');
    }
    if (thinking && result.thinkingEffort && !['low', 'minimal'].includes(result.thinkingEffort) && !reportedThinkingFallback) {
      emitSse(res, 'thinking_effort', { provider, model, requested: 'low', effective: result.thinkingEffort });
      reportedThinkingFallback = true;
    }
    finalText = result.text || '';
    if (result.thinking) {
      const remaining = Math.max(0, 64_000 - thinkingOutput.length);
      const fragment = result.thinking.slice(0, remaining);
      if (fragment) {
        thinkingOutput += `${thinkingOutput ? '\n\n' : ''}${fragment}`.slice(0, 64_000);
        for (const source of String(result.thinkingSource || '').split(',').map((item) => item.trim()).filter(Boolean)) thinkingSources.add(source);
      }
    }
    totalUsage = result.usage || totalUsage;
    const calls = provider === 'gemini' ? toolCallsFromGemini(result) : result.toolCalls || [];
    if (forceToolName && !calls.some((call) => call.function?.name === forceToolName)) {
      const warning = `O modelo ${model} não devolveu uma chamada válida para ${forceToolName}; a ferramenta não foi executada e a resposta não será apresentada como pesquisa concluída.`;
      emitSse(res, 'tool_warnings', { warnings: [warning] });
      throw new Error(warning);
    }
    if (calls.length) {
      if (finalText.trim()) {
        const partial = addMessage(chat, { role: 'assistant', kind: 'assistant', text: finalText, partialBeforeTool: true });
        emitSse(res, 'assistant_message', { message: partial });
      }
      const toolOutcomes = await handleToolCalls({
        chat, calls, definitions, provider, providerPart: result.providerPart,
        thinkingText: result.thinking || '', thinkingSource: result.thinkingSource || null, thinkingRequested: thinking,
        res, signal, chatId: chat.id,
      });
      const approvedQuiz = toolOutcomes.some(({ call, result: toolResult }) => call.name === 'quiz_gen' && toolResult?.approved === true && toolResult.quiz);
      if (approvedQuiz) {
        const usage = await recordContextUsage({ chat, provider, model, system, totalUsage, finalText, promptEstimate: requestTokenEstimate });
        return { usage, rounds: round + 1, text: '' };
      }
      if (provider === 'gemini') {
        // Gemini functionResponse is a user-role part that follows the exact model functionCall content.
        // mapGeminiContents rebuilds this ordered pair from the saved tool_call/tool_result messages.
      }
      continue;
    }
    if (finalText.trim()) {
      const message = addMessage(chat, {
        role: 'assistant', kind: 'assistant', text: finalText,
        ...(thinkingOutput || thinking ? {
          thinking: thinkingOutput,
          thinkingSource: [...thinkingSources].join(', ') || null,
          thinkingRequested: thinking,
          thinkingStatus: thinkingOutput ? 'returned' : 'not_returned',
        } : {}),
      });
      emitSse(res, 'assistant_message', { message });
    }
    const usage = await recordContextUsage({ chat, provider, model, system, totalUsage, finalText, promptEstimate: requestTokenEstimate });
    return { usage, rounds: round + 1, text: finalText };
  }
  throw new Error('A conversa chegou ao limite de etapas de ferramenta (8).');
}

async function runCodexTurn({ chat, model, userText, persona, definitions, thinking = false, temporalContext = '', res, signal }) {
  const status = await codexBridge.status();
  if (!status.available) throw new Error(status.error || 'Codex CLI não está disponível.');
  if (status.account?.type !== 'chatgpt') throw new Error('Conecte o Codex com a opção “Login por código” nas Configurações.');
  const codexModels = await fetchProviderModels('codex');
  const codexModelInfo = codexModels.find((item) => item.id === model) || null;
  const effort = codexThinkingEffort(thinking, codexModelInfo);
  const dynamicTools = definitions.map((item) => ({ name: item.function.name, description: item.function.description, inputSchema: item.function.parameters }));
  let threadId = chat.codexThreadId;
  if (!threadId) {
    const params = { model, cwd: ROOT, approvalPolicy: 'never', sandbox: 'read-only', serviceName: 'itsuki_ai_local' };
    if (dynamicTools.length) params.dynamicTools = dynamicTools;
    const started = await codexBridge.request('thread/start', params);
    threadId = started.thread.id;
    chat.codexThreadId = threadId;
    saveChat(chat);
  } else {
    await codexBridge.request('thread/resume', { threadId, excludeTurns: true, model });
  }
  const contextText = chat.contextSummary ? `Memória compactada desta conversa:\n${chat.contextSummary}\n\n` : '';
  const forceToolName = forcedToolForChat(chat, definitions);
  const forcedToolInstruction = forceToolName ? `\n\nA pessoa pediu explicitamente esta ação: chame agora a ferramenta ${forceToolName} com todos os argumentos necessários antes de responder. Não substitua a execução por uma resposta baseada apenas em memória.` : '';
  const prompt = [
    persona.systemPrompt,
    `Você é ${persona.name}. Personalidade: ${persona.tagline}`,
    temporalContext,
    toolPolicyText(definitions),
    contextText + userText + forcedToolInstruction,
  ].filter(Boolean).join('\n\n');
  const mapped = toolMapFromDefinitions(definitions);
  const invokedToolNames = new Set();
  const previousHandler = codexBridge.serverRequestHandler;
  codexBridge.serverRequestHandler = async (request) => {
    const params = request.params || {};
    const name = String(params.tool || '');
    invokedToolNames.add(name);
    let args = {};
    try { args = typeof params.arguments === 'string' ? JSON.parse(params.arguments) : (params.arguments || {}); }
    catch { args = { _invalidJson: params.arguments }; }
    const toolCallId = randomUUID();
    const tool = { id: toolCallId, name, args, status: 'requested' };
    const callMessage = addMessage(chat, { role: 'assistant', kind: 'tool_call', tools: [tool], codexItemId: params.itemId });
    emitSse(res, 'tool_call', { message: callMessage });
    let result;
    if (!mapped.has(name)) result = { error: `Ferramenta não habilitada: ${name}` };
    else if (name === 'quiz_gen') {
      emitSse(res, 'tool_confirmation_required', { chatId: chat.id, toolCallId, toolName: name, args, provider: 'codex', message: 'Confirme a criação deste quiz antes que o resultado seja enviado ao Codex.' });
      const pending = awaitToolDecision(toolCallId, res, signal);
      const pendingItem = pendingToolCalls.get(toolCallId);
      if (pendingItem) pendingItem.chatId = chat.id;
      const approved = await pending;
      if (!approved) result = { approved: false, error: 'A pessoa recusou a criação deste quiz.' };
      else {
        try { result = await executeTool(name, args, mapped.get(name)); }
        catch (error) { result = { approved: false, error: safeError(error) }; }
      }
    } else {
      emitSse(res, 'tool_running', { toolCallId, toolName: name, args });
      try { result = await executeTool(name, args, mapped.get(name)); }
      catch (error) { result = { error: safeError(error) }; }
    }
    const toolMessage = addMessage(chat, createMcpInfoMessage(name, mapped.get(name)?.mcp?.server || 'local', result, toolCallId, args));
    emitSse(res, 'tool_result', { message: toolMessage });
    return { success: !result?.error && result?.approved !== false, contentItems: [{ type: 'text', text: jsonText(result) }] };
  };
  const turnParams = { threadId, model, input: [{ type: 'text', text: prompt }] };
  if (effort) turnParams.effort = effort;
  const turnStart = await codexBridge.request('turn/start', turnParams);
  const turnId = turnStart.turn.id;
  let fullText = '';
  let thinkingOutput = '';
  const reasoningItemsWithDeltas = new Set();
  const appendCodexThinking = (value, itemId = null) => {
    const fragment = String(value || '').slice(0, Math.max(0, 64_000 - thinkingOutput.length));
    if (!fragment) return;
    thinkingOutput += fragment;
    if (itemId) reasoningItemsWithDeltas.add(itemId);
    emitSse(res, 'thinking', { text: fragment, source: 'codex.reasoning.summary' });
  };
  let turn;
  try {
    turn = await new Promise((resolve, reject) => {
      let timeout = null;
      const cleanup = () => {
        if (timeout) clearTimeout(timeout);
        codexBridge.off('notification', onNotification);
        signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        cleanup();
        codexBridge.request('turn/interrupt', { threadId, turnId }).catch(() => {});
        reject(new Error('Geração cancelada.'));
      };
      const onNotification = (message) => {
        if (message.method === 'item/agentMessage/delta' && message.params?.threadId === threadId && message.params?.turnId === turnId) {
          const delta = message.params.delta || '';
          if (delta) { fullText += delta; emitSse(res, 'delta', { text: delta }); }
        } else if (message.method === 'item/reasoning/summaryTextDelta' && message.params?.threadId === threadId && message.params?.turnId === turnId) {
          appendCodexThinking(message.params.delta || message.params.textDelta || '', message.params.itemId || message.params.item?.id || null);
        } else if (message.method === 'item/completed' && message.params?.threadId === threadId && message.params?.turnId === turnId && message.params?.item?.type === 'agentMessage') {
          if (typeof message.params.item.text === 'string') fullText = message.params.item.text;
        } else if (message.method === 'item/completed' && message.params?.threadId === threadId && message.params?.turnId === turnId && message.params?.item?.type === 'reasoning') {
          const item = message.params.item;
          const itemId = item.id || message.params.itemId || null;
          const summary = Array.isArray(item.summary) ? item.summary.join('') : typeof item.summary === 'string' ? item.summary : '';
          if (!itemId || !reasoningItemsWithDeltas.has(itemId)) appendCodexThinking(summary, itemId);
        } else if (message.method === 'turn/completed' && message.params?.threadId === threadId && message.params?.turn?.id === turnId) {
          cleanup();
          if (message.params.turn.status === 'completed') resolve(message.params.turn);
          else reject(new Error(message.params.turn.error?.message || `Turn Codex: ${message.params.turn.status}`));
        }
      };
      timeout = setTimeout(() => { cleanup(); reject(new Error('Timeout aguardando resposta do Codex.')); }, 10 * 60 * 1000);
      codexBridge.on('notification', onNotification);
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();
    });
  } catch (error) {
    if (signal.aborted) persistInterruptedAssistant(chat, fullText, res);
    throw error;
  } finally {
    codexBridge.serverRequestHandler = previousHandler;
  }
  if (forceToolName && !invokedToolNames.has(forceToolName)) {
    const warning = `O modelo Codex ${model} não chamou ${forceToolName}; a ferramenta não foi executada e a resposta não será apresentada como pesquisa concluída.`;
    emitSse(res, 'tool_warnings', { warnings: [warning] });
    throw new Error(warning);
  }
  const message = fullText.trim() ? addMessage(chat, {
    role: 'assistant', kind: 'assistant', text: fullText,
    ...(thinkingOutput || thinking ? {
      thinking: thinkingOutput,
      thinkingSource: thinkingOutput ? 'codex.reasoning.summary' : null,
      thinkingRequested: thinking,
      thinkingStatus: thinkingOutput ? 'returned' : 'not_returned',
    } : {}),
  }) : null;
  if (message) emitSse(res, 'assistant_message', { message });
  // model/list does not expose context/output bounds, so the UI keeps the documented fallback explicit.
  return { usage: { promptTokens: null, completionTokens: null, totalTokens: null, contextLength: 1_000_000, contextSource: 'fallback-1m', estimated: true, provider: 'codex', model }, rounds: 1, text: fullText, turn, thinkingEffort: effort };
}

app.post('/api/chats/:id/stream', async (req, res) => {
  const chat = readChat(req.params.id);
  if (!chat) return res.sendStatus(404);
  const body = req.body || {};
  const text = String(body.text || '').trim();
  const regenerateMessageId = typeof body.regenerateMessageId === 'string' ? body.regenerateMessageId : '';
  const editMessageId = typeof body.editMessageId === 'string' ? body.editMessageId : '';
  const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds : [];
  if (regenerateMessageId && editMessageId) return json(res, 400, { error: 'Regenerar e editar uma mensagem são ações separadas.' });
  if (!regenerateMessageId && !text && !attachmentIds.length) return json(res, 400, { error: 'Escreva uma mensagem ou anexe um arquivo.' });
  const provider = String(body.provider || chat.provider || 'openrouter');
  const model = String(body.model || chat.model || '');
  const thinking = body.thinking === true;
  if (!['openrouter', 'nvidia', 'openai', 'gemini', 'codex'].includes(provider)) return json(res, 400, { error: 'Provedor inválido.' });
  if (!model) return json(res, 400, { error: 'Selecione um modelo.' });
  let codexModelInfo = null;
  let modelMetadata = null;
  try {
    if (provider === 'codex') {
      const codexModels = await fetchProviderModels('codex');
      codexModelInfo = codexModels.find((item) => item.id === model) || null;
    } else if (['openrouter', 'nvidia', 'openai'].includes(provider)) {
      modelMetadata = await getModelMetadata(provider, model);
    }
    validateThinkingRequest(provider, model, thinking, provider === 'codex' ? codexModelInfo : modelMetadata);
  } catch (error) {
    return json(res, 400, { error: safeError(error) });
  }
  const persona = getPersonality(body.personalityId || chat.personalityId);
  chat.personalityId = persona.id;
  chat.provider = provider;
  chat.model = model;
  let userMessage;
  let wasEdited = false;
  if (regenerateMessageId) {
    const targetIndex = chat.messages.findIndex((message) => message.id === regenerateMessageId && (message.kind === 'assistant' || (message.kind === 'tool_result' && message.name === 'quiz_gen' && message.result?.quiz)));
    if (targetIndex < 0) return json(res, 404, { error: 'A resposta selecionada para regenerar não existe mais.' });
    let userIndex = targetIndex;
    while (userIndex >= 0 && chat.messages[userIndex]?.kind !== 'user') userIndex -= 1;
    if (userIndex < 0) return json(res, 400, { error: 'Não encontrei a mensagem original desta resposta.' });
    userMessage = chat.messages[userIndex];
    chat.messages = chat.messages.slice(0, userIndex + 1);
    chat.contextUsage = null;
  } else if (editMessageId) {
    const targetIndex = chat.messages.findIndex((message) => message.id === editMessageId && message.kind === 'user');
    if (targetIndex < 0) return json(res, 404, { error: 'A mensagem selecionada para editar não existe mais.' });
    let attachments;
    try { attachments = resolveSelectedAttachments(chat, attachmentIds, body.attachmentMeta, chat.messages[targetIndex].attachments || []); }
    catch (error) { return json(res, 400, { error: safeError(error) }); }
    if (!text && !attachments.length) return json(res, 400, { error: 'A mensagem editada precisa ter texto ou pelo menos um anexo.' });
    const original = chat.messages[targetIndex];
    userMessage = { ...original, text: text || 'Analise os arquivos anexados.', attachments };
    chat.messages = [...chat.messages.slice(0, targetIndex), userMessage];
    chat.contextSummary = '';
    chat.contextCompaction = null;
    chat.contextUsage = null;
    chat.codexThreadId = null;
    const earlierUserCount = chat.messages.slice(0, targetIndex).filter((message) => message.kind === 'user').length;
    if (earlierUserCount === 0) chat.title = (text || attachments[0]?.name || 'Novo chat').replace(/\s+/g, ' ').slice(0, 58);
    wasEdited = true;
  } else {
    let attachments;
    try { attachments = resolveSelectedAttachments(chat, attachmentIds, body.attachmentMeta); }
    catch (error) { return json(res, 400, { error: safeError(error) }); }
    userMessage = addMessage(chat, { role: 'user', kind: 'user', text: text || 'Analise os arquivos anexados.', attachments });
    chat.title = chat.messages.filter((message) => message.kind === 'user').length === 1
      ? (text || attachments[0]?.name || 'Novo chat').replace(/\s+/g, ' ').slice(0, 58)
      : chat.title;
  }
  saveChat(chat);
  const temporalContext = currentTurnContext({ now: new Date(), timeZone: resolveTimeZone(body.timeZone) });
  startSse(res);
  emitSse(res, 'user_message', { message: userMessage, regenerate: Boolean(regenerateMessageId), edited: wasEdited, chat: { id: chat.id, title: chat.title, provider, model, personalityId: persona.id, messageCount: chat.messages.length } });
  const abortController = new AbortController();
  let wasClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) {
      wasClosed = true;
      abortController.abort();
      for (const [toolCallId, pending] of pendingToolCalls) {
        if (pending.chatId === chat.id) { pending.resolve(false); pendingToolCalls.delete(toolCallId); }
      }
    }
  });
  try {
    const metadata = modelMetadata || await getModelMetadata(provider, model);
    const outputTokens = modelOutputLimit(metadata, body.outputTokens || 131072);
    const selectedTools = Array.isArray(body.tools) ? body.tools.filter((name) => ['quiz_gen', 'exa_search', 'exa_fetch', 'parallel_search', 'parallel_fetch'].includes(name)) : [];
    if (requestsInteractiveQuiz(userTextWithFiles(chat.id, userMessage)) && !selectedTools.includes('quiz_gen')) selectedTools.push('quiz_gen');
    const definitions = await getToolDefinitions(selectedTools);
    if (definitions.toolWarnings?.length) emitSse(res, 'tool_warnings', { warnings: definitions.toolWarnings });
    emitSse(res, 'status', { provider, model, outputTokensRequested: Number(body.outputTokens) || 131072, outputTokensEffective: outputTokens, maxOutputTokens: metadata.maxOutputTokens, contextLength: metadata.contextLength, contextSource: metadata.contextSource, estimatedContext: true });
    if (provider === 'codex') {
      const visualPlan = createVisualPlan(chat, provider, model, metadata, true);
      await ensureVisualSummaries(chat, visualPlan, abortController.signal, res);
      const userText = `${userTextWithFiles(chat.id, userMessage)}${visualContextText(visualPlan)}`;
      const result = await runCodexTurn({ chat, model, userText, persona, definitions, thinking, temporalContext, res, signal: abortController.signal });
      if (thinking && result.thinkingEffort && !['low', 'minimal'].includes(result.thinkingEffort)) {
        emitSse(res, 'thinking_effort', { provider, model, requested: 'low', effective: result.thinkingEffort });
      }
      chat.contextUsage = result.usage;
      saveChat(chat);
      emitSse(res, 'done', { usage: result.usage, model, provider });
      return res.end();
    }
    const result = await runProviderLoop({ chat, provider, model, modelInfo: metadata, persona, definitions, outputTokens, thinking, temporalContext, res, signal: abortController.signal });
    emitSse(res, 'done', { usage: result.usage, model, provider, rounds: result.rounds });
    return res.end();
  } catch (error) {
    if (!wasClosed) {
      emitSse(res, 'error', { error: safeError(error) });
      res.end();
    }
  }
});

app.post('/api/chats/:id/compact', async (req, res) => {
  const chat = readChat(req.params.id);
  if (!chat) return res.sendStatus(404);
  const provider = String(req.body?.provider || chat.provider || 'openrouter');
  const model = String(req.body?.model || chat.model || '');
  if (!model) return json(res, 400, { error: 'Selecione um modelo antes de compactar.' });
  if (provider === 'codex') {
    if (!chat.codexThreadId) return json(res, 400, { error: 'Este chat ainda não tem um thread Codex para compactar.' });
    try {
      await codexBridge.request('thread/compact/start', { threadId: chat.codexThreadId });
      const note = addMessage(chat, { role: 'assistant', kind: 'compact_note', text: 'Compactação solicitada ao Codex app-server. O histórico local continua preservado.' });
      return res.json({ ok: true, note, beforeTokens: null, afterTokens: null, contextUsage: chat.contextUsage });
    } catch (error) { return json(res, 502, { error: safeError(error) }); }
  }
  try {
    const result = await compactChat(chat, provider, model);
    return res.json({ ok: true, ...result });
  } catch (error) { return json(res, 502, { error: safeError(error) }); }
});

const notesPath = path.join(DATA_DIR, 'notes.json');
app.get('/api/notes', (_req, res) => {
  try { return res.json({ notes: JSON.parse(fs.readFileSync(notesPath, 'utf8')) }); }
  catch { return res.json({ notes: '' }); }
});
app.put('/api/notes', (req, res) => {
  const notes = String(req.body?.notes || '').slice(0, 100_000);
  fs.writeFileSync(notesPath, JSON.stringify(notes), { mode: 0o600 });
  return res.json({ ok: true });
});

// Serve the Vite build from `dist/` in a source checkout, or `client/` in the self-contained release bundle.
const BUILD_CANDIDATES = [path.join(ROOT, 'dist'), path.join(ROOT, 'client')];
const WEB_DIR = BUILD_CANDIDATES.find((directory) => fs.existsSync(path.join(directory, 'index.html')));
if (WEB_DIR) {
  app.use(express.static(WEB_DIR));
  app.get(/.*/, (_req, res) => res.sendFile(path.join(WEB_DIR, 'index.html')));
}

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Itsuki AI API listening on 0.0.0.0:${PORT}`);
});
