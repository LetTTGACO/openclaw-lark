import { beforeEach, describe, expect, it, vi } from 'vitest';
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

// mock cardkit 模块
vi.mock('../src/card/cardkit', () => ({
  createCardEntity: vi.fn(),
  sendCardByCardId: vi.fn(),
}));

import { createCardEntity, sendCardByCardId } from '../src/card/cardkit';
import { sendCardKitCardLark, sendTextLark } from '../src/messaging/outbound/deliver';

const baseParams = {
  cfg: {} as never,
  to: 'oc_test',
  card: buildNonStreamingCardKitCard({ text: 'hi' }),
  accountId: 'default',
};

describe('sendCardKitCardLark', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates entity then sends card_id reference', async () => {
    (createCardEntity as ReturnType<typeof vi.fn>).mockResolvedValue('card_id_xxx');
    (sendCardByCardId as ReturnType<typeof vi.fn>).mockResolvedValue({ messageId: 'om_1', chatId: 'oc_test' });

    const result = await sendCardKitCardLark(baseParams);
    expect(createCardEntity).toHaveBeenCalledWith(expect.objectContaining({ card: baseParams.card }));
    expect(sendCardByCardId).toHaveBeenCalledWith(expect.objectContaining({ cardId: 'card_id_xxx' }));
    expect(result.messageId).toBe('om_1');
  });

  it('throws on createCardEntity failure (no internal fallback)', async () => {
    (createCardEntity as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('cardkit down'));
    await expect(sendCardKitCardLark(baseParams)).rejects.toThrow('cardkit down');
    expect(sendCardByCardId).not.toHaveBeenCalled();
  });

  it('throws when card_id is empty', async () => {
    (createCardEntity as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    await expect(sendCardKitCardLark(baseParams)).rejects.toThrow('empty card_id');
  });
});

const { messageCreateMock, messageReplyMock, logErrorMock } = vi.hoisted(() => ({
  messageCreateMock: vi.fn().mockResolvedValue({ data: { message_id: 'om_post', chat_id: 'oc_t' } }),
  messageReplyMock: vi.fn().mockResolvedValue({ data: { message_id: 'om_reply', chat_id: 'oc_t' } }),
  logErrorMock: vi.fn(),
}));

vi.mock('../src/core/accounts', async () => {
  const actual = await vi.importActual<typeof import('../src/core/accounts')>('../src/core/accounts');
  return {
    ...actual,
    getLarkAccount: vi.fn(),
  };
});

vi.mock('../src/core/lark-client', () => ({
  LarkClient: {
    fromCfg: () => ({
      sdk: {
        im: {
          message: {
            create: messageCreateMock,
            reply: messageReplyMock,
          },
        },
      },
    }),
    runtime: {
      channel: {
        text: {
          chunkMarkdownText: (t: string) => [t],
          convertMarkdownTables: (t: string) => t,
          resolveMarkdownTableMode: () => 'none',
        },
      },
    },
  },
}));

vi.mock('../src/core/lark-logger', () => ({
  larkLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: logErrorMock, debug: vi.fn() }),
}));

import { feishuOutbound } from '../src/messaging/outbound/outbound';
import { getLarkAccount } from '../src/core/accounts';

const cfg = {} as never;

function setCardTransport(mode: 'interactive' | 'cardkit' | undefined) {
  (getLarkAccount as ReturnType<typeof vi.fn>).mockReturnValue({
    config: mode ? { cardTransport: mode } : {},
    configured: true,
    accountId: 'default',
  });
}

describe('feishuOutbound.sendText cardkit decision', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    messageCreateMock.mockResolvedValue({ data: { message_id: 'om_post', chat_id: 'oc_t' } });
    messageReplyMock.mockResolvedValue({ data: { message_id: 'om_reply', chat_id: 'oc_t' } });
  });

  it('routes plain text to CardKit when cardTransport=cardkit', async () => {
    setCardTransport('cardkit');
    (createCardEntity as ReturnType<typeof vi.fn>).mockResolvedValue('cid');
    (sendCardByCardId as ReturnType<typeof vi.fn>).mockResolvedValue({ messageId: 'om_k', chatId: 'oc_t' });

    const res = await feishuOutbound.sendText!({ cfg, to: 'oc_t', text: 'hello', accountId: 'default' } as never);
    expect(createCardEntity).toHaveBeenCalled();
    expect(sendCardByCardId).toHaveBeenCalledWith(expect.objectContaining({ to: 'oc_t' }));
    expect(res.messageId).toBe('om_k');
  });

  it('falls back to post text on CardKit failure', async () => {
    setCardTransport('cardkit');
    (createCardEntity as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'));
    const res = await feishuOutbound.sendText!({ cfg, to: 'oc_t', text: 'hello', accountId: 'default' } as never);
    expect(createCardEntity).toHaveBeenCalled();
    expect(logErrorMock).toHaveBeenCalled();
    expect(messageCreateMock).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          msg_type: 'post',
          content: expect.stringContaining('hello'),
        }),
      }),
    );
    expect(res.messageId).toBe('om_post');
  });

  it('does NOT route detected card JSON to CardKit even under cardkit mode', async () => {
    setCardTransport('cardkit');
    const v1CardJson = JSON.stringify({ config: {}, header: { title: { tag: 'plain_text', content: 'X' } }, elements: [] });
    await feishuOutbound.sendText!({ cfg, to: 'oc_t', text: v1CardJson, accountId: 'default' } as never);
    expect(createCardEntity).not.toHaveBeenCalled();
  });

  it('keeps plain text post when cardTransport unset (default)', async () => {
    setCardTransport(undefined);
    await feishuOutbound.sendText!({ cfg, to: 'oc_t', text: 'hello', accountId: 'default' } as never);
    expect(createCardEntity).not.toHaveBeenCalled();
  });

  it('keeps plain text post when cardTransport=interactive', async () => {
    setCardTransport('interactive');
    await feishuOutbound.sendText!({ cfg, to: 'oc_t', text: 'hello', accountId: 'default' } as never);
    expect(createCardEntity).not.toHaveBeenCalled();
  });
});

describe('cardkit influence boundary (internal entries unaffected)', () => {
  it('sendTextLark direct call does NOT consult cardTransport', async () => {
    setCardTransport('cardkit');
    // sendTextLark 无 cardkit 决策,直接发 post/interactive;createCardEntity 不应被调
    // (需 mock LarkClient 以避免真实 API 调用)
    await expect(sendTextLark({ cfg, to: 'oc_t', text: 'hello' } as never)).resolves.toBeDefined();
    expect(createCardEntity).not.toHaveBeenCalled();
  });
});
