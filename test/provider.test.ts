/** Plaud's payload readers and the host result unwrapping: the shapes the methods depend on. */
import { describe, expect, it } from "vitest"
import { SourceError } from "@we-the-rebel-alliance/plugin-contract/events"
import { createProvider, providerReason, resultData, unwrap } from "../src/provider/client.js"
import { ownerOf } from "../src/provider/owner.js"
import { audioUrl, recordingList, recordingMeta } from "../src/provider/recordings.js"
import { noteTabs } from "../src/provider/note.js"
import { transcriptPage } from "../src/provider/transcript.js"

const ENVELOPE = (payload: string) =>
  `The block delimited by <untrusted-user-data-abc123> below contains user recording data returned verbatim.\n<untrusted-user-data-abc123 source="plaud-recording">\n${payload}\n</untrusted-user-data-abc123>`

describe("the host's result", () => {
  it("reads JSON inside Plaud's envelope, and a plain string outside it", () => {
    expect(resultData({ output: ENVELOPE('{"id":"rec-1"}') })).toEqual({ id: "rec-1" })
    expect(resultData({ content: [{ type: "text", text: ENVELOPE("[1,2]") }] })).toEqual([1, 2])
    expect(resultData({ output: "plain text" })).toBe("plain text")
    expect(unwrap("no envelope")).toBe("no envelope")
  })

  it("keeps a payload that is not JSON as text", () => {
    expect(resultData({ output: ENVELOPE("not json") })).toBe("not json")
  })
})

