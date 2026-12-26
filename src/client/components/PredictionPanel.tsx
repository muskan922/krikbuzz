import { useState } from 'react';
import {
  PREDICTION_BUCKETS,
  type AuthResponse,
  type BallEvent,
  type PredictionBucket,
  type PredictionDto,
  type PredictionTarget,
} from '../../shared/types.js';
import { submitPrediction } from '../api.js';

interface PredictionPanelProps {
  matchId: string;
  auth: AuthResponse | null;
  latestBall: BallEvent | null;
  nextTarget: PredictionTarget | null;
  predictions: PredictionDto[];
  onPredictionSubmitted: (prediction: PredictionDto) => void;
}

export function PredictionPanel({
  matchId,
  auth,
  latestBall,
  nextTarget,
  predictions,
  onPredictionSubmitted,
}: PredictionPanelProps) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const currentOverLabel = latestBall
    ? `Inn ${latestBall.innings} · Over ${latestBall.over + 1}.${latestBall.ballInOver}`
    : 'Pre-match';

  const existingForTarget = nextTarget
    ? predictions.find((p) => p.innings === nextTarget.innings && p.over === nextTarget.over)
    : undefined;

  const isLocked = !nextTarget || nextTarget.locked;
  const recentScored = predictions.filter((p) => p.status === 'scored').slice(0, 3);

  const handlePredict = async (bucket: PredictionBucket) => {
    if (!auth || !nextTarget || isLocked || existingForTarget) return;
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const created = await submitPrediction(matchId, auth.token, {
        innings: nextTarget.innings,
        over: nextTarget.over,
        bucket,
      });
      onPredictionSubmitted(created);
      setSuccessMsg(`Locked in "${bucket}" runs for Inn ${created.innings}, Over ${created.over + 1}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit prediction.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel" aria-label="Over predictions">
      <div className="panel-header">
        <h2>Over Prediction</h2>
        <span className={`pred-state-pill ${isLocked ? 'pred-locked' : 'pred-open'}`}>
          {isLocked ? 'Locked' : 'Open'}
        </span>
      </div>

      <p className="pred-meta">
        Current: <strong>{currentOverLabel}</strong>
        {nextTarget && (
          <>
            {' '}
            · Predict: <strong>Inn {nextTarget.innings}, Over {nextTarget.over + 1}</strong>
          </>
        )}
      </p>

      {!auth ? (
        <div className="guest-prompt">Log in or sign up to predict runs in the next over (10 pts exact, 3 pts adjacent).</div>
      ) : existingForTarget ? (
        <div className="pred-submitted" role="status">
          <span>Your pick for Inn {existingForTarget.innings}, Over {existingForTarget.over + 1}:</span>
          <strong>{existingForTarget.bucket} runs</strong>
          <span className="pred-subtext">
            {existingForTarget.status === 'scored'
              ? `Actual: ${existingForTarget.actualRuns} runs · +${existingForTarget.points ?? 0} pts`
              : 'Waiting for over to finish…'}
          </span>
        </div>
      ) : (
        <div className="bucket-grid" role="group" aria-label="Select run bucket for next over">
          {PREDICTION_BUCKETS.map((bucket) => (
            <button
              key={bucket}
              type="button"
              className="bucket-btn"
              disabled={submitting || isLocked}
              onClick={() => void handlePredict(bucket)}
            >
              <span className="bucket-value">{bucket}</span>
              <span className="bucket-label">runs</span>
            </button>
          ))}
        </div>
      )}

      {successMsg && (
        <p className="form-success" role="status">
          {successMsg}
        </p>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      {recentScored.length > 0 && (
        <div className="recent-preds">
          <h3 className="mini-heading">Recent Results</h3>
          <ul className="recent-preds-list">
            {recentScored.map((pred) => (
              <li key={pred.id} className="recent-pred-row">
                <span>
                  Inn {pred.innings} · Ov {pred.over + 1} ({pred.bucket})
                </span>
                <span className="pred-actual">Act {pred.actualRuns}</span>
                <strong className={`pts-pill pts-${pred.points ?? 0}`}>+{pred.points ?? 0}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
