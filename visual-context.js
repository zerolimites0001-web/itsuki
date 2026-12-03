export const MAX_VISUAL_CONTEXT_IMAGES = 4;

function normalizedId(value) {
  return String(value || '').replace(/^models\//i, '').toLowerCase();
}

function inputModalities(modelInfo) {
  const raw = modelInfo?.modalities
    ?? modelInfo?.architecture?.input_modalities
    ?? modelInfo?.input_modalities
    ?? modelInfo?.inputModalities
    ?? modelInfo?.metadata?.architecture?.input_modalities
    ?? modelInfo?.metadata?.input_modalities
    ?? modelInfo?.metadata?.inputModalities;
  return Array.isArray(raw) ? raw.map((item) => String(item).toLowerCase()) : [];
}

export function modelSupportsImages(provider, model, modelInfo = null) {
  const id = normalizedId(model);
  // Nemotron 3 Ultra's NVIDIA endpoint is text-only, even if another deployment of
  // a similarly named model advertises different capabilities.
  if (provider === 'nvidia' && id.includes('nemotron-3-ultra-550b-a55b')) return false;

  const modalities = inputModalities(modelInfo);
  if (modalities.length) return modalities.some((item) => item === 'image' || item.includes('image') || item === 'vision');
  if (provider === 'gemini') return true;
  if (provider === 'nvidia') return id.includes('nemotron-3.5-super-vl-120b-a12b') || /(?:^|[-/])(?:vl|vision)(?:[-/.]|$)/.test(id);
  if (provider === 'openai') return /(?:^|[-/.])(?:gpt-4o|gpt-4\.1|gpt-4\.5|gpt-5|o1|o3|o4)(?:[-/.]|$)/.test(id);
  // For other providers, missing modality metadata is not evidence of image support.
  return /(?:^|[-/.])(?:vision|multimodal|image|vl)(?:[-/.]|$)/.test(id);
}

export function selectVisualContextImages(images, supportsImages, limit = MAX_VISUAL_CONTEXT_IMAGES) {
  if (!supportsImages || limit <= 0) return new Set();
  return new Set(images.slice(-limit).map((item) => item.attachmentId).filter(Boolean));
}

export function needsImageSummary(attachment, now = Date.now(), retryAfterMs = 30 * 60 * 1000) {
  if (typeof attachment?.visualSummary === 'string' && attachment.visualSummary.trim()) return false;
  if (attachment?.visualSummaryStatus === 'unavailable') {
    const attemptedAt = Date.parse(attachment.visualSummaryAttemptedAt || '');
    if (Number.isFinite(attemptedAt) && now - attemptedAt < retryAfterMs) return false;
  }
  return true;
}

export function isImageInputRejection(errorText) {
  const text = String(errorText || '');
  return /(?:image_url|image\s+(?:input|content|modality)|visual\s+input|multimodal|vision)/i.test(text)
    && /(?:unsupported|not\s+supported|does\s+not\s+support|invalid|not\s+accepted|not\s+allowed|must\s+be\s+(?:a\s+)?string|text[- ]only|only\s+accepts?\s+text)/i.test(text);
}