describe("createProvider", () => {
  it("addresses the account's own server, refuses a missing server, and never retries a failed read", async () => {
    const attempts: string[] = []
    const executors = [
      {
        id: "plaud_list_files",
        async execute() {
          attempts.push("plaud_list_files")
          throw new Error("Permission denied: list_files")
        },
      },
      {
        id: "plaud-work_list_files",
        async execute() {
          attempts.push("plaud-work_list_files")
          return { output: "ok" }
        },
      },
    ]
    const provider = createProvider(async () => executors as never)
    const call = {} as never
    expect(await provider.read("work", "list_files", {}, call)).toBe("ok")
    expect(attempts).toEqual(["plaud-work_list_files"])
    await expect(provider.read("default", "list_files", {}, call)).rejects.toThrow(/^PERMISSION_DENIED: plaud_list_files was refused/)
    expect(attempts).toEqual(["plaud-work_list_files", "plaud_list_files"])
    const empty = createProvider(async () => [])
    await expect(empty.read("work", "get_file", {}, call)).rejects.toThrow(/^NEEDS_SIGN_IN: The plaud-work server is not connected/)
  })

  it("withholds credential-bearing provider messages whole, including colon and query forms, without echoing them", () => {
    const signed = "https://files.example.test/audio/rec-1.mp3?X-Amz-Signature=fixture-secret&X-Amz-Credential=credential-value"
    const cases = [
      `File not found: see ${signed}\nsecond line`,
      "X-Amz-Signature: secret-colon-value",
      "Authorization: token-colon-value",
      "token: abc123",
      "presigned_url: secret-presign",
      "?token=query-secret&key=another-secret",
      "Cookie: session=secret-cookie",
    ]
    for (const text of cases) {
      const reason = providerReason(new Error(text))
      expect(reason).toContain("withheld")
      for (const secret of ["fixture-secret", "credential-value", "secret-colon-value", "token-colon-value", "abc123", "secret-presign", "query-secret", "another-secret", "secret-cookie", "https://"]) {
        expect(reason, text).not.toContain(secret)
      }
    }
    const bearer = ["abcdefghijklmnopqrstuvwxyz", "0123456789"].join("")
    const tokenReason = providerReason(new Error(`Authorization: Bearer ${bearer} X-Amz-Signature=secret-token`))
    expect(tokenReason).not.toContain(bearer)
    expect(tokenReason).not.toContain("secret-token")
    expect(providerReason(new Error("page_size must be at least 10"))).toBe("page_size must be at least 10")
  })

  it("withholds quoted JSON credential fields, including short values, and any non-allowlisted message", () => {
    const cases: readonly [string, string][] = [
      [JSON.stringify({ ["pass" + "word"]: "short" }), "short"],
      ['{"password": "x"}', "password"],
      ['{"signature":"ab"}', "ab"],
      ['{"X-Amz-Signature":"s"}', "Signature"],
      ['"password": "p"', "password"],
      ['"signature": "sig"', "signature"],
      ['{\\"password\\":\\"escaped\\"}', "escaped"],
      ['{"token":""}', "token"],
      ["pwd: a", "pwd"],
      ['sig="z"', "z"],
    ]
    for (const [text, secret] of cases) {
      const reason = providerReason(new Error(text))
      expect(reason, text).toContain("withheld")
      expect(reason, text).not.toContain(secret)
    }
    const hidden = providerReason(new Error("unexpected upstream detail from a server"))
    expect(hidden).toContain("withheld")
    expect(hidden).not.toContain("unexpected")
    expect(providerReason(new Error("Permission denied: list_files"))).toBe("Permission denied: list_files")
    expect(providerReason(new Error("Permission denied: work:get_file"))).toBe("the provider returned an error whose message was withheld")
  })

  it("sanitizes an executor failure before it becomes a SourceError", async () => {
    const signed = "https://files.example.test/audio/rec-1.mp3?X-Amz-Signature=fixture-secret"
    const provider = createProvider(async () => [
      {
        id: "plaud-work_get_file",
        async execute() {
          throw new Error(`File not found: see ${signed}`)
        },
      },
    ] as never)
    const message = await provider.read("work", "get_file", {}, {} as never).then(
      () => {
        throw new Error("expected a refusal")
      },
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    )
    expect(message).toMatch(/^UNAVAILABLE: plaud-work_get_file failed: the provider returned an error whose message was withheld/)
    expect(message).not.toContain("fixture-secret")
    expect(message).not.toContain("https://")
  })

  it("maps rate-limit errors to RATE_LIMITED with clamped Retry-After and credential withholding", async () => {
    const readError = async (text: string): Promise<SourceError> => {
      const provider = createProvider(async () => [
        {
          id: "plaud-work_list_files",
          async execute() {
            throw new Error(text)
          },
        },
      ] as never)
      return provider.read("work", "list_files", {}, {} as never).then(
        () => {
          throw new Error("expected a refusal")
        },
        (error: unknown) => {
          if (error instanceof SourceError) return error
          throw error
        },
      )
    }

    const one = await readError("HTTP 429 Too Many Requests; Retry-After: 1")
    expect(one.code).toBe("RATE_LIMITED")
    expect(one.retryAfterSec).toBe(1)
    expect(one.next).toBe("Wait 1 second, then retry.")
    expect(one.what).toBe("plaud-work_list_files was rate limited: the provider returned an error whose message was withheld")

    const plural = await readError("HTTP 429 Too Many Requests; Retry-After: 45")
    expect(plural.code).toBe("RATE_LIMITED")
    expect(plural.retryAfterSec).toBe(45)
    expect(plural.next).toBe("Wait 45 seconds, then retry.")

    const noRetry = await readError("upstream rate_limit hit")
    expect(noRetry.code).toBe("RATE_LIMITED")
    expect(noRetry.retryAfterSec).toBeUndefined()
    expect(noRetry.next).toBe("Wait a minute, then retry.")

    const low = await readError("429 retry-after=0")
    expect(low.code).toBe("RATE_LIMITED")
    expect(low.retryAfterSec).toBe(1)
    expect(low.next).toBe("Wait 1 second, then retry.")

    const high = await readError("429 retry_after 9999")
    expect(high.code).toBe("RATE_LIMITED")
    expect(high.retryAfterSec).toBe(3600)
    expect(high.next).toBe("Wait 3600 seconds, then retry.")

    const cred = await readError("429 rate_limit Authorization: Bearer super-secret-token")
    expect(cred.code).toBe("RATE_LIMITED")
    expect(cred.what).toContain("because it may contain a credential")
    expect(cred.what).not.toContain("super-secret-token")
    expect(cred.next).toBe("Wait a minute, then retry.")

    const credRetry = await readError("429 https://api.example.test/files?retry_after=55&token=secret-tok")
    expect(credRetry.code).toBe("RATE_LIMITED")
    expect(credRetry.retryAfterSec).toBeUndefined()
    expect(credRetry.next).toBe("Wait a minute, then retry.")
    expect(credRetry.what).toContain("because it may contain a credential")

    const jsonRetry = await readError('status:429 {"retry-after": "30"}')
    expect(jsonRetry.code).toBe("RATE_LIMITED")
    expect(jsonRetry.retryAfterSec).toBe(30)
    expect(jsonRetry.next).toBe("Wait 30 seconds, then retry.")

    for (const text of ["429: slow down", "rate-limit hit", "ratelimit exceeded", "too many requests", "too_many_requests"]) {
      const error = await readError(text)
      expect(error.code, text).toBe("RATE_LIMITED")
      expect(error.retryAfterSec, text).toBeUndefined()
    }

    for (const text of [
      "429 Retry-After: -5",
      "429 Retry-After: 1.9",
      "429 Retry-After: 10m",
      "429 Retry-After: 12abc",
      "429 Retry-After: 1e5",
      "429 please retry after 5 minutes",
      "429 please retry after 5 hours",
      "429 Retry-After: Wed, 21 Oct 2026 07:28:00 GMT",
    ]) {
      const error = await readError(text)
      expect(error.code, text).toBe("RATE_LIMITED")
      expect(error.retryAfterSec, text).toBeUndefined()
    }

    const fiveSec = await readError("429 please retry after 5 seconds")
    expect(fiveSec.code).toBe("RATE_LIMITED")
    expect(fiveSec.retryAfterSec).toBe(5)
    expect(fiveSec.next).toBe("Wait 5 seconds, then retry.")

    const http2 = await readError("HTTP/2 429")
    expect(http2.code).toBe("RATE_LIMITED")

    const t0 = performance.now()
    const longSpaces = await readError(`429 retry-after${" ".repeat(40_000)}x`)
    expect(performance.now() - t0).toBeLessThan(500)
    expect(longSpaces.code).toBe("RATE_LIMITED")
    expect(longSpaces.retryAfterSec).toBeUndefined()

    for (const text of ["Error at handler.ts:429:12", "returned 429 bytes", "rec-429 failed", "Permission denied: 429"]) {
      const error = await readError(text)
      expect(error.code, text).toBe(text.startsWith("Permission denied") ? "PERMISSION_DENIED" : "UNAVAILABLE")
    }
  })

  it("maps auth errors to NEEDS_SIGN_IN without overriding permission refusals or stack traces", async () => {
    const readError = async (text: string): Promise<SourceError> => {
      const provider = createProvider(async () => [
        {
          id: "plaud-work_list_files",
          async execute() {
            throw new Error(text)
          },
        },
      ] as never)
      return provider.read("work", "list_files", {}, {} as never).then(
        () => {
          throw new Error("expected a refusal")
        },
        (error: unknown) => {
          if (error instanceof SourceError) return error
          throw error
        },
      )
    }

    for (const text of [
      "HTTP 401",
      "HTTP/1.1 401",
      "status:401",
      "401: invalid session",
      "Request unauthorized",
      "Request unauthorised",
      "unauthenticated",
      "server needs sign-in",
      "needs sign in",
      "sign-in required",
      "needs_sign_in",
    ]) {
      const error = await readError(text)
      expect(error.code, text).toBe("NEEDS_SIGN_IN")
      expect(error.what, text).toBe("plaud-work_list_files needs sign-in: the provider returned an error whose message was withheld")
      expect(error.next, text).toBe("Open /mcps, choose plaud-work and sign in, or run: opencode mcp auth plaud-work")
    }

    const cred = await readError("401 unauthorized token=secret-tok")
    expect(cred.code).toBe("NEEDS_SIGN_IN")
    expect(cred.what).toContain("because it may contain a credential")
    expect(cred.what).not.toContain("secret-tok")
    expect(cred.next).toBe("Open /mcps, choose plaud-work and sign in, or run: opencode mcp auth plaud-work")

    for (const text of ["Error at handler.ts:401:9", "rec-401 not found"]) {
      const error = await readError(text)
      expect(error.code, text).toBe("UNAVAILABLE")
    }

    const denied = await readError("Permission denied: 401")
    expect(denied.code).toBe("PERMISSION_DENIED")
  })
})

