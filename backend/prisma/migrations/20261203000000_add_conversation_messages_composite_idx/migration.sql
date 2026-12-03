-- CreateIndex: composite index for conversation message history & 10-day retention cleanup
CREATE INDEX IF NOT EXISTS "conversation_messages_conversationId_createdAt_idx"
ON "conversation_messages"("conversationId", "createdAt");
