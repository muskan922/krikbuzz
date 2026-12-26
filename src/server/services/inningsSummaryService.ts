import type { InningsSummaryDto, InningsSummaryEvent } from '../../shared/types.js';
import type { Repositories } from '../db/repositories/types.js';
import { hasOnlyAllowedNumbers, type AiProvider } from './aiProvider.js';
import { getTeamNamesForInnings } from './ballSimulator.js';
import { computeInningsOverFacts } from './matchFacts.js';
import { formatOvers, reconcileInningsScorecard } from './scoring.js';

export class InningsSummaryService {
  constructor(
    private readonly repos: Repositories,
    private readonly aiProvider: AiProvider | null,
    private readonly options?: { timeoutMs?: number }
  ) {}

  getSummaries(matchId: string): InningsSummaryDto[] {
    return this.repos.summaries.findByMatch(matchId);
  }

  async generateAndSave(matchId: string, innings: number): Promise<InningsSummaryEvent | null> {
    const existing = this.repos.summaries.findByMatchAndInnings(matchId, innings);
    if (existing) {
      return {
        type: 'innings_summary',
        matchId: existing.matchId,
        innings: existing.innings,
        highlights: existing.highlights,
      };
    }

    const match = this.repos.matches.findById(matchId);
    if (!match) return null;

    const inningsBalls = this.repos.balls.findByInnings(matchId, innings);
    if (inningsBalls.length === 0) return null;

    const { battingTeam } = getTeamNamesForInnings(match, innings);
    const scorecard = reconcileInningsScorecard(inningsBalls);
    const batters = Object.values(scorecard.batters).sort(
      (a, b) => b.runs - a.runs || a.ballsFaced - b.ballsFaced || a.name.localeCompare(b.name)
    );
    const bowlers = Object.values(scorecard.bowlers).sort(
      (a, b) =>
        b.wickets - a.wickets ||
        a.runsConceded - b.runsConceded ||
        b.legalBalls - a.legalBalls ||
        a.name.localeCompare(b.name)
    );
    const overs = computeInningsOverFacts(inningsBalls, innings);
    const biggestOver = [...overs].sort((a, b) => b.runs - a.runs || b.wickets - a.wickets)[0];
    const wicketOver = [...overs].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0];

    const topBatter = batters[0];
    const topBowler = bowlers[0];

    const fallbackHighlights: [string, string, string] = [
      topBatter
        ? `${battingTeam} posted ${scorecard.score.runs}/${scorecard.score.wickets} in ${scorecard.score.overs} overs; top scorer ${topBatter.name} made ${topBatter.runs} (${topBatter.ballsFaced} balls).`
        : `${battingTeam} posted ${scorecard.score.runs}/${scorecard.score.wickets} in ${scorecard.score.overs} overs.`,
      topBowler && topBowler.wickets > 0
        ? `Best bowler: ${topBowler.name} took ${topBowler.wickets} wicket${topBowler.wickets === 1 ? '' : 's'} for ${topBowler.runsConceded} runs in ${formatOvers(topBowler.legalBalls)} overs.`
        : topBowler
          ? `Bowling summary: ${topBowler.name} conceded ${topBowler.runsConceded} runs in ${formatOvers(topBowler.legalBalls)} overs with 0 wickets.`
          : 'No bowling figures recorded in this innings.',
      wicketOver && wicketOver.wickets >= 2
        ? `Turning point: Over ${wicketOver.displayOver} brought ${wicketOver.wickets} wickets for ${wicketOver.runs} runs (biggest over: Over ${biggestOver.displayOver} with ${biggestOver.runs} runs).`
        : biggestOver
          ? `Biggest over: Over ${biggestOver.displayOver} yielded ${biggestOver.runs} runs and ${biggestOver.wickets} wicket${biggestOver.wickets === 1 ? '' : 's'}.`
          : `Extras contributed ${scorecard.extras} runs to the innings total.`,
    ];

    let highlights: [string, string, string] = fallbackHighlights;

    if (this.aiProvider) {
      const facts = {
        innings,
        battingTeam,
        score: scorecard.score,
        extras: scorecard.extras,
        topBatter,
        topBowler: topBowler
          ? {
              name: topBowler.name,
              wickets: topBowler.wickets,
              runsConceded: topBowler.runsConceded,
              overs: formatOvers(topBowler.legalBalls),
            }
          : null,
        biggestOver,
        wicketOver,
      };

      const prompt = [
        'Write a JSON array of EXACTLY 3 concise plain-text highlights for this completed cricket innings.',
        'Use ONLY the JSON facts below. Add NO extra numbers or outside facts.',
        'Respond ONLY with a JSON array of 3 strings.',
        `FACTS: ${JSON.stringify(facts)}`,
      ].join('\n');

      try {
        const raw = await this.aiProvider.generateText(prompt, {
          timeoutMs: this.options?.timeoutMs,
          maxTokens: 200,
          temperature: 0.2,
        });
        const matchArr = raw.match(/\[[\s\S]*\]/);
        if (matchArr) {
          const parsed = JSON.parse(matchArr[0]) as unknown;
          if (
            Array.isArray(parsed) &&
            parsed.length === 3 &&
            parsed.every((item) => typeof item === 'string' && item.trim().length > 0 && item.length <= 220) &&
            hasOnlyAllowedNumbers(parsed.join(' '), facts)
          ) {
            highlights = [parsed[0].trim(), parsed[1].trim(), parsed[2].trim()];
          }
        }
      } catch {
        // Keep deterministic grounded highlights on failure/timeout.
      }
    }

    const saved = this.repos.summaries.upsert({
      matchId,
      innings,
      highlights,
      createdAt: new Date().toISOString(),
    });

    return {
      type: 'innings_summary',
      matchId: saved.matchId,
      innings: saved.innings,
      highlights: saved.highlights,
    };
  }
}
