import type { AiProvider } from './aiProvider.js';

export type ModerationCategory = 'profanity' | 'harassment' | 'threat' | 'abuse';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  category?: ModerationCategory;
}

/**
 * Pluggable moderation interface. Supports deterministic local moderation
 * and optional LLM-backed moderation with safe fallback.
 */
export interface ModerationService {
  check(text: string): Promise<ModerationResult> | ModerationResult;
}

interface ModerationRule {
  category: ModerationCategory;
  reason: string;
  pattern: RegExp;
}

function normalizeForModeration(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[*]+/g, '')
    .replace(/([a-z])\1{2,}/g, '$1$1');
}

const RULES: ModerationRule[] = [
  {
    category: 'threat',
    reason: 'Message contains violent or threatening language.',
    pattern:
      /\b(i will|i'll|ill|going to|gonna|imma)\s+(kill|murder|stab|shoot|beat up|hurt|bomb)\s+(you|him|her|them|everyone|the stadium|the umpire|the player)\b|\b(bomb threat|shoot up|stab you|murder you|kill you)\b/i,
  },
  {
    category: 'harassment',
    reason: 'Message contains harassment or self-harm encouragement.',
    pattern:
      /\b(kill yourself|kys|go die|hope you die|you deserve to die|drop dead)\b|\b(you are|ur|you're)\s+(a\s+)?(pathetic|worthless|disgusting)\s+(idiot|loser|moron|piece of)\b/i,
  },
  {
    category: 'profanity',
    reason: 'Message contains prohibited profanity.',
    pattern:
      /\b(fuck|fucking|fucked|fucker|motherfucker|mf|bitch|bitches|asshole|arsehole|bastard|cunt|dickhead|whore|slut|bullshit)\b/i,
  },
  {
    category: 'abuse',
    reason: 'Message contains abusive or hateful slurs.',
    pattern: /\b(nigger|nigga|faggot|retard|retarded|chink|kike|spic)\b/i,
  },
];

export class LocalModerationService implements ModerationService {
  check(text: string): ModerationResult {
    const cleaned = text.trim();
    const normalized = normalizeForModeration(cleaned);

    for (const rule of RULES) {
      if (rule.pattern.test(cleaned) || rule.pattern.test(normalized)) {
        return {
          allowed: false,
          category: rule.category,
          reason: rule.reason,
        };
      }
    }

    return { allowed: true };
  }
}

/**
 * Runs fast deterministic moderation first, then optionally consults an AI provider
 * for nuanced harassment/threats. Any AI timeout/error falls back safely to local.
 */
export class HybridModerationService implements ModerationService {
  constructor(
    private readonly local: LocalModerationService,
    private readonly aiProvider: AiProvider | null,
    private readonly options?: { timeoutMs?: number }
  ) {}

  async check(text: string): Promise<ModerationResult> {
    const localResult = this.local.check(text);
    if (!localResult.allowed || !this.aiProvider) {
      return localResult;
    }

    const prompt = [
      'You are a chat moderator for a live cricket fan chat.',
      'Return ONLY compact JSON: {"allowed":true} or {"allowed":false,"reason":"short reason"}.',
      'Block threats, hate speech, harassment, self-harm encouragement, or severe abuse.',
      'ALLOW normal cricket discussion, team criticism, umpire complaints, rivalry banter, and mild slang (e.g. damn, sucks, killer yorker, smash them).',
      `MESSAGE: ${JSON.stringify(text)}`,
    ].join('\n');

    try {
      const raw = await this.aiProvider.generateText(prompt, {
        timeoutMs: this.options?.timeoutMs,
        maxTokens: 60,
        temperature: 0,
      });

      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) return localResult;
      const parsed = JSON.parse(jsonMatch[0]) as { allowed?: unknown; reason?: unknown };
      if (parsed.allowed === false) {
        return {
          allowed: false,
          category: 'abuse',
          reason:
            typeof parsed.reason === 'string' && parsed.reason.trim().length > 0
              ? parsed.reason.trim().slice(0, 140)
              : 'Message violates community guidelines.',
        };
      }
      return localResult;
    } catch {
      return localResult;
    }
  }
}
