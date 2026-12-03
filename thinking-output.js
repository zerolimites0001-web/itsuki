function boundedText(value, limit = 32_000) {
  if (typeof value !== 'string' || !value) return '';
  return value.slice(0, limit);
}

/** Extract only distinct, explicitly provider-returned reasoning channels.
 * Gemini's part.thought === true is intentionally handled elsewhere as private
 * thought data and must not be passed through this helper.
 */
export function visibleThinkingDelta(delta = {}) {
  if (!delta || typeof delta !== 'object') return { text: '', source: null };
  if (delta.thought === true || delta.private === true || delta.internal === true || delta.hidden === true
    || delta.is_private === true || delta.is_internal === true) return { text: '', source: null };

  const summary = boundedText(delta.reasoning_summary);
  if (summary) return { text: summary, source: 'reasoning_summary' };

  const details = Array.isArray(delta.reasoning_details) ? delta.reasoning_details : [];
  const publicSummaries = details
    .filter((item) => item && typeof item === 'object'
      && /^(?:reasoning[._-])?summary$/i.test(String(item.type || item.kind || '')))
    .map((item) => boundedText(item.text || item.summary))
    .filter(Boolean);
  if (publicSummaries.length) return { text: publicSummaries.join(''), source: 'reasoning_details.summary' };

  // OpenAI-compatible providers commonly expose a separate reasoning_content or
  // reasoning field. Never substitute assistant `content` or synthesize prose.
  const providerField = typeof delta.reasoning_content === 'string' ? 'reasoning_content'
    : typeof delta.reasoning === 'string' ? 'reasoning'
      : null;
  if (!providerField) return { text: '', source: null };
  return { text: boundedText(delta[providerField]), source: providerField };
}
