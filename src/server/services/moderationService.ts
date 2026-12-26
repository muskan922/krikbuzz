export type ModerationCategory = 'profanity' | 'harassment' | 'threat' | 'abuse';

export interface ModerationResult {
  allowed: boolean;
  reason?: string;
  category?: ModerationCategory;
}

/**
 * Pluggable moderation interface. Part 4 can add an LLM-backed provider
 * implementing this interface without touching chat routes.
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
    // Strip zero-width / formatting characters
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    // Normalize common leetspeak substitutions
    .replace(/[@4]/g, 'a')
    .replace(/[3]/g, 'e')
    .replace(/[1!]/g, 'i')
    .replace(/[0]/g, 'o')
    .replace(/[$5]/g, 's')
    .replace(/[*]+/g, '')
    // Collapse stretched repeated characters (e.g. "fuuuuck" -> "fuuck")
    .replace(/([a-z])\1{2,}/g, '$1$1');
}

// Carefully scoped rules: block severe profanity, threats, and directed harassment
// while allowing normal cricket talk ("killer yorker", "smash them", "terrible bowling",
// "damn", "hell", "crap", "this team sucks").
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
