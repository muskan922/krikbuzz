import type { Repositories } from '../db/repositories/types.js';
import { ApiError } from '../middleware/errorHandler.js';
import { hasOnlyAllowedNumbers, type AiProvider } from './aiProvider.js';
import { computeMatchFacts, type MatchFacts } from './matchFacts.js';

export const ASK_REFUSAL = "I can't answer that from the stored match data.";

type QuestionIntent =
  | 'target'
  | 'player_stats'
  | 'top_scorer'
  | 'most_boundaries'
  | 'team_boundaries'
  | 'extras'
  | 'top_bowler'
  | 'last_wicket'
  | 'highest_over'
  | 'last_over'
  | 'last_ball'
  | 'current_players'
  | 'batting_team'
  | 'innings'
  | 'leaderboard'
  | 'winning'
  | 'wickets'
  | 'overs'
  | 'run_rate'
  | 'score'
  | 'unsupported';

function findMentionedPlayer(
  question: string,
  facts: MatchFacts
): { kind: 'batter' | 'bowler'; name: string } | null {
  const q = question.toLowerCase();
  const asksBowling = /\b(wicket|wickets|bowl|bowled|bowling|conced|economy|over)\b/.test(q);

  const matchName = (fullName: string): boolean => {
    const lower = fullName.toLowerCase();
    if (q.includes(lower)) return true;
    const parts = lower.split(/\s+/).filter((part) => part.length >= 4);
    // Match unique first/last name when it appears as a whole word.
    return parts.some((part) => new RegExp(`\\b${part}\\b`, 'i').test(q));
  };

  if (asksBowling) {
    const bowler = facts.bowlers.find((b) => matchName(b.name));
    if (bowler) return { kind: 'bowler', name: bowler.name };
  }

  const batter = facts.batters.find((b) => matchName(b.name));
  if (batter) return { kind: 'batter', name: batter.name };

  const bowler = facts.bowlers.find((b) => matchName(b.name));
  if (bowler) return { kind: 'bowler', name: bowler.name };

  return null;
}

function detectIntent(question: string, facts: MatchFacts): QuestionIntent {
  const q = question.toLowerCase();

  // Explicitly refuse out-of-scope questions even when they contain cricket words.
  if (
    /\b(career|world cup|ipl history|odi|test match|weather|rain|temperature|stadium capacity|crowd|attendance|injury|injured|next match|next year|tomorrow|yesterday|salary|net worth|age|birthday|wife|girlfriend|coach|umpire name|captain|toss|virat|rohit|dhoni|bumrah|sachin)\b/.test(
      q
    )
  ) {
    return 'unsupported';
  }

  // Player-specific lookup (matches full or unique first/last name in stored innings).
  if (facts.hasBalls && findMentionedPlayer(q, facts)) return 'player_stats';

  if (/\b(target|required run rate|rrr|need to win|runs needed|chase|kitna chahiye)\b/.test(q)) {
    return 'target';
  }
  if (/\b(leaderboard|leader|top fan|first place|prediction winner|most points|rankings?|rank|points)\b/.test(q)) {
    return 'leaderboard';
  }
  if (/\b(most boundar|most fours|most sixes|highest boundar|kisne zyada)\b/.test(q)) {
    return 'most_boundaries';
  }
  if (/\b(how many fours|how many sixes|total fours|total sixes|total boundar|four kitne|six kitne|chauk|chhakk|boundaries|4s|6s|fours|sixes)\b/.test(q)) {
    return 'team_boundaries';
  }
  if (/\b(extra|extras|wide|wides|no[- ]?ball|no[- ]?balls|kitne extra)\b/.test(q)) {
    return 'extras';
  }
  if (/\b(top scorer|highest scorer|leading scorer|most runs|leading run|best batter|best batsman|top batter|sabse zyada run|zyada run)\b/.test(q)) {
    return 'top_scorer';
  }
  if (/\b(most wickets|top bowler|best bowler|wicket taker|leading bowler|wickets taken by|sabse zyada wicket|zyada wicket)\b/.test(q)) {
    return 'top_bowler';
  }
  if (/\b(last wicket|latest wicket|who got out|who was out|kon out|kaun out|fall of wicket|recent wicket|dismissed)\b/.test(q)) {
    return 'last_wicket';
  }
  if (/\b(highest[- ]scoring over|highest over|biggest over|most expensive over|best over|sabse bada over|mehenga over)\b/.test(q)) {
    return 'highest_over';
  }
  if (/\b(last over|recent over|previous over|recent balls|over summary|pichla over|pichhla over)\b/.test(q)) {
    return 'last_over';
  }
  if (/\b(last ball|latest ball|previous ball|latest delivery|last delivery|pichli ball|last mein kya hua|aakhiri ball)\b/.test(q)) {
    return 'last_ball';
  }
  if (/\b(who is batting|who is bowling|current batter|current batsman|current bowler|on strike|striker|batting kon|batting kaun|bowling kon|bowling kaun|abhi kon|khel raha|khel rahi)\b/.test(q)) {
    return 'current_players';
  }
  if (/\b(which team is batting|who is batting team|batting team|bowling team|kaunsi team)\b/.test(q)) {
    return 'batting_team';
  }
  if (/\b(which innings|what innings|current innings|kaunsi innings|kaun si innings)\b/.test(q)) {
    return 'innings';
  }
  if (/\b(who is winning|who is ahead|match winner|jeet raha|jeeta|kaun jeet)\b/.test(q)) {
    return 'winning';
  }
  if (/\b(how many wickets|wickets lost|wickets down|wickets fallen|wickets|wicket|kitne wicket|kitni wicket)\b/.test(q)) {
    return 'wickets';
  }
  if (/\b(how many overs|overs completed|overs bowled|current over|overs|kitne over)\b/.test(q)) {
    return 'overs';
  }
  if (/\b(run rate|crr|scoring rate)\b/.test(q)) return 'run_rate';
  if (/\b(score|total runs|current total|how many runs|kitna score|kitne run|run kya|score kya|summary|highlights|match status|match haal|kya chal raha|kya hua)\b/.test(q)) {
    return 'score';
  }

  return 'unsupported';
}

