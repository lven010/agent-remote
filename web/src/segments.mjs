export function emptySegments() {
  return [];
}

export function appendSegment(segments, kind, text, name, status) {
  if (!text) return segments;
  const next = Array.isArray(segments) ? segments.slice() : [];
  const last = next[next.length - 1];
  if (last && last.kind === kind && (kind === 'text' || kind === 'thinking')) {
    next[next.length - 1] = { ...last, text: `${last.text ?? ''}${text}` };
    return next;
  }
  if (kind === 'tool' && last && last.kind === 'tool' && last.name === name) {
    next[next.length - 1] = { ...last, text: `${last.text ?? ''}${text}`, ...(status ? { status } : {}) };
    return next;
  }
  next.push({ kind, text, ...(name ? { name } : {}), ...(status ? { status } : {}) });
  return next;
}

export function segmentsFromParts(parts) {
  if (!Array.isArray(parts)) return [];
  let segments = [];
  for (const part of parts) {
    if (!part || typeof part !== 'object') continue;
    if (part.type === 'text') {
      segments = appendSegment(segments, 'text', part.text ?? '');
      continue;
    }
    if (part.type === 'reasoning') {
      const text = typeof part.text === 'string' ? part.text : part.reasoning ?? '';
      segments = appendSegment(segments, 'thinking', text);
      continue;
    }
    if (part.type === 'tool' || part.type === 'tool-call' || part.type === 'tool_call') {
      const name = part.tool ?? part.name ?? part.toolName ?? 'tool';
      const status = String(part.state?.status ?? '').toLowerCase();
      segments = appendSegment(segments, 'tool', describeToolPart(part), name, status);
    }
  }
  return segments;
}

function describeToolPart(part) {
  const state = part.state ?? {};
  const input = state.input && typeof state.input === 'object' ? state.input : null;
  const head =
    firstString(state.title, input?.description, input?.command, input?.filePath, input?.path, input?.pattern, input?.query) ?? '';
  const lines = [];
  if (head) lines.push(head);

  const rest = {};
  if (input) {
    for (const key of Object.keys(input)) {
      if (key === 'description' || key === 'command' || key === 'filePath' || key === 'path' || key === 'pattern' || key === 'query') continue;
      rest[key] = input[key];
    }
  }
  if (Object.keys(rest).length > 0) lines.push(safeJson(rest));

  if (typeof state.output === 'string' && state.output) lines.push(state.output);
  else if (typeof state.error === 'string' && state.error) lines.push(state.error);

  if (lines.length === 0 && typeof part.text === 'string') lines.push(part.text);
  return lines.join('\n').slice(0, 4000);
}

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

function safeJson(value) {
  try {
    return JSON.stringify(value).slice(0, 1200);
  } catch {
    return '';
  }
}

export function textOf(segments) {
  if (!Array.isArray(segments)) return '';
  return segments
    .filter((segment) => (segment.kind ?? 'text') === 'text')
    .map((segment) => segment.text ?? '')
    .join('');
}
