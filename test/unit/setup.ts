import { rmSync } from "node:fs"
import { afterAll } from "vitest"
import { tempDir } from "../temp-dirs.js"

// The contract's event log lives under XDG_DATA_HOME. Point the unit run at a throwaway root, so a status call never
// appends to the developer's own log.
const root = tempDir("plaud-unit-data-")
process.env["XDG_DATA_HOME"] = root
afterAll(() => rmSync(root, { recursive: true, force: true }))
