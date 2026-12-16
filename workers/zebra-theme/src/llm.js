/** Optional OpenAI-compatible rewrite. The key stays in the worker environment. */

export async function rewriteDescription(text, previous, env, fetchImpl = fetch) {
  const key = env.LLM_API_KEY;
  if (!key) return '';
  const url = env.LLM_API_URL || 'https://api.openai.com/v1/chat/completions';
  const model = env.LLM_MODEL || 'gpt-4o-mini';
  const prior = previous?.surfaceWord
    ? `Current theme: ${previous.surfaceWord}, grid hue ${Math.round(previous.gridHue || 0)}.`
    : 'No current theme.';
  const response = await fetchImpl(url, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${key}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      max_tokens: 80,
      messages: [
        {
          role: 'system',
          content: 'You rewrite a request for colors on a synthesizer theme. Reply with one plain sentence. Name the surface color and, if they mentioned the grid, knobs, panels, or lettering, that color too. If they say warmer, more red, darker, lighter, or instead, keep those words. No layout talk.',
        },
        { role: 'user', content: `${prior}\nRequest: ${text}` },
      ],
    }),
  });
  if (!response.ok) throw new Error(`model ${response.status}`);
  const payload = await response.json();
  const sentence = payload.choices?.[0]?.message?.content || payload.output_text || '';
  return String(sentence).replace(/\s+/g, ' ').trim().slice(0, 400);
}
