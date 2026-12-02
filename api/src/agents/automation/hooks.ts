/** Leitura dos webhooks que acionam agentes: só o que importa vira texto para o canal. */

/** Começo da mensagem de sistema de um webhook (a de rotina é outra). */
export const HOOK_PREFIX = '⚡';

export type HookSource = 'sentry' | 'azure-devops' | 'generic';
export const HOOK_SOURCES: HookSource[] = ['sentry', 'azure-devops', 'generic'];
export const SOURCE_LABEL: Record<HookSource, string> = { sentry: 'Sentry', 'azure-devops': 'Azure DevOps', generic: 'Webhook' };

export interface HookEvent {
  /** Uma ou poucas linhas em markdown para a mensagem do canal. */
  summary: string;
  /** Mesmo evento chegando de novo (reenvio, várias regras) não aciona duas vezes. */
  dedupeKey: string | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {});
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * Sentry: alerta de issue da integração interna (data.event + data.triggered_rule),
 * webhook de issue (data.issue) ou o plugin antigo de WebHooks (campos na raiz).
 */
export function parseSentry(body: unknown): HookEvent {
  const root = obj(body);
  const data = obj(root.data);
  const event = obj(data.event);
  const issue = obj(data.issue);
  const title = text(event.title) || text(issue.title) || text(root.message) || text(root.culprit) || 'Erro sem título';
  const env = text(event.environment) || text(obj(root.event).environment) || tagValue(event.tags, 'environment');
  const level = text(event.level) || text(issue.level) || text(root.level);
  const project = text(root.project_name) || text(obj(issue.project).slug) || text(event.project);
  const where = text(event.culprit) || text(issue.culprit) || text(root.culprit);
  const url = text(event.web_url) || text(issue.web_url) || text(issue.permalink) || text(root.url);
  const shortId = text(issue.shortId);
  const rule = text(data.triggered_rule);
  const issueId = text(event.issue_id) || text(issue.id) || text(root.id);
  const parts = [
    `${shortId ? `**${shortId}** ` : ''}${clip(title, 200)}`,
    [project && `projeto ${project}`, env && `ambiente ${env}`, level && `nível ${level}`].filter(Boolean).join(', '),
    where && `em \`${clip(where, 160)}\``,
    rule && `regra: ${rule}`,
    url,
  ].filter(Boolean);
  return { summary: parts.join('\n'), dedupeKey: issueId ? `sentry:${issueId}` : null };
}

function tagValue(tags: unknown, key: string) {
  if (!Array.isArray(tags)) return '';
  for (const t of tags) {
    if (Array.isArray(t) && t[0] === key) return text(t[1]);
    const o = obj(t);
    if (o.key === key) return text(o.value);
  }
  return '';
}

const branch = (ref: string) => ref.replace(/^refs\/heads\//, '');

/** Azure DevOps (service hooks): PR criado ou atualizado, work item criado ou atualizado; outros pelo texto do evento. */
export function parseAzureDevOps(body: unknown): HookEvent {
  const root = obj(body);
  const type = text(root.eventType);
  const r = obj(root.resource);
  if (type.startsWith('git.pullrequest')) {
    const id = text(r.pullRequestId);
    const repo = text(obj(r.repository).name);
    const verb = type.endsWith('.created') ? 'aberto' : type.endsWith('.merged') ? 'concluído' : 'atualizado';
    const parts = [
      `PR **#${id}** ${verb} em ${repo}: ${clip(text(r.title), 200)}`,
      `${branch(text(r.sourceRefName))} → ${branch(text(r.targetRefName))}, por ${text(obj(r.createdBy).displayName) || 'alguém'}`,
      text(obj(obj(r._links).web).href) || text(r.url),
    ].filter(Boolean);
    return { summary: parts.join('\n'), dedupeKey: id ? `azdo:pr:${id}:${type}:${text(obj(r.lastMergeSourceCommit).commitId)}` : null };
  }
  if (type.startsWith('workitem')) {
    const fields = obj(r.fields);
    const revised = obj(r.revision);
    const id = text(r.id) || text(r.workItemId);
    const title = text(fields['System.Title']) || text(obj(revised.fields)['System.Title']);
    const state = text(fields['System.State']) || text(obj(revised.fields)['System.State']);
    const verb = type.endsWith('.created') ? 'criado' : 'atualizado';
    return {
      summary: [`Work item **#${id}** ${verb}${title ? `: ${clip(title, 200)}` : ''}`, state && `estado ${state}`, text(obj(obj(r._links).html).href)]
        .filter(Boolean)
        .join('\n'),
      dedupeKey: id ? `azdo:wi:${id}:${type}:${text(r.rev)}` : null,
    };
  }
  const message = text(obj(root.detailedMessage).markdown) || text(obj(root.message).markdown) || text(obj(root.message).text);
  return { summary: clip(message || `Evento ${type || 'desconhecido'}`, 1500), dedupeKey: text(root.id) ? `azdo:${text(root.id)}` : null };
}

/** Qualquer JSON: as primeiras linhas do corpo, formatado. */
export function parseGeneric(body: unknown): HookEvent {
  const raw = typeof body === 'string' ? body : JSON.stringify(body, null, 2);
  return { summary: `\`\`\`json\n${clip(raw ?? '', 2500)}\n\`\`\``, dedupeKey: null };
}

export function parseHook(source: HookSource, body: unknown): HookEvent {
  if (source === 'sentry') return parseSentry(body);
  if (source === 'azure-devops') return parseAzureDevOps(body);
  return parseGeneric(body);
}

/** Filtro do gatilho: o texto precisa aparecer no resumo ou no corpo (sem diferenciar maiúsculas). */
export function passesFilter(filter: string | null | undefined, event: HookEvent, body: unknown) {
  const f = filter?.trim().toLowerCase();
  if (!f) return true;
  return event.summary.toLowerCase().includes(f) || JSON.stringify(body ?? '').toLowerCase().includes(f);
}
