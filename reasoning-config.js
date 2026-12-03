const NVIDIA_HOSTED_NEMOTRON = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const EFFORT_NAMES = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
// Auto prioritizes low/minimal; remaining levels are compatibility fallbacks only when advertised.
const EFFORT_FALLBACK_ORDER = ['low', 'minimal', 'medium', 'high', 'xhigh', 'max'];

export function normalizeThinkingEfforts(modelInfoOrEfforts) {
  const raw = Array.isArray(modelInfoOrEfforts)
    ? modelInfoOrEfforts
    : modelInfoOrEfforts?.supportedReasoningEfforts
      ?? modelInfoOrEfforts?.supported_reasoning_efforts
      ?? modelInfoOrEfforts?.reasoning?.supported_efforts
      ?? modelInfoOrEfforts?.reasoning?.supportedEfforts
      ?? modelInfoOrEfforts?.metadata?.supportedReasoningEfforts
      ?? modelInfoOrEfforts?.metadata?.supported_reasoning_efforts
      ?? modelInfoOrEfforts?.metadata?.reasoning?.supported_efforts
      ?? modelInfoOrEfforts?.metadata?.reasoning?.supportedEfforts;
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw
    .map((entry) => typeof entry === 'string' ? entry : entry?.reasoningEffort ?? entry?.effort ?? entry?.level)
    .filter((effort) => typeof effort === 'string')
    .map((effort) => effort.toLowerCase())
    .filter((effort) => EFFORT_NAMES.includes(effort)))];
}

export function selectAdaptiveThinkingEffort(availableEfforts, preferred = 'low') {
  const available = normalizeThinkingEfforts(availableEfforts);
  if (available.includes(preferred)) return preferred;
  const lowerEffort = EFFORT_FALLBACK_ORDER.find((effort) => available.includes(effort));
  if (lowerEffort) return lowerEffort;
  // Medium remains a compatibility fallback only when low/minimal are not advertised.
  return available.includes('medium') ? 'medium' : null;
}

export function extractSupportedThinkingEfforts(errorText) {
  const text = String(errorText || '');
  const patterns = [
    /\b(?:supported|valid|allowed|accepted)\s+(?:(?:reasoning|thinking)[\s._-]+)?(?:levels?|efforts?|values?)(?:\s+(?:are|include|are one of))?\s*[:=]?\s*(\[[^\]]+\]|\([^\)]+\)|[^\n.;]+)/i,
    /\b(?:must|should)\s+be\s+(?:one|any)\s+of\s*[:=]?\s*(\[[^\]]+\]|\([^\)]+\)|[^\n.;]+)/i,
    /\b(?:one\s+of|from)\s*[:=]?\s*(\[[^\]]+\]|\([^\)]+\))/i,
  ];
  const match = patterns.map((pattern) => text.match(pattern)).find(Boolean);
  if (!match) return [];
  const found = [...match[1].matchAll(/\b(none|minimal|low|medium|high|xhigh|max)\b/gi)].map((entry) => entry[1].toLowerCase());
  return [...new Set(found)];
}

