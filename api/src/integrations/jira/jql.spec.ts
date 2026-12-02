import { describe, expect, it } from 'vitest';
import { splitOrderBy } from './jql.js';

describe('splitOrderBy', () => {
  it('separa a ordenação', () => {
    expect(splitOrderBy('status = Done ORDER BY created ASC')).toEqual({ where: 'status = Done', orderBy: 'ORDER BY created ASC' });
    expect(splitOrderBy('text ~ "order by x"')).toEqual({ where: 'text ~ "order by x"', orderBy: '' });
    expect(splitOrderBy('order by updated')).toEqual({ where: '', orderBy: 'order by updated' });
  });

  it('recusa o que escaparia do filtro', () => {
    expect(splitOrderBy('a = 1) OR (project = SECRET')).toBeNull();
    expect(splitOrderBy('text ~ "aberto')).toBeNull();
    expect(splitOrderBy('text ~ "a\\\\" ) OR (b = 1')).toBeNull();
    expect(splitOrderBy('(a = 1')).toBeNull();
  });

  it('parêntese entre aspas não conta', () => {
    expect(splitOrderBy('text ~ "a)" AND (b = 1)')?.where).toBe('text ~ "a)" AND (b = 1)');
  });
});
