// One call to gpt-oss-120b on Cloudflare Workers AI, for api/v1/rephrase.mjs. Called directly (no AI Gateway, so
// nothing is logged on Cloudflare's side), reasoning effort low (Assaf, 2026-12-13), with the request shape of the
// bakeoff's `cloudflare` adapter (code/rephrase/tools/bakeoff/lib/providers.mjs). Files starting with _ in api/ are
// not routes on Vercel.
//
// A failed call throws a ModelError that carries only a short reason, never the provider's error body (it can echo
// the prompt) or the fetch error's message.

export const MODEL = '@cf/openai/gpt-oss-120b';
export const PROVIDER = 'cloudflare';
const MAX_TOKENS = 4096;
// Workers AI price for gpt-oss-120b: $0.35 and $0.75 per million input and output tokens, read 2026-11-14 from
// https://developers.cloudflare.com/workers-ai/platform/pricing/ (code/rephrase/tools/bakeoff/candidates.json). Kept in
// hundredths of a millionth of a dollar per token, so the sums stay whole numbers.
const PRICE_IN_X100 = 35, PRICE_OUT_X100 = 75;

export class ModelError extends Error {
  /** @param {string} reason  'timeout', 'network', 'http_<status>' or 'bad_reply' */
  constructor(reason) { super(reason); this.name = 'ModelError'; this.reason = reason; }
}

/**
 * Whether a failed call may still have run, and cost, on Cloudflare's side: everything after the request went out
 * except a 4xx, which Cloudflare refuses before running the model. A 408 is the exception: Workers AI sends it when
 * the model ran too long, so it may have run.
 */
export const mayHaveRun = reason => reason === 'http_408' || !/^http_4\d\d$/.test(reason);

/**
 * @returns {Promise<{text: string, finishReason: string|null, refused: boolean, inputTokens: number|null,
 *   outputTokens: number|null}>}
 */
export async function callModel({ system, user }, { token, account, timeoutMs }) {
  let res;
  try {
    res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/ai/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({
        model: MODEL,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        max_completion_tokens: MAX_TOKENS,
        reasoning_effort: 'low',
      }),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    });
  } catch (e) {
    throw new ModelError(e?.name === 'TimeoutError' || e?.name === 'AbortError' ? 'timeout' : 'network');
  }
  if (!res.ok) {
    try { await res.body?.cancel(); } catch { /* the body is never read */ }
    throw new ModelError(`http_${res.status}`);
  }
  let json;
  try { json = await res.json(); } catch { throw new ModelError('bad_reply'); }

  const root = json?.result && json.choices === undefined ? json.result : json;   // Cloudflare may wrap in {result}
  const choice = root?.choices?.[0];
  const message = choice?.message ?? {};
  const text = typeof message.content === 'string' ? message.content
    // only text parts (as the bakeoff's textFromParts): a reasoning part must never join the rewrite
    : Array.isArray(message.content)
      ? message.content.filter(p => p && (p.type === undefined || p.type === 'text') && typeof p.text === 'string')
        .map(p => p.text).join('')
    : '';
  const finishReason = choice?.finish_reason ?? null;
  const usage = root?.usage ?? {};
  return {
    text,
    finishReason,
    refused: Boolean(message.refusal) || finishReason === 'content_filter',
    inputTokens: Number.isFinite(usage.prompt_tokens) ? usage.prompt_tokens : null,
    outputTokens: Number.isFinite(usage.completion_tokens) ? usage.completion_tokens : null,   // includes reasoning
  };
}

/**
 * A call's cost in millionths of a dollar, rounded up. Without token counts it assumes the worst (a token per
 * character of the prompt and the whole output allowance), so the budget fails closed.
 */
export function costMicro({ inputTokens, outputTokens }, promptChars) {
  const input = inputTokens ?? promptChars, output = outputTokens ?? MAX_TOKENS;
  return Math.ceil((input * PRICE_IN_X100 + output * PRICE_OUT_X100) / 100);
}
