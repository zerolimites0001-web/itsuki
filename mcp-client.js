import { randomUUID } from 'node:crypto';

const MCP_SERVERS = {
  exa: { label: 'Exa MCP', url: 'https://mcp.exa.ai/mcp' },
  parallel: { label: 'Parallel Search MCP', url: 'https://search.parallel.ai/mcp' },
};

const sessions = new Map();
const cache = new Map();

function sessionFor(name) {
  if (!sessions.has(name)) sessions.set(name, { sessionId: null, protocolVersion: '2025-03-26', initialized: false, tools: [], lock: Promise.resolve() });
  return sessions.get(name);
}

function parseSse(text) {
  const messages = [];
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n');
    if (!data || data === '[DONE]') continue;
    try { messages.push(JSON.parse(data)); } catch { /* ignore non-JSON keepalives */ }
  }
  return messages;
}

async function postMcp(name, body, session) {
  const server = MCP_SERVERS[name];
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (session.sessionId) {
    headers['MCP-Session-Id'] = session.sessionId;
    headers['MCP-Protocol-Version'] = session.protocolVersion;
  }
  const response = await fetch(server.url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  const receivedSessionId = response.headers.get('mcp-session-id');
  if (receivedSessionId) session.sessionId = receivedSessionId;
  if (!response.ok && response.status !== 202) {
    const text = await response.text().catch(() => '');
    throw new Error(`${server.label} respondeu HTTP ${response.status}${text ? `: ${text.slice(0, 600)}` : ''}`);
  }
  if (response.status === 202) return null;
  const text = await response.text();
  const contentType = response.headers.get('content-type') || '';
  let messages = [];
  if (contentType.includes('text/event-stream')) messages = parseSse(text);
  else {
    try { messages = [JSON.parse(text)]; } catch { messages = parseSse(text); }
  }
  return messages.find((message) => message?.id === body.id) || messages.at(-1) || null;
}

async function locked(name, operation) {
  const session = sessionFor(name);
  const previous = session.lock;
  let release;
  session.lock = new Promise((resolve) => { release = resolve; });
  await previous;
  try { return await operation(session); }
  finally { release(); }
}

async function initialize(name, session) {
  if (session.initialized) return;
  const initId = randomUUID();
  const init = await postMcp(name, {
    jsonrpc: '2.0',
    id: initId,
    method: 'initialize',
    params: {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'itsuki-ai-local', version: '1.0.0' },
    },
  }, session);
  if (init?.error) throw new Error(init.error.message || 'Falha no initialize MCP');
  if (init?.result?.protocolVersion) session.protocolVersion = init.result.protocolVersion;
  await postMcp(name, { jsonrpc: '2.0', method: 'notifications/initialized' }, session);
  session.initialized = true;
  const toolsId = randomUUID();
  const listed = await postMcp(name, { jsonrpc: '2.0', id: toolsId, method: 'tools/list', params: {} }, session);
  if (listed?.error) throw new Error(listed.error.message || 'Falha ao listar ferramentas MCP');
  session.tools = listed?.result?.tools || [];
}

export async function listMcpTools(name, { force = false } = {}) {
  if (!MCP_SERVERS[name]) throw new Error('Servidor MCP desconhecido.');
  const cached = cache.get(name);
  if (!force && cached && Date.now() - cached.time < 5 * 60 * 1000) return cached.value;
  const value = await locked(name, async (session) => {
    if (force) {
      session.initialized = false;
      session.tools = [];
    }
    await initialize(name, session);
    return session.tools;
  });
  cache.set(name, { time: Date.now(), value });
  return value;
}

export async function callMcpTool(serverName, toolName, args) {
  if (!MCP_SERVERS[serverName]) throw new Error('Servidor MCP desconhecido.');
  return locked(serverName, async (session) => {
    await initialize(serverName, session);
    const tool = session.tools.find((entry) => entry.name === toolName);
    if (!tool) throw new Error(`A ferramenta ${toolName} não foi anunciada por ${MCP_SERVERS[serverName].label}.`);
    const id = randomUUID();
    const response = await postMcp(serverName, {
      jsonrpc: '2.0', id, method: 'tools/call', params: { name: toolName, arguments: args || {} },
    }, session);
    if (response?.error) throw new Error(response.error.message || `Falha em ${toolName}`);
    const result = response?.result ?? {};
    return {
      isError: Boolean(result.isError),
      content: result.content || [],
      structuredContent: result.structuredContent ?? null,
      meta: result._meta ?? null,
    };
  });
}

export function mcpServerInfo() {
  return Object.entries(MCP_SERVERS).map(([id, info]) => ({ id, ...info }));
}

export function internalToolsFromMcp(exaTools = [], parallelTools = []) {
  const exaMap = { exa_search: 'web_search_exa', exa_fetch: 'web_fetch_exa' };
  const parallelMap = { parallel_search: 'web_search', parallel_fetch: 'web_fetch' };
  const findTool = (tools, name) => tools.find((tool) => tool.name === name);
  const definitions = [];
  for (const [internalName, actualName] of Object.entries(exaMap)) {
    const actual = findTool(exaTools, actualName);
    if (actual) definitions.push({
      type: 'function',
      function: { name: internalName, description: actual.description || `Usa ${actualName} via Exa MCP.`, parameters: actual.inputSchema || actual.input_schema || { type: 'object', properties: {} } },
      mcp: { server: 'exa', tool: actualName },
    });
  }
  for (const [internalName, actualName] of Object.entries(parallelMap)) {
    const actual = findTool(parallelTools, actualName);
    if (actual) definitions.push({
      type: 'function',
      function: { name: internalName, description: actual.description || `Usa ${actualName} via Parallel MCP.`, parameters: actual.inputSchema || actual.input_schema || { type: 'object', properties: {} } },
      mcp: { server: 'parallel', tool: actualName },
    });
  }
  return definitions;
}
