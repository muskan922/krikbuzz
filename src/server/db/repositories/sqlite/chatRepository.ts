import type { SqliteDatabase } from '../../index.js';
import type { ChatMessageRecord, ChatRepository, CreateChatMessageInput } from '../types.js';

interface ChatRow {
  id: string;
  match_id: string;
  user_id: string;
  user_name: string;
  text: string;
  created_at: string;
}

function mapChat(row: ChatRow): ChatMessageRecord {
  return {
    id: row.id,
    matchId: row.match_id,
    userId: row.user_id,
    userName: row.user_name,
    text: row.text,
    createdAt: row.created_at,
  };
}

export class SqliteChatRepository implements ChatRepository {
  constructor(private readonly db: SqliteDatabase) {}

  create(input: CreateChatMessageInput): ChatMessageRecord {
    this.db
      .prepare(
        `INSERT INTO chat_messages (id, match_id, user_id, user_name, text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(input.id, input.matchId, input.userId, input.userName, input.text, input.createdAt);

    return { ...input };
  }

  findRecent(matchId: string, limit: number): ChatMessageRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, match_id, user_id, user_name, text, created_at
         FROM chat_messages
         WHERE match_id = ?
         ORDER BY created_at DESC, rowid DESC
         LIMIT ?`
      )
      .all(matchId, safeLimit) as ChatRow[];
    return rows.reverse().map(mapChat);
  }
}