export function isThinkingEffortRejection(errorText) {
  const text = String(errorText || '');
  const identifiesEffort = /\b(?:reasoning[\s._-]*effort|thinking[\s._-]*(?:effort|level|budget)|effort)\b/i.test(text);
  const rejectsValue = /\b(?:invalid|unsupported|not supported|does not support|isn't supported|not accepted|not accept|does not accept|not allowed|not permitted|allowed|valid|unrecognized|unknown|must be|should be|expected|enum|must equal|only accepts|only allows)\b/i.test(text);
  return (identifiesEffort && rejectsValue)
    || (extractSupportedThinkingEfforts(text).length > 0 && rejectsValue);
}

export function adaptiveThinkingFallbacks(availableEfforts, current = 'low') {
  const supported = normalizeThinkingEfforts(availableEfforts);
  const candidates = supported.length
    ? EFFORT_FALLBACK_ORDER.filter((effort) => supported.includes(effort))
    : EFFORT_FALLBACK_ORDER;
  return candidates.filter((effort) => effort !== current);
}

function normalizeModelId(model) { return String(model).replace(/^models\//, ''); }

function openRouterReasoningCapability(modelInfo) {
  if (!modelInfo || typeof modelInfo !== 'object') return null;
  const metadata = modelInfo.metadata ?? modelInfo;
  const reasoning = metadata?.reasoning;
  if (reasoning && typeof reasoning === 'object') return { supported: true, reasoning };
  const parameters = metadata?.supported_parameters ?? metadata?.supportedParameters;
  if (Array.isArray(parameters)) return { supported: parameters.includes('reasoning') || parameters.includes('reasoning_effort'), reasoning: null };
  return null;
}

function knownOpenAIReasoningEfforts(model) {
  const id = normalizeModelId(model).replace(/^openai\//i, '').toLowerCase();
  const gpt5 = id.match(/^gpt-5(?:\.(\d+))?(?:[-.]|$)/);
  if (gpt5) {
    const minor = gpt5[1] === undefined ? 0 : Number(gpt5[1]);
    if (/-codex(?:[-.]|$)/.test(id)) return ['low', 'medium', 'high', 'xhigh'];
    if (minor === 0) return ['minimal', 'low', 'medium', 'high'];
    if (minor === 1) return ['none', 'low', 'medium', 'high'];
    if (minor === 2) return ['none', 'low', 'medium', 'high', 'xhigh'];
    if (minor === 4 || minor === 5) return ['none', 'low', 'medium', 'high', 'xhigh'];
    if (minor >= 6) return ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
    return ['low', 'medium', 'high'];
  }
  if (/^gpt-6(?:[-.]|$)/.test(id)) {
    if (/(?:^|[-.])astra(?:[-.]|$)/.test(id)) return ['low', 'medium', 'high', 'xhigh'];
    if (/(?:^|[-.])(?:sol|luna|terra)(?:[-.]|$)/.test(id)) return ['none', 'low', 'medium', 'high', 'xhigh', 'max'];
  }
  if (/^o[1-4](?:[-.]|$)/.test(id)) return ['low', 'medium', 'high'];
  return [];
}

export function reasoningOptions(provider, model, enabled, advertisedEfforts = null) {
  const advertised = normalizeThinkingEfforts(advertisedEfforts);
  if (provider === 'openrouter') {
    const modelInfo = advertisedEfforts && !Array.isArray(advertisedEfforts) ? advertisedEfforts : null;
    const capability = openRouterReasoningCapability(modelInfo);
    const reasoningInfo = capability?.reasoning;
    if (capability?.supported === false) {
      if (enabled) throw new Error('Este modelo OpenRouter não anuncia suporte a Thinking.');
      return {};
    }
    if (!enabled) {
      if (reasoningInfo?.mandatory === true) throw new Error('Este modelo OpenRouter exige raciocínio; Thinking Off não está disponível.');
      if (advertised.length && !advertised.includes('none')) throw new Error('Este modelo OpenRouter não anuncia o nível none; Thinking Off não pode ser garantido para ele.');
      return { reasoning: { effort: 'none' } };
    }
    const effort = advertised.length ? selectAdaptiveThinkingEffort(advertised, 'low') : 'low';
    if (!effort && advertised.includes('none')) return { reasoning: { effort: 'none' } };
    if (!effort) throw new Error('Este modelo OpenRouter não anuncia um nível de raciocínio compatível com Auto.');
    return { reasoning: { effort } };
  }
  if (provider === 'nvidia') {
    const modelId = normalizeModelId(model).toLowerCase();
    const isNemotronUltra = modelId.includes('nemotron-3-ultra-550b-a55b');
    const documentedEfforts = modelId === NVIDIA_HOSTED_NEMOTRON
      ? ['none', 'low', 'high']
      : isNemotronUltra ? ['none', 'medium', 'high'] : [];
    const supported = [...new Set([...documentedEfforts, ...advertised])];
    if (!enabled) {
      if (supported.length && !supported.includes('none')) throw new Error('Este modelo NVIDIA não anuncia none; Thinking Off não pode ser garantido.');
      // Do not invent a provider capability for an unlisted NVIDIA model. No field keeps the
      // request compatible; its default reasoning behavior remains provider-defined.
      return supported.includes('none') ? { reasoning_effort: 'none' } : {};
    }
    if (isNemotronUltra && !supported.includes('low') && !supported.includes('minimal') && supported.includes('none')) {
      // NVIDIA Nemotron 3 Ultra only documents none/medium/high. Auto uses none rather than
      // sending an unsupported low/minimal (or exposing internal reasoning in the transcript).
      return { reasoning_effort: 'none' };
    }
    const effort = supported.length ? selectAdaptiveThinkingEffort(supported, 'low') : 'low';
    if (!effort && supported.includes('none')) return { reasoning_effort: 'none' };
    if (!effort) throw new Error('Este modelo NVIDIA não anuncia um nível de Thinking compatível com Auto.');
    return { reasoning_effort: effort };
  }
  if (provider === 'openai') {
    const supported = advertised.length ? advertised : knownOpenAIReasoningEfforts(model);
    if (supported.length) {
      if (!enabled) {
        if (!supported.includes('none')) throw new Error('Este modelo OpenAI não anuncia nem documenta o nível none; Thinking Off não pode ser garantido pela API.');
        return { reasoning_effort: 'none' };
      }
      const effort = selectAdaptiveThinkingEffort(supported);
      if (!effort && supported.includes('none')) return { reasoning_effort: 'none' };
      if (!effort) throw new Error('Este modelo OpenAI não anuncia um nível de raciocínio diferente de none.');
      return { reasoning_effort: effort };
    }
    if (enabled) throw new Error('O modelo OpenAI selecionado não anuncia esforço de raciocínio configurável. Selecione um modelo compatível com Thinking.');
    return {};
  }
  return {};
}

export function geminiThinkingConfig(model, enabled) {
  const id = normalizeModelId(model).toLowerCase();
  if (/^gemini-[34](?:[.-]|$)/.test(id)) {
    if (!enabled) throw new Error('Este modelo Gemini não permite desligar Thinking pela API. Escolha Gemini 2.5 ou outro modelo com nível none para usar Thinking Off.');
    return { thinkingLevel: 'LOW' };
  }
  if (/^gemini-2\.5(?:[.-]|$)/.test(id)) return { thinkingBudget: enabled ? 2048 : 0 };
  return null;
}

export function codexThinkingEffort(enabled, modelInfoOrEfforts = null) {
  const supported = normalizeThinkingEfforts(modelInfoOrEfforts);
  if (enabled) {
    const effort = selectAdaptiveThinkingEffort(supported);
    if (effort) return effort;
    if (supported.includes('none')) return 'none';
    const detail = supported.length
      ? `Níveis anunciados por model/list: ${supported.join(', ')}.`
      : 'O Codex app-server não anunciou os níveis compatíveis para este modelo.';
    throw new Error(`Thinking não foi confirmado para o modelo Codex selecionado. ${detail}`);
  }
  if (supported.includes('none')) return 'none';
  const detail = supported.length
    ? `Níveis anunciados por model/list: ${supported.join(', ')}.`
    : 'O Codex app-server não anunciou os níveis compatíveis para este modelo.';
  throw new Error(`Thinking Off não pode ser garantido para o modelo Codex selecionado. ${detail}`);
}

export function validateThinkingRequest(provider, model, enabled, modelInfo = null) {
  if (provider === 'nvidia' || provider === 'openrouter' || provider === 'openai') {
    reasoningOptions(provider, model, enabled, modelInfo);
    return;
  }
  if (provider === 'gemini') {
    const config = geminiThinkingConfig(model, enabled);
    if (enabled && !config) throw new Error('O modelo Gemini selecionado não anuncia controle de Thinking. Selecione Gemini 2.5 ou posterior para solicitar Thinking.');
    return;
  }
  if (provider === 'codex') codexThinkingEffort(enabled, modelInfo);
}
