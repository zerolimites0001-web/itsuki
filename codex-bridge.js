import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { EventEmitter } from 'node:events';

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

export class CodexBridge extends EventEmitter {
  constructor() {
    super();
    this.child = null;
    this.readyPromise = null;
    this.initialized = false;
    this.nextId = 1;
    this.pending = new Map();
    this.serverRequestHandler = null;
    this.account = null;
    this.login = null;
    this.stderrTail = '';
  }

  get available() { return Boolean(this.child && this.child.exitCode === null); }

  async start() {
    if (this.available && this.initialized) return;
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      const command = process.env.CODEX_BIN || 'codex';
      let child;
      try {
        child = spawn(command, ['app-server', '--listen', 'stdio://'], {
          cwd: process.cwd(),
          env: process.env,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (error) {
        this.readyPromise = null;
        throw new Error(`Não consegui iniciar o Codex CLI (${command}). Instale @openai/codex e autentique com o app-server. ${error.message}`);
      }
      this.child = child;
      this.initialized = false;
      const ready = deferred();
      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        let message;
        try { message = JSON.parse(line); } catch { return; }
        this.handleMessage(message);
        if (message.id === 0 && message.result && !this.initialized) {
          this.initialized = true;
          this.sendNotification('initialized', {});
          ready.resolve();
        }
        if (message.id === 0 && message.error) ready.reject(new Error(message.error.message || 'Initialize do Codex falhou'));
      });
      child.stderr.on('data', (chunk) => {
        this.stderrTail = (this.stderrTail + chunk.toString()).slice(-4000);
      });
      child.on('error', (error) => {
        ready.reject(new Error(`Não foi possível executar Codex CLI: ${error.message}`));
        this.failAll(error);
      });
      child.on('exit', (code, signal) => {
        const error = new Error(`Codex app-server encerrou (código ${code ?? 'null'}${signal ? `, ${signal}` : ''}). ${this.stderrTail.slice(-1000)}`);
        this.initialized = false;
        this.child = null;
        this.readyPromise = null;
        this.failAll(error);
        this.emit('exit', { code, signal, error: error.message });
      });
      this.sendRequestRaw('initialize', {
        clientInfo: { name: 'itsuki_ai_local', title: 'Itsuki AI', version: '1.0.0' },
        capabilities: { experimentalApi: true },
      }, 0).catch(ready.reject);
      await Promise.race([
        ready.promise,
        new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout inicializando Codex app-server.')), 20000)),
      ]);
    })();
    try { await this.readyPromise; }
    catch (error) {
      this.readyPromise = null;
      this.child?.kill('SIGTERM');
      this.child = null;
      throw error;
    }
  }

  handleMessage(message) {
    if (Object.hasOwn(message, 'id') && this.pending.has(String(message.id))) {
      const pending = this.pending.get(String(message.id));
      this.pending.delete(String(message.id));
      if (message.error) pending.reject(new Error(message.error.message || 'Erro RPC do Codex'));
      else pending.resolve(message.result);
      return;
    }
    if (message.method === 'account/updated') {
      this.account = { ...(this.account || {}), ...(message.params || {}) };
      this.emit('account', this.account);
    } else if (message.method === 'account/login/completed') {
      this.login = { ...(this.login || {}), ...(message.params || {}), completed: true };
      this.emit('login', this.login);
    } else if (message.method === 'item/tool/call' && Object.hasOwn(message, 'id')) {
      Promise.resolve(this.serverRequestHandler?.(message)).then((result) => {
        if (!this.child?.stdin.writable) return;
        this.child.stdin.write(`${JSON.stringify({ id: message.id, result: result || {} })}\n`);
      }).catch((error) => {
        if (!this.child?.stdin.writable) return;
        this.child.stdin.write(`${JSON.stringify({ id: message.id, error: { code: -32603, message: error.message || 'Falha na ferramenta' } })}\n`);
      });
    } else {
      this.emit('notification', message);
    }
  }

  sendRequestRaw(method, params = {}, id = this.nextId++) {
    if (!this.child?.stdin?.writable) return Promise.reject(new Error('Codex app-server não está conectado.'));
    const key = String(id);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(key);
        reject(new Error(`Timeout esperando ${method} do Codex.`));
      }, 120000);
      this.pending.set(key, {
        resolve: (value) => { clearTimeout(timer); resolve(value); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      this.child.stdin.write(`${JSON.stringify({ method, id, params })}\n`, (error) => {
        if (error) {
          clearTimeout(timer);
          this.pending.delete(key);
          reject(error);
        }
      });
    });
  }

  sendNotification(method, params = {}) {
    if (this.child?.stdin?.writable) this.child.stdin.write(`${JSON.stringify({ method, params })}\n`);
  }

  async request(method, params = {}) {
    await this.start();
    return this.sendRequestRaw(method, params);
  }

  async status() {
    try {
      const result = await this.request('account/read', { refreshToken: false });
      this.account = result?.account || null;
      return { available: true, account: this.account, requiresOpenaiAuth: Boolean(result?.requiresOpenaiAuth) };
    } catch (error) {
      return { available: false, account: null, error: error.message, installHint: 'Instale o Codex CLI oficial: npm install -g @openai/codex' };
    }
  }

  async startDeviceLogin() {
    const result = await this.request('account/login/start', { type: 'chatgptDeviceCode' });
    this.login = { ...result, completed: false, success: false };
    return this.login;
  }

  async modelList() {
    const result = await this.request('model/list', { limit: 100, includeHidden: false });
    return (result?.data || []).map((model) => ({
      id: model.id || model.model,
      name: model.displayName || model.id || model.model,
      contextLength: null,
      maxOutputTokens: null,
      modalities: model.inputModalities || [],
      metadata: model,
      provider: 'openai-codex',
    })).filter((model) => model.id);
  }

  async logout() {
    await this.request('account/logout', {});
    this.account = null;
    return { ok: true };
  }

  failAll(error) {
    for (const entry of this.pending.values()) entry.reject(error);
    this.pending.clear();
  }
}

export const codexBridge = new CodexBridge();
