import { describe, expect, it } from 'vitest';
import { buildNonStreamingCardKitCard } from '../src/card/builder';

describe('buildNonStreamingCardKitCard', () => {
  it('builds a v2 CardKit card with streaming_mode=false', () => {
    const card = buildNonStreamingCardKitCard({ text: 'hello **world**' });
    expect(card.schema).toBe('2.0');
    expect((card.config as Record<string, unknown>).streaming_mode).toBe(false);
    const elements = (card.body as { elements: unknown[] }).elements;
    expect(elements).toHaveLength(1);
    expect((elements[0] as Record<string, unknown>).tag).toBe('markdown');
    // optimizeMarkdownStyle(cardVersion=2) applied
    expect((elements[0] as Record<string, unknown>).content).toContain('hello');
  });

  it('does not attach element_id (non-streaming needs no tracking)', () => {
    const card = buildNonStreamingCardKitCard({ text: 'x' });
    const el = (card.body as { elements: Record<string, unknown>[] }).elements[0];
    expect(el.element_id).toBeUndefined();
  });

  it('sets summary from stripped text', () => {
    const card = buildNonStreamingCardKitCard({ text: '**bold** plain' });
    const summary = (card.config as { summary?: { content: string } }).summary;
    expect(summary?.content).toBe('bold plain');
  });

  it('sanitizes tables beyond limit to code blocks', () => {
    // 生成超过 FEISHU_CARD_TABLE_LIMIT 张表格,验证被降级为 code block
    const tables = Array.from({ length: 50 }, (_, i) => `| a${i} | b${i} |\n|---|---|\n| 1 | 2 |`).join('\n\n');
    const card = buildNonStreamingCardKitCard({ text: tables });
    const content = (card.body as { elements: Record<string, unknown>[] }).elements[0].content as string;
    // 超限表格被 ``` 包裹
    expect(content).toContain('```');
  });
});
