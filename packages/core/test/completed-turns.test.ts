import { describe, expect, test } from "bun:test"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionCompletedTurns } from "@opencode/core/session/completed-turns"
import { Schema } from "effect"

const decode = (value: Record<string, unknown> & { id: string }) =>
  Schema.decodeUnknownSync(SessionMessage.Info)({
    ...value,
    id: value.id.startsWith("msg_") ? value.id : `msg_${value.id}`,
  })
const time = { created: 1 }
const model = { providerID: "test", id: "m" }
const user = (id: string, text: string) =>
  decode({ id, type: "user", time, text, files: [], agents: [], skills: [] })
const idle = (id: string) => decode({ id, type: "idle", time, outcome: "succeeded" })
const assistant = (id: string, content: unknown[]) =>
  decode({ id, type: "assistant", time: { created: 1, completed: 2 }, agent: "build", model, content })

const questionPart = (id: string) => ({
  type: "tool",
  id,
  name: "question",
  state: {
    status: "completed",
    input: { questions: [{ question: "Q?", options: [] }] },
    content: [{ type: "text", text: "answered" }],
    metadata: { answers: [["A"]] },
  },
  time: { created: 1, ran: 1, completed: 2 },
})

describe("SessionCompletedTurns", () => {
  test("opted-in root sessions only", () => {
    expect(SessionCompletedTurns.enabled(undefined, { pruneCompletedTurns: true })).toBe(true)
    expect(SessionCompletedTurns.enabled(null, { pruneCompletedTurns: true })).toBe(true)
    expect(SessionCompletedTurns.enabled("ses_parent", { pruneCompletedTurns: true })).toBe(false)
    expect(SessionCompletedTurns.enabled(undefined, { pruneCompletedTurns: false })).toBe(false)
    expect(SessionCompletedTurns.enabled(undefined, {})).toBe(false)
  })

  test("keeps final text, question calls, user and synthetic messages; drops work and intermediate narration", () => {
    const messages = [
      user("m_u1", "do it"),
      assistant("m_a1", [
        { type: "reasoning", text: "thinking" },
        { type: "text", text: "let me check" },
        {
          type: "tool",
          id: "call_1",
          name: "read",
          state: { status: "completed", input: { path: "a" }, content: [{ type: "text", text: "file body" }] },
          time: { created: 1, ran: 1, completed: 2 },
        },
      ]),
      assistant("m_a2", [questionPart("call_q")]),
      decode({
        id: "m_s1",
        type: "synthetic",
        time,
        text: '<background-result kind="subagent">report</background-result>',
        metadata: { source: "subagent" },
      }),
      assistant("m_a3", [
        { type: "text", text: "Done. Summary." },
        { type: "reasoning", text: "more thinking" },
      ]),
      idle("m_i1"),
      user("m_u2", "next"),
      assistant("m_a4", [
        { type: "text", text: "working" },
        {
          type: "tool",
          id: "call_2",
          name: "read",
          state: { status: "completed", input: { path: "b" }, content: [{ type: "text", text: "body" }] },
          time: { created: 1, ran: 1, completed: 2 },
        },
      ]),
    ]
    const pruned = SessionCompletedTurns.prune(messages, true)
    expect(pruned.map((message) => message.id.replace(/^msg_/, ""))).toEqual([
      "m_u1",
      "m_a2",
      "m_s1",
      "m_a3",
      "m_i1",
      "m_u2",
      "m_a4",
    ])
    const final = pruned.find((message) => message.id === "msg_m_a3")
    expect(final?.type).toBe("assistant")
    if (final?.type === "assistant") {
      expect(final.content.map((part) => part.type)).toEqual(["text"])
      expect(final.tokens).toBeUndefined()
    }
    const question = pruned.find((message) => message.id === "msg_m_a2")
    expect(question?.type).toBe("assistant")
    if (question?.type === "assistant") expect(question.content[0]?.type).toBe("tool")
    // In-progress turn is untouched.
    expect(pruned.find((message) => message.id === "msg_m_a4")).toBe(messages[7]!)
  })

  test("returns the original array when nothing is pruned", () => {
    const messages = [user("m_u1", "hi")]
    expect(SessionCompletedTurns.prune(messages, true)).toBe(messages)
    expect(SessionCompletedTurns.prune(messages, false)).toBe(messages)
  })
})
