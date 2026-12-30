export * as SessionCompletedTurns from "./completed-turns.js"

import { SessionMessage } from "./message.js"

/**
 * Completed-turn context pruning: the transcript stays intact for clients and search, but model
 * requests and context usage keep only the final assistant reply, completed `question` tool calls
 * (they carry the user's answers) and every non-assistant message (user prompts, synthetic reports,
 * system notices) from completed turns. Intermediate work — reasoning, other tool calls/results,
 * transitional narration — is left out. Opt in per root session via `metadata.pruneCompletedTurns`.
 */
export const METADATA_KEY = "pruneCompletedTurns"

export const enabled = (
  parentID: string | undefined | null,
  metadata: Readonly<Record<string, unknown>> | null | undefined,
): boolean => !parentID && metadata?.[METADATA_KEY] === true

type PendingTurn = Array<SessionMessage.Info>

const isQuestionTool = (part: SessionMessage.AssistantContent) => part.type === "tool" && part.name === "question"

const pruneTurn = (turn: PendingTurn): PendingTurn => {
  let finalAssistant = -1
  for (let index = turn.length - 1; index >= 0; index -= 1) {
    if (turn[index]?.type === "assistant") {
      finalAssistant = index
      break
    }
  }
  return turn.flatMap((message, index): SessionMessage.Info[] => {
    if (message.type !== "assistant") return [message]
    const keepText = index === finalAssistant
    const content = message.content.filter(
      (part) => (keepText && part.type === "text" && part.text.trim().length > 0) || isQuestionTool(part),
    )
    if (content.length === 0) return []
    // The step's usage described the unpruned request; keeping it would make compaction size the
    // pruned context by the old full transcript. Context usage re-estimates from the kept parts.
    const { tokens: _tokens, cost: _cost, ...rest } = message
    return [{ ...rest, content }]
  })
}

/** Prunes completed turns (delimited by `idle` markers); the in-progress tail is returned unchanged. */
export const prune = <M extends SessionMessage.Info | SessionMessage.MediaInfo>(
  messages: readonly M[],
  enabled: boolean,
): M[] => {
  if (!enabled) return messages as M[]
  const result: M[] = []
  let turn: PendingTurn = []
  let changed = false
  for (const message of messages) {
    if (message.type === "idle") {
      if (turn.length > 0) {
        const pruned = pruneTurn(turn)
        if (pruned.length !== turn.length || pruned.some((item, index) => item !== turn[index])) changed = true
        result.push(...(pruned as unknown as M[]))
        turn = []
      }
      result.push(message)
      continue
    }
    turn.push(message as SessionMessage.Info)
  }
  if (turn.length > 0) result.push(...(turn as unknown as M[]))
  return changed ? result : (messages as M[])
}

/** Same as {@link prune}, keeping per-entry sequence numbers for context usage. */
export const pruneEntries = <E extends { readonly message: SessionMessage.Info | SessionMessage.MediaInfo }>(
  entries: readonly E[],
  enabled: boolean,
): E[] => {
  if (!enabled) return entries as E[]
  const messages = prune(
    entries.map((entry) => entry.message),
    true,
  )
  if (messages.length === entries.length && messages.every((message, index) => message === entries[index]!.message))
    return entries as E[]
  const byID = new Map<string, E>()
  for (const entry of entries) byID.set(entry.message.id, entry)
  const result: E[] = []
  for (const message of messages) {
    const original = byID.get(message.id)
    if (!original) continue
    result.push(message === original.message ? original : ({ ...original, message } as E))
  }
  return result
}