function buildDeterministicAnswer(intent: QuestionIntent, facts: MatchFacts, question: string): string {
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
    case 'player_stats': {
      const hit = findMentionedPlayer(question, facts);
      if (!hit) return ASK_REFUSAL;
      if (hit.kind === 'bowler') {
        const b = facts.bowlers.find((item) => item.name === hit.name);
        if (!b) return ASK_REFUSAL;
        return `${b.name} has bowled ${b.overs} overs, conceding ${b.runsConceded} runs and taking ${b.wickets} wicket${b.wickets === 1 ? '' : 's'} (wides: ${b.wides}, no-balls: ${b.noBalls}) in innings ${facts.innings}.`;
      }
      const p = facts.batters.find((item) => item.name === hit.name);
      if (!p) return ASK_REFUSAL;
      return `${p.name} has scored ${p.runs} run${p.runs === 1 ? '' : 's'} off ${p.ballsFaced} ball${p.ballsFaced === 1 ? '' : 's'} (${p.fours} four${p.fours === 1 ? '' : 's'}, ${p.sixes} six${p.sixes === 1 ? '' : 'es'}) in innings ${facts.innings} and is ${p.out ? 'out' : 'not out'}.`;
    }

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

    case 'team_boundaries':
      return `In innings ${facts.innings}, ${facts.battingTeam} have hit ${facts.totalFours} four${facts.totalFours === 1 ? '' : 's'} and ${facts.totalSixes} six${facts.totalSixes === 1 ? '' : 'es'} (${facts.totalFours + facts.totalSixes} total boundaries).`;

    case 'extras':
      return `Innings ${facts.innings} has ${facts.extras} extra run${facts.extras === 1 ? '' : 's'} (${facts.wides} wide${facts.wides === 1 ? '' : 's'}, ${facts.noBalls} no-ball${facts.noBalls === 1 ? '' : 's'}).`;

    case 'top_bowler':
      if (!facts.topBowler || facts.topBowler.wickets === 0) {
        return `No bowler has taken a wicket in innings ${facts.innings} yet.`;
      }
      return `${facts.topBowler.name} leads the bowling with ${facts.topBowler.wickets} wicket${facts.topBowler.wickets === 1 ? '' : 's'} for ${facts.topBowler.runsConceded} runs in ${facts.topBowler.overs} overs.`;

    case 'last_wicket':
      if (!facts.lastWicket) {
        return `No wickets have fallen in innings ${facts.innings} yet.`;
      }
      return `Last wicket: ${facts.lastWicket.commentary}`;

    case 'highest_over':
      if (!facts.highestOver) return ASK_REFUSAL;
      return `The highest-scoring over in innings ${facts.innings} is Over ${facts.highestOver.displayOver} with ${facts.highestOver.runs} runs and ${facts.highestOver.wickets} wicket${facts.highestOver.wickets === 1 ? '' : 's'}.`;

    case 'last_over':
      if (!facts.lastOver) return ASK_REFUSAL;
      return `Over ${facts.lastOver.displayOver} in innings ${facts.innings} produced ${facts.lastOver.runs} runs and ${facts.lastOver.wickets} wicket${facts.lastOver.wickets === 1 ? '' : 's'} across ${facts.lastOver.ballsCount} deliveries.`;

    case 'last_ball':
      if (!facts.lastBall) return ASK_REFUSAL;
      return `Last ball: ${facts.lastBall.commentary}`;

    case 'current_players':
      return `Latest delivery in innings ${facts.innings}: ${facts.currentBowler} bowling to ${facts.currentBatter}. Score is ${facts.score.runs}/${facts.score.wickets} (${facts.score.overs} overs).`;

    case 'batting_team':
      return `${facts.battingTeam} are batting against ${facts.bowlingTeam} in innings ${facts.innings}.`;

    case 'innings':
      return `This is innings ${facts.innings}: ${facts.battingTeam} are ${facts.score.runs}/${facts.score.wickets} in ${facts.score.overs} overs.`;

    case 'winning':
      if (facts.target) {
        return facts.target.remaining === 0
          ? `${facts.battingTeam} have reached the target of ${facts.target.runs}.`
          : `${facts.battingTeam} need ${facts.target.remaining} more run${facts.target.remaining === 1 ? '' : 's'} from ${facts.target.ballsRemaining} balls to chase ${facts.target.runs}.`;
      }
      return `${facts.battingTeam} are currently setting the first-innings score at ${facts.score.runs}/${facts.score.wickets} in ${facts.score.overs} overs (CRR ${facts.score.runRate}).`;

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

    const intent = detectIntent(question, facts);
    const fallbackAnswer = buildDeterministicAnswer(intent, facts, question);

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
