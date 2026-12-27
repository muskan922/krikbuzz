import { memo, useEffect, useRef, useState, type FormEvent } from 'react';
import type { AuthResponse, ChatMessageDto } from '../../shared/types.js';
import { HttpError, sendChatMessage } from '../api.js';
import { ArrowDownIcon, MessageIcon, SendIcon } from './Icons.js';
import { EmptyState } from './SkeletonCard.js';

const CHAT_MAX_LENGTH = 280;

const ChatMessageRow = memo(function ChatMessageRow({
  msg,
  isMine,
}: {
  msg: ChatMessageDto;
  isMine: boolean;
}) {
  return (
    <div className={`chat-item ${isMine ? 'chat-item-mine' : 'chat-item-other'}`}>
      <div className="chat-item-head">
        <span className="chat-author">{isMine ? 'You' : msg.user.name}</span>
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
});

interface ChatPanelProps {
  matchId: string;
  auth: AuthResponse | null;
  messages: ChatMessageDto[];
  onMessageSent: (message: ChatMessageDto) => void;
  onUnauthorized?: () => void;
}

export function ChatPanel({ matchId, auth, messages, onMessageSent, onUnauthorized }: ChatPanelProps) {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [unseenCount, setUnseenCount] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const prevLenRef = useRef(messages.length);

  const scrollToBottom = () => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    nearBottomRef.current = true;
    setUnseenCount(0);
  };

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const isNear = distanceFromBottom < 64;
    nearBottomRef.current = isNear;
    if (isNear && unseenCount > 0) {
      setUnseenCount(0);
    }
  };

  useEffect(() => {
    const added = messages.length - prevLenRef.current;
    prevLenRef.current = messages.length;
    if (added <= 0) return;

    const el = listRef.current;
    if (!el) return;
    if (nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
    } else {
      setUnseenCount((count) => count + added);
    }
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
      setUnseenCount(0);
      onMessageSent(sent);
    } catch (err) {
      setErrorTick((t) => t + 1);
      if (err instanceof HttpError) {
        if (err.status === 401) {
          onUnauthorized?.();
          setError('Your session expired. Please log in again.');
        } else if (err.status === 429) {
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
        <h2 className="panel-title-icon">
          <MessageIcon width={16} height={16} className="icon-blue" />
          Fan Chat
        </h2>
        <span className="panel-meta">5 msgs / 10s</span>
      </div>

      <div className="chat-list-wrap">
        <div
          ref={listRef}
          className="chat-list"
          onScroll={handleScroll}
          role="log"
          aria-live="off"
          aria-label="Chat messages"
        >
          {messages.length === 0 ? (
            <EmptyState
              title="Quiet in the stands"
              description="Send the first message and join the live match conversation."
            />
          ) : (
            messages.map((msg) => (
              <ChatMessageRow key={msg.id} msg={msg} isMine={auth?.user.id === msg.user.id} />
            ))
          )}
        </div>

        {unseenCount > 0 && (
          <button type="button" className="new-msg-pill" onClick={scrollToBottom}>
            <ArrowDownIcon width={13} height={13} />
            {unseenCount} new message{unseenCount === 1 ? '' : 's'}
          </button>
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
              className="btn btn-primary btn-icon-send touch-target"
              disabled={sending || text.trim().length === 0}
              aria-label="Send chat message"
            >
              <SendIcon width={15} height={15} />
              <span>{sending ? '…' : 'Send'}</span>
            </button>
          </div>
          <div className="chat-meta-row">
            <span className={`char-count ${text.length > 250 ? 'char-warn' : ''}`}>
              {text.length}/{CHAT_MAX_LENGTH}
            </span>
          </div>
          {error && (
            <p key={errorTick} className="form-error shake-once" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
