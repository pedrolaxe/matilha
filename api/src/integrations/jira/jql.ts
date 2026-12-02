/**
 * Separa o filtro do ORDER BY de um JQL livre. Devolve null se aspas ou parênteses
 * não fecham: um ")" sobrando sairia do parêntese em que o filtro é embrulhado.
 */
export function splitOrderBy(jql: string): { where: string; orderBy: string } | null {
  let depth = 0;
  let quote = '';
  let order = -1;
  for (let i = 0; i < jql.length; i++) {
    const ch = jql[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '\\') {
      i++;
    } else if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      if (--depth < 0) return null;
    } else if (depth === 0 && order < 0 && (i === 0 || /[\s)"']/.test(jql[i - 1])) && /^order\s+by\s/i.test(jql.slice(i))) {
      order = i;
    }
  }
  if (quote || depth !== 0) return null;
  return order < 0 ? { where: jql.trim(), orderBy: '' } : { where: jql.slice(0, order).trim(), orderBy: jql.slice(order).trim() };
}
