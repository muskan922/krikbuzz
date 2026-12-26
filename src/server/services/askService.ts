import type { Repositories } from '../db/repositories/types.js';
import { ApiError } from '../middleware/errorHandler.js';
import { hasOnlyAllowedNumbers, type AiProvider } from './aiProvider.js';
import { computeMatchFacts, type MatchFacts } from './matchFacts.js';

export const ASK_REFUSAL = "I can't answer that from the stored match data.";

type QuestionIntent =
  | 'target'
  | 'top_scorer'
  | 'most_boundaries'
  | 'top_bowler'
  | 'highest_over'
  | 'last_over'
  | 'last_ball'
  | 'leaderboard'
  | 'wickets'
  | 'overs'
  | 'run_rate'
  | 'score'
  | 'unsupported';

function detectIntent(question: string): QuestionIntent {
  const q = question.toLowerCase();

  // Explicitly reject common out-of-scope queries even if they mention cricket words.
  if (
    /\b(career|world cup|ipl history|weather|rain|stadium capacity|crowd|attendance|injury|injured|next match|next year|tomorrow|yesterday|salary|net worth|age|birthday|wife|coach|umpire name)\b/.test(
      q
    )
  ) {
    return 'unsupported';
  }

  if (/\b(target|required run rate|rrr|need to win|runs needed|chase)\b/.test(q)) return 'target';
  if (/\b(leaderboard|leader|top fan|first place|prediction winner|most points|rankings?)\b/.test(q)) {
    return 'leaderboard';
  }
  if (/\b(most boundar|most fours|most sixes|boundaries|fours and sixes|4s and 6s)\b/.test(q)) {
    return 'most_boundaries';
  }
  if (/\b(top scorer|highest scorer|leading scorer|most runs|leading run|best batter|best batsman|top batter)\b/.test(q)) {
    return 'top_scorer';
  }
  if (/\b(most wickets|top bowler|best bowler|wicket taker|leading bowler|wickets taken by)\b/.test(q)) {
    return 'top_bowler';
  }
  if (/\b(highest[- ]scoring over|highest over|biggest over|most expensive over|best over)\b/.test(q)) {
    return 'highest_over';
  }
  if (/\b(last over|recent over|previous over|recent balls|over summary)\b/.test(q)) {
    return 'last_over';
  }
  if (/\b(last ball|latest ball|previous ball|latest delivery|last delivery)\b/.test(q)) {
    return 'last_ball';
  }
  if (/\b(how many wickets|wickets lost|wickets down|wickets fallen|wickets)\b/.test(q)) {
    return 'wickets';
  }
  if (/\b(how many overs|overs completed|overs bowled|current over|overs)\b/.test(q)) {
    return 'overs';
  }
  if (/\b(run rate|crr|scoring rate)\b/.test(q)) return 'run_rate';
  if (/\b(score|total runs|current total|how many runs|summary|match status)\b/.test(q)) return 'score';

  return 'unsupported';
}

