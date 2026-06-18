import { describe, expect, it } from 'vitest';
import { FeishuConfigSchema } from '../src/core/config-schema';

describe('FeishuAccountConfigSchema cardTransport', () => {
  it('accepts interactive and cardkit at top level', () => {
    expect(FeishuConfigSchema.parse({ cardTransport: 'interactive' }).cardTransport).toBe('interactive');
    expect(FeishuConfigSchema.parse({ cardTransport: 'cardkit' }).cardTransport).toBe('cardkit');
  });

  it('defaults to undefined when omitted', () => {
    expect(FeishuConfigSchema.parse({}).cardTransport).toBeUndefined();
  });

  it('accepts cardTransport at account level', () => {
    const parsed = FeishuConfigSchema.parse({
      accounts: { default: { cardTransport: 'cardkit' } },
    });
    expect(parsed.accounts?.default.cardTransport).toBe('cardkit');
  });

  it('rejects unsupported values', () => {
    expect(() => FeishuConfigSchema.parse({ cardTransport: 'slack' })).toThrow();
  });
});
