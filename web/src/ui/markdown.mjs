export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PLACEHOLDER = '\u0000';

export function renderMarkdown(source) {
  const escaped = escapeHtml(source);
  const blocks = [];

  let text = escaped.replace(/```([a-zA-Z0-9_+-]*)\r?\n?([\s\S]*?)```/g, (_match, lang, code) => {
    const langAttr = lang ? ` data-lang="${lang}"` : '';
    blocks.push(`<pre><code${langAttr}>${code.replace(/\r?\n$/, '')}</code></pre>`);
    return `${PLACEHOLDER}${blocks.length - 1}${PLACEHOLDER}`;
  });

  text = text.replace(/`([^`\n]+)`/g, (_match, code) => `<code>${code}</code>`);
  text = text.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  text = text.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  text = text.replace(
    /\[([^\]\n]+)\]\((https?:[^)\s]+)\)/g,
    '<a href="$2" target="_blank" rel="noreferrer noopener">$1</a>'
  );

  const paragraphs = text.split(/\n{2,}/);
  const rendered = paragraphs
    .map((paragraph) => {
      const trimmed = paragraph.trim();
      if (!trimmed) return '';
      if (new RegExp(`^${PLACEHOLDER}\\d+${PLACEHOLDER}$`).test(trimmed)) return trimmed;
      const lines = trimmed.split('\n');
      const isList = lines.every((line) => /^\s*([-*+]|\d+\.)\s+/.test(line));
      if (isList) {
        const items = lines
          .map((line) => `<li>${line.replace(/^\s*([-*+]|\d+\.)\s+/, '')}</li>`)
          .join('');
        return `<ul>${items}</ul>`;
      }
      return `<p>${lines.join('<br />')}</p>`;
    })
    .filter(Boolean)
    .join('');

  return rendered.replace(new RegExp(`${PLACEHOLDER}(\\d+)${PLACEHOLDER}`, 'g'), (_m, index) => blocks[Number(index)] ?? '');
}
