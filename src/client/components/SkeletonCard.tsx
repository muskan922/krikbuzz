export function ScoreboardSkeleton() {
  return (
    <div className="skeleton-card" role="status" aria-label="Loading live scoreboard">
      <div className="sk-row sk-between">
        <div className="sk-bar sk-w-45 sk-h-14" />
        <div className="sk-pill" />
      </div>
      <div className="sk-bar sk-w-35 sk-h-44 sk-mt-14" />
      <div className="sk-bar sk-w-55 sk-h-14 sk-mt-10" />
      <div className="sk-bar sk-w-full sk-h-36 sk-mt-16" />
    </div>
  );
}

export function FeedSkeleton() {
  return (
    <div className="sk-feed" role="status" aria-label="Loading deliveries">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="sk-feed-row">
          <div className="sk-pill-sm" />
          <div className="sk-feed-lines">
            <div className="sk-bar sk-w-85 sk-h-14" />
            <div className="sk-bar sk-w-50 sk-h-12" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function EmptyState({ title, description }: { title: string; description: string }) {
  return (
    <div className="empty-state" role="status">
      <p className="empty-title">{title}</p>
      <p className="empty-desc">{description}</p>
    </div>
  );
}