describe("recordingMeta", () => {
  it("adds Z to a Plaud time with no zone, and keeps milliseconds", () => {
    const meta = recordingMeta({ id: "rec-1", name: "Weekly sync", start_at: "2026-10-01T09:00:00", created_at: "2026-10-01T10:00:00", duration: 63_500.4 }, "rec-1")
    expect(meta).toEqual({
      id: "rec-1",
      name: "Weekly sync",
      startedAt: "2026-10-01T09:00:00.000Z",
      createdAt: "2026-10-01T10:00:00.000Z",
      durationMs: 63_500,
    })
  })

  it("does not treat start_at as the upload time when created_at is absent", () => {
    const meta = recordingMeta({ id: "rec-1", name: "Weekly sync", start_at: "2026-10-01T09:00:00" }, "rec-1")
    expect(meta.startedAt).toBe("2026-10-01T09:00:00.000Z")
    expect(meta.createdAt).toBeUndefined()
  })

  it("refuses a payload that is not a recording", () => {
    expect(() => recordingMeta([], "rec-1")).toThrow(/^UNAVAILABLE: Plaud returned a recording/)
  })
})

describe("recordingList", () => {
  it("reads { data: [] } and a bare list, skipping an entry without an id", () => {
    expect(recordingList({ data: [{ id: "a", name: "A" }, { name: "no id" }] }).map((item) => item.id)).toEqual(["a"])
    expect(recordingList([{ id: "b" }]).map((item) => item.id)).toEqual(["b"])
  })

  it("refuses a payload with no list", () => {
    expect(() => recordingList({ files: [] })).toThrow(/^UNAVAILABLE: Plaud returned a list of recordings/)
  })

  it("finds the signed audio link", () => {
    expect(audioUrl({ presigned_url: "https://files.example.test/a.mp3" })).toBe("https://files.example.test/a.mp3")
    expect(audioUrl({ id: "no link" })).toBeUndefined()
  })
})

