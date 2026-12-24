// 三个平台转换器共同输出的结构定义（唯一真源）。
//
// DevEco(OpenCode)、Hermes、Claude 各自把原始数据转成这里的形状；
// 前端再把它折成 segments 渲染。新增字段先改这里，再改各端转换器。

/** parts 的规范类型；DevEco 会额外带 step-* / file 等上游类型，由前端忽略 */
export const CANONICAL_PART_TYPES = ['text', 'reasoning', 'tool'];

export const MESSAGE_KEYS = ['id', 'role', 'type', 'created', 'completed', 'parts', 'text'];

/** 构造一条标准消息。各端只负责取原始值，字段形状在这里统一。 */
export function shapeMessage(input = {}) {
  const parts = Array.isArray(input.parts) ? input.parts : [];
  return {
    id: String(input.id ?? ''),
    role: input.role === 'user' ? 'user' : 'assistant',
    type: typeof input.type === 'string' && input.type ? input.type : 'text',
    created: Number(input.created) || 0,
    completed: Number(input.completed) || null,
    parts,
    text: typeof input.text === 'string' ? input.text : ''
  };
}

/**
 * 校验一条消息是否符合标准结构。
 * strictParts：只允许 CANONICAL_PART_TYPES（Hermes / Claude 用）；
 * DevEco 透传上游 parts，用非 strict。
 */
export function checkMessage(message, options = {}) {
  const strictParts = options.strictParts === true;
  const errors = [];
  if (!message || typeof message !== 'object') return ['message 不是对象'];

  if (typeof message.id !== 'string' || !message.id) errors.push('id 必须是非空字符串');
  if (message.role !== 'user' && message.role !== 'assistant') errors.push('role 必须是 user 或 assistant');
  if (typeof message.type !== 'string' || !message.type) errors.push('type 必须是非空字符串');
  if (!Number.isFinite(message.created)) errors.push('created 必须是数字');
  if (message.completed !== null && !Number.isFinite(message.completed)) errors.push('completed 必须是数字或 null');
  if (typeof message.text !== 'string') errors.push('text 必须是字符串');

  if (!Array.isArray(message.parts)) {
    errors.push('parts 必须是数组');
  } else {
    message.parts.forEach((part, index) => {
      if (!part || typeof part !== 'object') {
        errors.push(`parts[${index}] 不是对象`);
        return;
      }
      if (typeof part.type !== 'string' || !part.type) {
        errors.push(`parts[${index}].type 必须是非空字符串`);
        return;
      }
      if (strictParts && !CANONICAL_PART_TYPES.includes(part.type)) {
        errors.push(`parts[${index}].type 不在规范类型内：${part.type}`);
        return;
      }
      if (part.type === 'text' && typeof part.text !== 'string') errors.push(`parts[${index}].text 必须是字符串`);
      if (part.type === 'reasoning' && typeof part.text !== 'string') errors.push(`parts[${index}].text 必须是字符串`);
      if (part.type === 'tool' && typeof part.tool !== 'string') errors.push(`parts[${index}].tool 必须是字符串`);
    });
  }

  return errors;
}

/** 校验会话结构；time.created / time.updated 与顶层 created / updated 二选一。 */
export function checkSession(session) {
  const errors = [];
  if (!session || typeof session !== 'object') return ['session 不是对象'];

  if (typeof session.id !== 'string' || !session.id) errors.push('id 必须是非空字符串');
  if (typeof session.title !== 'string') errors.push('title 必须是字符串');
  if (typeof session.agent !== 'string' || !session.agent) errors.push('agent 必须是非空字符串');

  const created = session.time?.created ?? session.created;
  const updated = session.time?.updated ?? session.updated;
  if (!Number.isFinite(Number(created))) errors.push('created 必须是数字');
  if (!Number.isFinite(Number(updated))) errors.push('updated 必须是数字');

  return errors;
}

export function assertMessages(messages, options) {
  const problems = [];
  messages.forEach((message, index) => {
    const errors = checkMessage(message, options);
    if (errors.length) problems.push(`#${index} ${message?.id ?? '?'}: ${errors.join('；')}`);
  });
  return problems;
}
