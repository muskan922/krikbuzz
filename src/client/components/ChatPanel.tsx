import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthResponse, ChatMessageDto } from '../../shared/types.js';
import { HttpError, sendChatMessage } from '../api.js';

const CHAT_MAX_LENGTH = 280;

interface ChatPanelProps {
  matchId: string;
  auth: AuthResponse | null;
  messages: ChatMessageDto[];
  onMessageSent: (message: ChatMessageDto) => void;
}

export function ChatPanel({ matchId, auth, messages, onMessageSent }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    nearBottomRef.current = distanceFromBottom < 64;
  };

  useEffect(() => {
    const el = listRef.current;
    if (!el || !nearBottomRef.current) return;
    el.scrollTop = el.scrollHeight;
  }, [messages.length]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!auth) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    setSending(true);
    setError(null);
    try {
      const sent = await sendChatMessage(matchId, auth.token, trimmed);
      setText('');
      nearBottomRef.current = true;
      onMessageSent(sent);
    } catch (err) {
      if (err instanceof HttpError) {
        if (err.status === 429) {
          setError(err.message);
        } else if (err.status === 422) {
          setError(err.reason ? `Moderated: ${err.reason}` : err.message);
        } else {
          setError(err.message);
        }
      } else {
        setError(err instanceof Error ? err.message : 'Failed to send message.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <section className="panel chat-panel" aria-label="Fan chat">
      <div className="panel-header">
        <h2>Fan Chat</h2>
        <span className="panel-meta">5 msgs / 10s</span>
      </div>

      <div
        ref={listRef}
        className="chat-list"
        onScroll={handleScroll}
        role="log"
        aria-live="polite"
        aria-relevant="additions"
      >
        {messages.length === 0 ? (
          <p className="chat-empty">No messages yet. Start the match conversation.</p>
        ) : (
          messages.map((msg) => {
            const isMine = auth?.user.id === msg.user.id;
            return (
              <div key={msg.id} className={`chat-item ${isMine ? 'chat-item-mine' : ''}`}>
                <div className="chat-item-head">
                  <span className="chat-author">{msg.user.name}</span>
                  <time className="chat-time" dateTime={msg.createdAt}>
                    {new Date(msg.createdAt).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </time>
                </div>
                <p className="chat-text">{msg.text}</p>
              </div>
            );
          })
        )}
      </div>

      {!auth ? (
        <div className="guest-prompt">Log in or sign up to join live fan chat.</div>
      ) : (
        <form className="chat-form" onSubmit={(e) => void handleSubmit(e)}>
          <label htmlFor="chat-input" className="sr-only">
            Chat message
          </label>
          <div className="chat-input-row">
            <input
              id="chat-input"
              type="text"
              maxLength={CHAT_MAX_LENGTH}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Talk about the match…"
              autoComplete="off"
            />
            <button
              type="submit"
              className="btn btn-primary btn-sm"
              disabled={sending || text.trim().length === 0}
            >
              {sending ? '…' : 'Send'}
            </button>
          </div>
          <div className="chat-meta-row">
            <span className="char-count">
              {text.length}/{CHAT_MAX_LENGTH}
            </span>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