function buildDeterministicAnswer(intent: QuestionIntent, facts: MatchFacts): string {
  if (intent === 'unsupported') return ASK_REFUSAL;

  if (intent === 'leaderboard') {
    if (!facts.leaderboardLeader) {
      return 'No scored predictions are on the leaderboard yet.';
    }
    return `${facts.leaderboardLeader.name} leads the prediction leaderboard with ${facts.leaderboardLeader.totalPoints} points (${facts.leaderboardLeader.correctPredictions} exact).`;
  }

  if (!facts.hasBalls) {
    return 'No deliveries have been bowled yet, so there is no match data for that yet.';
  }

  switch (intent) {
    case 'target':
      if (!facts.target) return ASK_REFUSAL;
      return facts.target.requiredRunRate !== null
        ? `Target is ${facts.target.runs}. ${facts.battingTeam} need ${facts.target.remaining} runs from ${facts.target.ballsRemaining} balls (RRR ${facts.target.requiredRunRate}).`
        : `Target is ${facts.target.runs}. ${facts.battingTeam} need ${facts.target.remaining} runs.`;

    case 'top_scorer':
      if (!facts.topScorer) return ASK_REFUSAL;
      return `${facts.topScorer.name} is the top scorer in innings ${facts.innings} with ${facts.topScorer.runs} run${facts.topScorer.runs === 1 ? '' : 's'} off ${facts.topScorer.ballsFaced} ball${facts.topScorer.ballsFaced === 1 ? '' : 's'} (${facts.topScorer.fours} four${facts.topScorer.fours === 1 ? '' : 's'}, ${facts.topScorer.sixes} six${facts.topScorer.sixes === 1 ? '' : 'es'}).`;

    case 'most_boundaries':
      if (!facts.mostBoundaries) {
        return `No boundaries (fours or sixes) have been hit in innings ${facts.innings} yet.`;
      }
      return `${facts.mostBoundaries.name} has the most boundaries with ${facts.mostBoundaries.totalBoundaries} (${facts.mostBoundaries.fours} four${facts.mostBoundaries.fours === 1 ? '' : 's'}, ${facts.mostBoundaries.sixes} six${facts.mostBoundaries.sixes === 1 ? '' : 'es'}).`;

    case 'top_bowler':
      if (!facts.topBowler || facts.topBowler.wickets === 0) {
        return `No bowler has taken a wicket in innings ${facts.innings} yet.`;
      }
      return `${facts.topBowler.name} leads the bowling with ${facts.topBowler.wickets} wicket${facts.topBowler.wickets === 1 ? '' : 's'} for ${facts.topBowler.runsConceded} runs in ${facts.topBowler.overs} overs.`;

    case 'highest_over':
      if (!facts.highestOver) return ASK_REFUSAL;
      return `The highest-scoring over in innings ${facts.innings} is Over ${facts.highestOver.displayOver} with ${facts.highestOver.runs} runs and ${facts.highestOver.wickets} wicket${facts.highestOver.wickets === 1 ? '' : 's'}.`;

    case 'last_over':
      if (!facts.lastOver) return ASK_REFUSAL;
      return `Over ${facts.lastOver.displayOver} in innings ${facts.innings} produced ${facts.lastOver.runs} runs and ${facts.lastOver.wickets} wicket${facts.lastOver.wickets === 1 ? '' : 's'} across ${facts.lastOver.ballsCount} deliveries.`;

    case 'last_ball':
      if (!facts.lastBall) return ASK_REFUSAL;
      return `Last ball: ${facts.lastBall.commentary}`;

    case 'wickets':
      return `${facts.battingTeam} have lost ${facts.score.wickets} wicket${facts.score.wickets === 1 ? '' : 's'} in innings ${facts.innings}.`;

    case 'overs':
      return `${facts.score.overs} overs (${facts.score.legalBalls} legal balls) have been bowled in innings ${facts.innings}.`;

    case 'run_rate':
      return `The current run rate in innings ${facts.innings} is ${facts.score.runRate} (${facts.score.runs}/${facts.score.wickets} in ${facts.score.overs} overs).`;

    case 'score':
      return `${facts.battingTeam} are ${facts.score.runs}/${facts.score.wickets} after ${facts.score.overs} overs in innings ${facts.innings} (CRR ${facts.score.runRate}).`;
  }
}

export class AskService {
  constructor(
    private readonly repos: Repositories,
    private readonly aiProvider: AiProvider | null,
    private readonly options: { oversPerInnings: number; timeoutMs?: number }
  ) {}

  async ask(matchId: string, question: string): Promise<{ answer: string }> {
    const facts = computeMatchFacts(this.repos, matchId, this.options.oversPerInnings);
    if (!facts) {
      throw new ApiError(404, `Match "${matchId}" was not found.`);
    }

    const intent = detectIntent(question);
    const fallbackAnswer = buildDeterministicAnswer(intent, facts);

    if (intent === 'unsupported' || (intent === 'target' && !facts.target) || !this.aiProvider) {
      return { answer: fallbackAnswer };
    }

    const prompt = [
      'You are answering a fan question about a live cricket match.',
      'Use ONLY the JSON FACTS provided below.',
      'Do NOT add any numbers, statistics, records, or facts that are not in FACTS.',
      `If FACTS cannot answer the question, respond with EXACTLY: ${ASK_REFUSAL}`,
      'Keep your answer to 1 or 2 concise plain-text sentences.',
      `QUESTION: ${JSON.stringify(question)}`,
      `FACTS: ${JSON.stringify(facts)}`,
    ].join('\n');

    try {
      const raw = await this.aiProvider.generateText(prompt, {
        timeoutMs: this.options.timeoutMs,
        maxTokens: 120,
        temperature: 0.1,
      });

      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (!cleaned) return { answer: fallbackAnswer };
      if (!hasOnlyAllowedNumbers(cleaned, facts)) {
        return { answer: fallbackAnswer };
      }

      return { answer: cleaned };
    } catch {
      return { answer: fallbackAnswer };
    }
  }
}
