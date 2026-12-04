// Shared Groq client for the structured (JSON-returning) AI features — journey
// guides and ride-match insights. The helpline chatbot keeps its own call in
// chatbot/groq.ts since it returns free text.
const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";
// Groq retires models every few months (llama-3.3-70b-versatile is already gone),
// so the model is overridable without a code change.
export function groqModel(): string {
  return process.env.GROQ_MODEL || "openai/gpt-oss-120b";
}
const TIMEOUT_MS = 12000;

export function isGroqConfigured(): boolean {
  return Boolean(process.env.GROQ_API_KEY);
}

// Returns the parsed JSON object, or null on any failure (no key, timeout, bad
// JSON). Every caller has a non-AI fallback, so failures are logged, not thrown.
export async function groqJson<T>(system: string, user: string, maxTokens = 900): Promise<T | null> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: groqModel(),
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: 0.3,
        // gpt-oss is a reasoning model: its thinking shares this token budget,
        // so keep reasoning short and leave headroom for the JSON itself.
        reasoning_effort: "low",
        max_tokens: maxTokens + 1200,
        response_format: { type: "json_object" },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn(`[groq] ${res.status}: ${(await res.text().catch(() => "")).slice(0, 200)}`);
      return null;
    }
    const data = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const content = data.choices?.[0]?.message?.content;
    return content ? (JSON.parse(content) as T) : null;
  } catch (err) {
    console.warn("[groq] call failed:", err instanceof Error ? err.message : err);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

// Model output is untrusted input: clamp strings before they reach the client.
export function cleanText(value: unknown, max = 280): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";
}
