import { describe, expect, it } from 'vitest';
import { toPrefixQuery } from './search.service.js';

describe('toPrefixQuery', () => {
  it('cada palavra vira prefixo, unidas por E', () => {
    expect(toPrefixQuery('Deploy  Produção')).toBe('deploy:* & produção:*');
  });

  it('descarta operadores e pontuação do tsquery', () => {
    expect(toPrefixQuery("a|b & !c ' :*(x)")).toBe('a:* & b:* & c:* & x:*');
  });

  it('sem letras nem números não há consulta', () => {
    expect(toPrefixQuery('!!! ---')).toBe('');
  });
});
