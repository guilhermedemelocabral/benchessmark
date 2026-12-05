import { describe, expect, it } from 'vitest';
import { formatarFaixaUsd, formatarUsd, multiplicarFaixa } from '../src/lib/custos';

describe('formatarUsd', () => {
  it('usa vírgula e 2 casas; abaixo de US$ 0,01 mostra "< US$ 0,01"', () => {
    expect(formatarUsd(0.004)).toBe('< US$ 0,01');
    expect(formatarUsd(0.0099)).toBe('< US$ 0,01');
    expect(formatarUsd(0)).toBe('< US$ 0,01');
    expect(formatarUsd(0.01)).toBe('US$ 0,01');
    expect(formatarUsd(0.125)).toBe('US$ 0,13');
    expect(formatarUsd(1.5)).toBe('US$ 1,50');
    expect(formatarUsd(1234.5)).toBe('US$ 1.234,50');
  });
});

describe('formatarFaixaUsd', () => {
  it('mostra "~típico a pior"; pontas iguais viram um valor só; abaixo de 1 centavo não leva til', () => {
    expect(formatarFaixaUsd({ tipico: 0.12, pior: 0.8 })).toBe('~US$ 0,12 a US$ 0,80');
    expect(formatarFaixaUsd({ tipico: 1.5, pior: 1.5 })).toBe('~US$ 1,50');
    expect(formatarFaixaUsd({ tipico: 0.004, pior: 0.009 })).toBe('< US$ 0,01');
    expect(formatarFaixaUsd({ tipico: 0.004, pior: 0.05 })).toBe('< US$ 0,01 a US$ 0,05');
  });
});

describe('multiplicarFaixa', () => {
  it('multiplica as duas pontas (a mesma conta de estimarSerie, no servidor)', () => {
    const serie = multiplicarFaixa(4, { tipico: 0.1, pior: 0.3 });
    expect(serie.tipico).toBeCloseTo(0.4, 10);
    expect(serie.pior).toBeCloseTo(1.2, 10);
  });
});
