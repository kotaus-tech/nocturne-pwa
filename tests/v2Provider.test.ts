import { afterEach, describe, expect, it, vi } from "vitest";
import { requestV2JsonDetailed, type V2Turn } from "../src/services/v2/provider";
import type { ApiConfig } from "../src/types";

const config: ApiConfig = {
  mode: "openai",
  baseUrl: "https://example.test/v1",
  apiKey: "test-key",
  model: "google/gemini-3.8-flash",
  temperature: 0.2,
  contextWindow: 20,
};
const turns: V2Turn[] = [{ role: "user", content: "Extract a JSON object." }];

function mockFetch(...responses: Response[]) {
  const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => {
    const response = responses.shift();
    if (!response) throw new Error("Unexpected request");
    return response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return () => fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
}

function completion() {
  return Response.json({ choices: [{ message: { content: '{"ok":true}' }, finish_reason: "stop" }] });
}

function rejection(status: number, message: string, param?: string) {
  return Response.json({ error: { message, param } }, { status });
}

afterEach(() => vi.unstubAllGlobals());

describe("V2 reasoning and output limits", () => {
  it.each([
    ["https://openrouter.ai/api/v1", "google/gemini-3.8-flash", { reasoning: { enabled: false } }],
    ["https://ru-openrouter.ru/api/v1", "deepseek/deepseek-r1", { reasoning: { enabled: false } }],
    ["https://polza.ai/api/v1", "google/gemini-3.8-flash", { reasoning: { effort: "none" } }],
    ["https://api.deepseek.com/v1", "deepseek-chat", { thinking: { type: "disabled" } }],
  ])("uses a compatible reasoning parameter for %s", async (baseUrl, model, expected) => {
    const bodies = mockFetch(completion());
    await requestV2JsonDetailed({ ...config, baseUrl, model }, turns, 16384, { disableReasoning: true });
    expect(bodies()).toEqual([expect.objectContaining({ max_tokens: 16384, ...expected })]);
  });

  it.each([400, 422])("retries once without rejected reasoning on HTTP %i", async (status) => {
    const bodies = mockFetch(rejection(status, "Unsupported parameter", "reasoning"), completion());
    const result = await requestV2JsonDetailed(config, turns, 16384, { disableReasoning: true });
    expect(result.value).toEqual({ ok: true });
    expect(bodies()).toHaveLength(2);
    expect(bodies()[0].reasoning).toEqual({ enabled: false });
    expect(bodies()[1]).not.toHaveProperty("reasoning");
    expect(bodies()[1].max_tokens).toBe(16384);
  });

  it("returns valid JSON after a gateway rejects the 16384 token cap", async () => {
    const bodies = mockFetch(rejection(400, "max_tokens must be at most 8192"), completion());
    const result = await requestV2JsonDetailed(config, turns, 16384, { disableReasoning: true });
    expect(result.value).toEqual({ ok: true });
    expect(result.metadata).toMatchObject({ requestedMaxTokens: 16384, effectiveMaxTokens: 8192 });
    expect(bodies().map(({ max_tokens }) => max_tokens)).toEqual([16384, 8192]);
  });

  it("keeps reasoning disabled when retrying a rejected output cap and reports the actual usage", async () => {
    const bodies = mockFetch(
      rejection(422, "max_tokens must be at most 8192"),
      Response.json({
        choices: [{ message: { content: '{"ok":true}' }, finish_reason: "length" }],
        usage: { completion_tokens: 8192, completion_tokens_details: { reasoning_tokens: 8000 } },
      })
    );
    await expect(requestV2JsonDetailed(config, turns, 16384, { disableReasoning: true })).rejects.toMatchObject({
      name: "V2OutputLimitError",
      message: expect.stringContaining("запрошено maxTokens=16384, после повтора maxTokens=8192, completion_tokens=8192, reasoning_tokens=8000"),
      metadata: {
        finishReason: "length",
        requestedMaxTokens: 16384,
        effectiveMaxTokens: 8192,
        usage: { outputTokens: 8192, reasoningTokens: 8000 },
      },
    });
    expect(bodies()).toEqual([
      expect.objectContaining({ max_tokens: 16384, reasoning: { enabled: false } }),
      expect.objectContaining({ max_tokens: 8192, reasoning: { enabled: false } }),
    ]);
  });

  it("changes both rejected parameters in a single retry", async () => {
    const bodies = mockFetch(
      rejection(400, "reasoning is not supported and max_tokens cannot exceed 8192"),
      rejection(422, "The model rejected max_tokens")
    );
    await expect(requestV2JsonDetailed(config, turns, 16384, { disableReasoning: true })).rejects.toThrow();
    expect(bodies()).toHaveLength(2);
    expect(bodies()[1].max_tokens).toBe(8192);
    expect(bodies()[1]).not.toHaveProperty("reasoning");
  });

  it("does not retry unrelated HTTP validation errors", async () => {
    const bodies = mockFetch(rejection(400, "The requested model does not exist"));
    await expect(requestV2JsonDetailed(config, turns, 16384, { disableReasoning: true })).rejects.toThrow();
    expect(bodies()).toHaveLength(1);
  });

  it.each([
    ["gemini-2.5-flash", { thinkingBudget: 0 }],
    ["gemini-3.8-flash", { thinkingLevel: "LOW" }],
  ])("uses OFF thinking settings for native %s", async (model, thinkingConfig) => {
    const bodies = mockFetch(Response.json({
      candidates: [{ finishReason: "STOP", content: { parts: [{ text: '{"ok":true}' }] } }],
    }));
    await requestV2JsonDetailed({ ...config, mode: "gemini", model }, turns, 16384, { disableReasoning: true });
    expect(bodies()).toEqual([expect.objectContaining({
      generationConfig: { maxOutputTokens: 16384, responseMimeType: "application/json", temperature: 0.9, thinkingConfig },
    })]);
  });

  it("uses native Gemini usageMetadata after falling back to 8192", async () => {
    const bodies = mockFetch(
      rejection(400, "Invalid maxOutputTokens"),
      Response.json({
        candidates: [{ finishReason: "MAX_TOKENS" }],
        usageMetadata: { candidatesTokenCount: 192, thoughtsTokenCount: 8000 },
      })
    );
    await expect(requestV2JsonDetailed(
      { ...config, mode: "gemini", model: "gemini-3.8-flash" }, turns, 16384, { disableReasoning: true }
    )).rejects.toMatchObject({
      name: "V2OutputLimitError",
      metadata: {
        finishReason: "MAX_TOKENS",
        requestedMaxTokens: 16384,
        effectiveMaxTokens: 8192,
        usage: { outputTokens: 192, reasoningTokens: 8000 },
      },
    });
    expect(bodies().map(({ generationConfig }) => generationConfig.maxOutputTokens)).toEqual([16384, 8192]);
    expect(bodies()[1].generationConfig.thinkingConfig).toEqual({ thinkingLevel: "LOW" });
  });
});