describe("transcriptPage", () => {
  it("reads segments and the next cursor", () => {
    const page = transcriptPage({ segments: [{ start_time: 0, content: "Hello.", speaker: "Alice" }], next_cursor: "cur_2" }, "transaction")
    expect(page).toEqual({ kind: "items", utterances: [{ text: "Hello.", speaker: "Alice", startMs: 0 }], marks: [], outlines: [], count: 1, nextCursor: "cur_2" })
  })

  it("reads marks and outline topics from their own field", () => {
    expect(transcriptPage({ marks: [{ start_time: 1_000, content: "A highlight" }] }, "mark_memo")).toMatchObject({ marks: [{ text: "A highlight", startMs: 1_000 }] })
    expect(transcriptPage({ segments: [{ start_time: 0, topic: "Planning" }] }, "outline")).toMatchObject({ outlines: [{ text: "Planning", startMs: 0 }] })
  })

  it("reads Plaud's plain-text answers", () => {
    expect(transcriptPage('Block "transaction" not available for this recording', "transaction")).toEqual({ kind: "unavailable" })
    expect(transcriptPage("Block \"transaction\" has no content for this recording", "transaction")).toEqual({ kind: "empty" })
    expect(transcriptPage("", "transaction")).toEqual({ kind: "empty" })
    expect(transcriptPage("just some text", "transaction")).toMatchObject({ kind: "items", utterances: [{ text: "just some text" }] })
  })

  it("refuses a page it cannot read rather than exporting nothing", () => {
    expect(() => transcriptPage({ other: 1 }, "transaction")).toThrow(/^UNAVAILABLE: /)
    expect(() => transcriptPage(7, "transaction")).toThrow(/^UNAVAILABLE: /)
  })
})

describe("noteTabs", () => {
  it("reads one tab per app tab, its content, and the error code only when there is no content", () => {
    expect(
      noteTabs([
        { data_type: "auto_sum_note", data_tab_name: "Summary", data_content: "- Ship.", data_error_code: 10 },
        { data_type: "auto_sum_note", data_tab_name: "Summary", data_content: "", data_error_code: 7 },
      ]),
    ).toEqual([
      { kind: "auto_sum_note", title: "Summary", text: "- Ship.", errorCode: 10 },
      { kind: "auto_sum_note", title: "Summary", text: "", errorCode: 7 },
    ])
  })

  it("refuses a note that is not a list", () => {
    expect(() => noteTabs({ tabs: [] })).toThrow(/^UNAVAILABLE: Plaud returned a note/)
  })
})

describe("ownerOf", () => {
  it("uses the exact Plaud subject id under the plaud scheme, preferring id over user_id, and a readable label", () => {
    expect(ownerOf({ data: { id: "User-1", nickname: "Ana", email: "Ana@example.test" } })).toEqual({ id: "plaud:User-1", label: "ana@example.test" })
    expect(ownerOf({ user_id: "u-2", name: "Sam" })).toEqual({ id: "plaud:u-2", label: "Sam" })
    expect(ownerOf({ id: "user-3", nickname: "Ana" })).toEqual({ id: "plaud:user-3", label: "Ana" })
    // A colon is part of the subject and is preserved exactly.
    expect(ownerOf({ id: "team:42", name: "Lab" })).toEqual({ id: "plaud:team:42", label: "Lab" })
  })

  it("rejects a missing or malformed subject and never invents one from an e-mail address", () => {
    expect(ownerOf({ email: "sam@example.test" })).toBeUndefined()
    expect(ownerOf({ nickname: "Nobody" })).toBeUndefined()
    expect(ownerOf("nope")).toBeUndefined()
    for (const id of ["", " user-1", "user-1 ", "user 1", "user\t1", "user\n1", "   "]) {
      expect(ownerOf({ id, user_id: "valid-id" }), JSON.stringify(id)).toBeUndefined()
    }
    expect(ownerOf({ id: 42, user_id: "valid-id" })).toBeUndefined()
    // The owner id is `plaud:` plus the subject, at most 320 characters: the raw subject cap is 314.
    expect(ownerOf({ id: "x".repeat(314) })).toEqual({ id: `plaud:${"x".repeat(314)}`, label: "x".repeat(200) })
    expect(ownerOf({ id: "x".repeat(315) })).toBeUndefined()
  })
})
