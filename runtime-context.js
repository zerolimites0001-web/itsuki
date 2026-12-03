const DEFAULT_TIME_ZONE = 'America/Fortaleza';

export function resolveTimeZone(requested, fallback = process.env.ITSUKI_TIME_ZONE || process.env.TZ || DEFAULT_TIME_ZONE) {
  const candidates = [requested, fallback, DEFAULT_TIME_ZONE];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string' || !candidate.trim() || candidate.length > 100) continue;
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone: candidate }).format(new Date());
      return candidate;
    } catch { /* An invalid browser/environment value falls back to the next known zone. */ }
  }
  return DEFAULT_TIME_ZONE;
}

function partMap(formatter, instant) {
  return Object.fromEntries(formatter.formatToParts(instant).map(({ type, value }) => [type, value]));
}

export function currentTurnContext({ now = new Date(), timeZone } = {}) {
  const instant = now instanceof Date ? now : new Date(now);
  if (Number.isNaN(instant.getTime())) throw new TypeError('A data e hora da rodada precisam ser válidas.');
  const zone = resolveTimeZone(timeZone);
  const dateParts = partMap(new Intl.DateTimeFormat('pt-BR', {
    timeZone: zone, weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  }), instant);
  const clockParts = partMap(new Intl.DateTimeFormat('pt-BR', {
    timeZone: zone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'longOffset',
  }), instant);
  const localDate = `${dateParts.weekday}, ${dateParts.day} de ${dateParts.month} de ${dateParts.year}`;
  const localTime = `${clockParts.hour}:${clockParts.minute}:${clockParts.second}`;
  const offset = clockParts.timeZoneName || '';
  const iso = instant.toISOString();
  return [
    '[DATA E HORA ATUAIS — geradas pelo relógio do servidor para esta rodada]',
    `Instante UTC: ${iso}`,
    `Data local: ${localDate}`,
    `Ano local: ${dateParts.year}`,
    `Hora local: ${localTime}`,
    `Fuso horário: ${zone}${offset ? ` (${offset})` : ''}`,
    'Use estes valores como referência para expressões como hoje, ontem e amanhã. Não adivinhe nem substitua por uma data fixa.',
  ].join('\n');
}
