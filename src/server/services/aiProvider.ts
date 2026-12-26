import type { AiConfig } from '../config.js';

export interface AiGenerateOptions {
  timeoutMs?: number;
  maxTokens?: number;
  temperature?: number;
}

/**
 * Provider-agnostic LLM interface.
 * Gemini is implemented first; Groq or OpenRouter can be added behind this interface later.
 */
export interface AiProvider {
  readonly name: string;
  generateText(prompt: string, options?: AiGenerateOptions): Promise<string>;
}

/**
 * Verifies that every standalone numeric token in candidateText appears in the
 * allowed fact set (with tolerance for trailing decimal formatting like 12.0 vs 12).
 */
export function hasOnlyAllowedNumbers(candidateText: string, allowedContext: unknown): boolean {
  const allowedSource =
    typeof allowedContext === 'string' ? allowedContext : JSON.stringify(allowedContext);
  const allowedMatches = allowedSource.match(/\d+(?:\.\d+)?/g) ?? [];
  const allowed = new Set<string>();

  for (const token of allowedMatches) {
    allowed.add(token);
    const num = Number(token);
    if (Number.isFinite(num)) {
      allowed.add(String(num));
      allowed.add(num.toFixed(0));
      allowed.add(num.toFixed(1));
      allowed.add(num.toFixed(2));
    }
  }

  const candidateMatches = candidateText.match(/\d+(?:\.\d+)?/g) ?? [];
  for (const token of candidateMatches) {
    const num = Number(token);
    if (
      allowed.has(token) ||
      (Number.isFinite(num) && (allowed.has(String(num)) || allowed.has(num.toFixed(2))))
    ) {
      continue;
    }
    return false;
  }

  return true;
}

export class GeminiAiProvider implements AiProvider {
  readonly name = 'gemini';

  constructor(
    private readonly apiKey: string,
    private readonly model: string,
    private readonly defaultTimeoutMs: number
  ) {}

  async generateText(prompt: string, options?: AiGenerateOptions): Promise<string> {
    const timeoutMs = options?.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent?key=${encodeURIComponent(this.apiKey)}`;

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: options?.temperature ?? 0.2,
            maxOutputTokens: options?.maxTokens ?? 180,
          },
        }),
      });

      if (!response.ok) {
        throw new Error(`Gemini API returned HTTP ${response.status}`);
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };

      const text = data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? '')
        .join('')
        .trim();

      if (!text) {
        throw new Error('Gemini API returned an empty response.');
      }

      return text;
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createAiProvider(config: AiConfig): AiProvider | null {
  if (config.provider === 'none') return null;

  if (config.provider === 'gemini') {
    if (!config.geminiApiKey) return null;
    return new GeminiAiProvider(config.geminiApiKey, config.geminiModel, config.timeoutMs);
  }

  // Future provider slots (Groq, OpenRouter) can be implemented here without changing callers.
  return null;
}
