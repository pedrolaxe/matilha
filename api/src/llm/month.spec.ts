import { describe, expect, it } from 'vitest';
import { monthOf, monthRange, shiftMonth, startOfMonth } from './llm-config.service.js';

describe('mês do uso e do orçamento (Brasília)', () => {
  it('a virada é à meia-noite de Brasília, não de UTC', () => {
    const lateDecember = new Date('2027-01-01T02:59:59Z');
    expect(monthOf(lateDecember)).toBe('2026-12');
    expect(startOfMonth(lateDecember).toISOString()).toBe('2026-12-01T03:00:00.000Z');
    expect(monthOf(new Date('2027-01-01T03:00:00Z'))).toBe('2027-01');
  });

  it('intervalo e mês vizinho atravessam o ano', () => {
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    const { from, to } = monthRange('2026-12');
    expect([from.toISOString(), to.toISOString()]).toEqual(['2026-12-01T03:00:00.000Z', '2027-01-01T03:00:00.000Z']);
  });
});
