/**
 * The production presentation sidecar stays neutral, matches the manifest, and drives neutral and alternate-brand
 * connection screens without inventing a scope dictionary or confirming an unverified or different account.
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { parsePresentation, connectionPage, connectionView, type ConnectionTarget } from "@we-the-rebel-alliance/plugin-contract/presentation"
import { indexPresentation } from "@we-the-rebel-alliance/plugin-contract/kit"
import { describe, expect, it } from "vitest"
import { manifest } from "../src/manifest.js"

const root = fileURLToPath(new URL("..", import.meta.url))
const raw = JSON.parse(readFileSync(new URL("../presentation.v1.json", import.meta.url), "utf8")) as unknown
const presentation = parsePresentation(raw, manifest)
const providerIcon = `data:image/png;base64,${readFileSync(new URL("../assets/icon-128.png", import.meta.url)).toString("base64")}`

const target: ConnectionTarget = {
  host: "host-neutral",
  subject: "subject:one",
  workspace: "workspace:one",
  provider: "plaud",
  alias: "work",
  attempt: "attempt:one",
}

describe("the presentation sidecar", () => {
  it("matches the v2 manifest, ships the indexed artwork and keeps the production copy neutral", () => {
    const index = indexPresentation(root)
    expect(index.name).toBe("@we-the-rebel-alliance/plaud-plugin")
    expect(index.manifestHash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(index.presentationHash).toMatch(/^sha256:[0-9a-f]{64}$/)
    expect(index.presentation.provider).toEqual({ id: "plaud", label: "Plaud" })
    expect(index.artwork.map((art) => [art.iconIndex, art.type, art.size])).toEqual([
      [0, "image/svg+xml", undefined],
      [1, "image/png", 128],
      [2, "image/png", 256],
    ])
    expect(index.presentation.connection?.scopeDescriptions).toBeUndefined()
    expect(index.presentation.connection?.setup).toBeUndefined()
    expect(JSON.stringify(index.presentation)).not.toMatch(/Sample host|Northwind|accent/i)
  })

  it("explains the absent scope dictionary as provider-owned: unknown scopes stay visible verbatim", () => {
    const page = connectionPage({ presentation, providerIcon, stage: "review", scopes: ["recordings.read", "custom:unknown"] })
    expect(page).toContain("recordings.read")
    expect(page).toContain("custom:unknown")
  })

  it("renders neutral and alternate synthetic brands without leaking one into the other", () => {
    const input = { presentation, providerIcon, stage: "review" as const, scopes: ["recordings.read"], account: "Work" }
    const neutral = connectionPage(input)
    const alternate = connectionPage({ ...input, brand: { name: "Northwind", accent: "#3454bc" } })
    expect(neutral).toContain(providerIcon)
    expect(alternate).toContain(providerIcon)
    expect(neutral).not.toContain("Northwind")
    expect(alternate).toContain("Northwind")
    expect(connectionView(input).accountLabel).toBe("Plaud account")
    expect(connectionView({ ...input, brand: { name: "Sample host", accent: "#3454bc" } }).provider).toBe("Plaud")
  })

  it("keeps the host-owned stages distinct, and never confirms a wrong account or provider", () => {
    expect(connectionView({ presentation, providerIcon, stage: "waiting" }).stage).toBe("waiting")
    expect(connectionView({ presentation, providerIcon, stage: "received" }).stage).toBe("received")
    const review = connectionView({ presentation, providerIcon, stage: "review", scopes: ["recordings.read"], account: "Work" })
    expect(review).toMatchObject({ stage: "review", provider: "Plaud", account: "Work", access: [{ scope: "recordings.read", description: "recordings.read" }] })
    // A callback alone is unconfirmed; a fresh matching observation with the target confirms.
    expect(connectionView({ presentation, providerIcon, stage: "connected" }).stage).toBe("verifying")
    expect(connectionView({ presentation, providerIcon, stage: "connected", target, observation: { target, state: "ready", grantedScopes: ["recordings.read"] } })).toMatchObject({
      stage: "connected",
      access: [{ scope: "recordings.read", description: "recordings.read" }],
    })
    // Verified access shows the grant, not the larger request it was reviewed with.
    const verified = connectionView({
      presentation,
      providerIcon,
      stage: "connected",
      scopes: ["requested.extra"],
      target,
      observation: { target, state: "ready", grantedScopes: ["recordings.read"] },
    })
    expect(verified.access).toEqual([{ scope: "recordings.read", description: "recordings.read" }])
    const wrongAccount = { ...target, alias: "personal" }
    const mismatch = connectionView({ presentation, providerIcon, stage: "connected", target, observation: { target: wrongAccount, state: "ready", grantedScopes: ["recordings.read"] } })
    expect(mismatch.stage).toBe("failed")
    expect(mismatch.account).toBeUndefined()
    expect(mismatch.access).toEqual([])
    const wrongProvider = { ...target, provider: "other" }
    expect(connectionView({ presentation, providerIcon, stage: "connected", target, observation: { target: wrongProvider, state: "ready", grantedScopes: [] } }).stage).toBe("failed")
  })
})
