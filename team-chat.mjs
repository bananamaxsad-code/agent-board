import { randomUUID } from 'node:crypto';

export function writeMessage(messages, run, info) {
  const message = {
    id: randomUUID(), at: info.at || new Date().toISOString(), run: run.id,
    author: info.author, kind: info.kind || 'agent', text: info.text,
  };
  if (info.to) message.to = info.to;
  if (info.target) message.target = info.target;
  if (info.url) message.url = info.url;
  if (info.participant) message.participant = info.participant;
  messages.push(message);
  return message;
}

export function splitReply(value) {
  const marker = value.match(/(?:^|\n)<agent-board>\s*([\s\S]*?)\s*<\/agent-board>\s*$/);
  if (!marker) return { text: value, actions: {} };
  try {
    const data = JSON.parse(marker[1]);
    if (!data || typeof data !== 'object') return { text: value, actions: {} };
    return { text: value.slice(0, marker.index).trim(), actions: data };
  } catch {
    return { text: value, actions: {} };
  }
}

export function browserLink(value) {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const link = new URL(value);
    if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password) return '';
    return link.href;
  } catch {
    return '';
  }
}

export function visibleContext(messages, participant, taskDependencies, run) {
  const dependencies = new Set(taskDependencies);
  const visible = messages.filter((message) => (!message.target || message.target === participant) &&
    !(message.run === run && message.participant && dependencies.has(message.participant))).slice(-10);
  return visible.map((message) => ({
    from: message.author, to: message.to || 'команда', text: message.text.slice(0, 330),
  }));
}
