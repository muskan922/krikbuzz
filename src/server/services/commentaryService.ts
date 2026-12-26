import type { BallEvent, CommentaryEvent } from '../../shared/types.js';
import type { Repositories } from '../db/repositories/types.js';
import { hasOnlyAllowedNumbers, type AiProvider } from './aiProvider.js';

export class CommentaryService {
  constructor(
    private readonly repos: Repositories,
    private readonly aiProvider: AiProvider | null,
    private readonly options?: { timeoutMs?: number }
  ) {}

  /**
   * Asynchronously enhances a ball's deterministic commentary using the configured LLM.
   * Never throws and never blocks ball storage or initial WebSocket broadcast.
   */
  enhanceAsync(ball: BallEvent, onUpdated: (event: CommentaryEvent) => void): void {
    if (!this.aiProvider) return;
    void this.enhance(ball)
      .then((event) => {
        if (event) onUpdated(event);
      })
      .catch(() => {
        // Keep deterministic commentary on any AI error/timeout.
      });
  }

  async enhance(ball: BallEvent): Promise<CommentaryEvent | null> {
    if (!this.aiProvider) return null;

    const facts = {
      innings: ball.innings,
      overLabel: `${ball.over}.${ball.ballInOver}`,
      batter: ball.batter,
      bowler: ball.bowler,
      runs: ball.runs,
      extraRuns: ball.extraRuns,
      extraType: ball.extraType,
      wicket: ball.wicket,
      score: {
        runs: ball.score.runs,
        wickets: ball.score.wickets,
        overs: ball.score.overs,
      },
      fallbackCommentary: ball.commentary,
    };

    const prompt = [
      'Write exactly ONE concise cricket commentary sentence (under 180 characters) for this delivery.',
      'Use ONLY the JSON facts below.',
      'Never invent player statistics, records, injuries, crowd reactions, or prior match history.',
      'Do not include newlines, quotes, or markdown.',
      `FACTS: ${JSON.stringify(facts)}`,
    ].join('\n');

    try {
      const raw = await this.aiProvider.generateText(prompt, {
        timeoutMs: this.options?.timeoutMs,
        maxTokens: 90,
        temperature: 0.3,
      });

      const cleaned = raw.replace(/\s+/g, ' ').replace(/^["']|["']$/g, '').trim();
      if (!cleaned || cleaned.length > 220) return null;
      if (!hasOnlyAllowedNumbers(cleaned, facts)) return null;

      this.repos.balls.updateCommentary(ball.matchId, ball.seq, cleaned);
      return {
        type: 'commentary',
        matchId: ball.matchId,
        seq: ball.seq,
        commentary: cleaned,
      };
    } catch {
      return null;
    }
  }
}
