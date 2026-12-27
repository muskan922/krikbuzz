import { useState, type FormEvent } from 'react';
import { askMatch } from '../api.js';
import { SparklesIcon } from './Icons.js';

const SUGGESTED_QUESTIONS = [
  'What is the current score?',
  'Who is the top scorer?',
  'Who has the most wickets?',
  'Highest-scoring over?',
  'Last over summary',
  'Leaderboard leader?',
];

interface AskMatchPanelProps {
  matchId: string;
}

export function AskMatchPanel({ matchId }: AskMatchPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [answer, setAnswer] = useState<string | null>(null);
  const [askedQuestion, setAskedQuestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [answerTick, setAnswerTick] = useState(0);

  const submitQuestion = async (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;

    setLoading(true);
    setError(null);
    setAskedQuestion(trimmed);
    try {
      const result = await askMatch(matchId, trimmed);
      setAnswer(result.answer);
      setAnswerTick((t) => t + 1);
    } catch (err) {
      setAnswer(null);
      setError(err instanceof Error ? err.message : 'Unable to answer right now.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submitQuestion(question);
  };

  const isRefusal = answer?.toLowerCase().startsWith("i can't answer that");

  return (
    <section className="panel ask-panel" aria-label="Ask the match">
      <div className="panel-header">
        <h2 className="panel-title-icon">
          <SparklesIcon width={16} height={16} className="icon-blue" />
          Ask the Match
        </h2>
        <span className="grounded-badge">Grounded facts</span>
      </div>

      <p className="ask-sub">
        Strictly answered from stored balls, scorecard stats, and live leaderboard data.
      </p>

      <div className="chip-row" role="group" aria-label="Suggested match questions">
        {SUGGESTED_QUESTIONS.map((item) => (
          <button
            key={item}
            type="button"
            className="suggestion-chip"
            disabled={loading}
            onClick={() => {
              setQuestion(item);
              void submitQuestion(item);
            }}
          >
            {item}
          </button>
        ))}
      </div>

      <form className="ask-form" onSubmit={handleSubmit}>
        <label htmlFor="ask-input" className="sr-only">
          Ask a question about the match
        </label>
        <div className="chat-input-row">
          <input
            id="ask-input"
            type="text"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Who is the top scorer?"
          />
          <button
            type="submit"
            className="btn btn-primary touch-target"
            disabled={loading || question.trim().length === 0}
          >
            {loading ? '…' : 'Ask'}
          </button>
        </div>
      </form>

      {loading && (
        <div className="ask-thinking" role="status" aria-label="Checking stored match facts">
          <span>Checking match facts</span>
          <span className="thinking-dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        </div>
      )}

      {!loading && error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {!loading && !error && answer && (
        <div
          key={answerTick}
          className={`ask-answer card-pop-in ${isRefusal ? 'ask-refusal' : ''}`}
          role="status"
          aria-live="polite"
        >
          {askedQuestion && <p className="ask-q">Q: {askedQuestion}</p>}
          <p className="ask-a">{answer}</p>
        </div>
      )}
    </section>
  );
}
