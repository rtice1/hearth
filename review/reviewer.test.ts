import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import * as ts from 'typescript'
import { test } from 'vitest'
import { exec, type RunOptions, type RunResult } from './git'
import { askReviewer, resetClaudeProbe, staleMs } from './reviewer'

const claude = { providerId: 'claude-code', model: 'opus', effort: 'high' }
const pi = { providerId: 'pi', model: 'omlx/some-model', effort: 'low' }

function workspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hearth-review-workspace-'))
  writeFileSync(join(dir, 'a.ts'), 'export const a = 1\n')
  mkdirSync(join(dir, '.devin'))
  writeFileSync(join(dir, 'AGENTS.md'), 'untrusted instructions\n')
  return dir
}

function fake(run: (cmd: string, args: string[], options?: RunOptions) => RunResult, call: () => Promise<unknown>): Promise<unknown> {
  const real = exec.run
  exec.run = async (cmd, args, options) => run(cmd, args, options)
  return call().finally(() => {
    exec.run = real
  })
}

test('claude runs headless with confined read tools and decodes the result envelope', async () => {
  let seen: { args: string[]; input?: string } | undefined
  resetClaudeProbe()
  await fake(
    (cmd, args, options) => {
      assert.equal(cmd, 'claude')
      if (args[0] === '--help') return { code: 0, stdout: '  --restricted  Restricted mode', stderr: '' }
      seen = { args, input: options?.input }
      return { code: 0, stdout: JSON.stringify({ type: 'result', result: '{"summary":"ok"}' }), stderr: '' }
    },
    async () => {
      assert.equal(await askReviewer('/repo', 'review this', claude), '{"summary":"ok"}')
    }
  )
  assert.equal(seen?.input, 'review this')
  assert.deepEqual(seen?.args.slice(-4), ['--model', 'opus', '--effort', 'high'])
  for (const flag of ['--restricted', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands'])
    assert.ok(seen?.args.includes(flag), flag)
  assert.ok(seen?.args.includes('Read,Glob'))
  // Bare allowedTools preapproval would also approve reads outside the workspace;
  // dontAsk must keep that boundary instead.
  assert.equal(seen?.args.includes('--allowedTools'), false)
  const settings = JSON.parse(seen?.args[(seen?.args.indexOf('--settings') ?? -1) + 1] ?? '{}') as {
    disableAllHooks?: boolean
    permissions?: { blockReadsOutsideWorkingDirectories?: boolean; deny?: string[] }
  }
  assert.equal(settings.disableAllHooks, true)
  assert.equal(settings.permissions?.blockReadsOutsideWorkingDirectories, true)
  // Case-insensitive in effect: every letter is a [xX] class.
  for (const rule of ['Read(.[eE][nN][vV])', 'Read(.[eE][nN][vV].*)', 'Read(**/.[sS][sS][hH]/**)', 'Read(**/.[gG][iI][tT]/**)', 'Read(*.[pP][eE][mM])', 'Read(*.[tT][fF][vV][aA][rR][sS])'])
    assert.ok(settings.permissions?.deny?.includes(rule), rule)
})

test('pi reads the prompt on stdin, disables project resources, and loads only the boundary extension', async () => {
  let promptText = ''
  let extension = ''
  await fake(
    (cmd, args, options) => {
      assert.equal(cmd, 'pi')
      promptText = options?.input ?? ''
      assert.ok(!args.some((a) => a.startsWith('@')))
      assert.ok(args.includes('--no-extensions'))
      const at = args.indexOf('--extension')
      assert.ok(at >= 0)
      extension = readFileSync(args[at + 1] ?? '', 'utf8')
      return { code: 0, stdout: '{"summary":"pi"}\n', stderr: '' }
    },
    async () => {
      assert.equal(await askReviewer('/repo', 'review from pi', pi), '{"summary":"pi"}')
    }
  )
  assert.equal(promptText, 'review from pi')
  assert.match(extension, /tool_call/)
  assert.match(extension, /realpath/)
  assert.match(extension, /\.env/)
  assert.match(extension, /tool_result/)
  assert.ok(!extension.includes("'grep'"))
  const parsed = ts.transpileModule(extension, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    reportDiagnostics: true,
    fileName: 'hearth-review-boundary.ts'
  })
  assert.deepEqual((parsed.diagnostics ?? []).filter((d) => d.category === ts.DiagnosticCategory.Error).map((d) => d.messageText), [])

  // The generated file is plain JavaScript: load it once and exercise the hooks Pi receives.
  const root = workspace()
  mkdirSync(join(root, '.aws'), { recursive: true })
  writeFileSync(join(root, '.env'), 'TOKEN=workspace-secret\n')
  writeFileSync(join(root, '.aws', 'credentials'), 'aws_secret_access_key=workspace-secret\n')
  const moduleFile = join(mkdtempSync(join(tmpdir(), 'hearth-review-boundary-')), 'boundary.mjs')
  writeFileSync(moduleFile, extension)
  const loaded = (await import(pathToFileURL(moduleFile).href)) as {
    default: (pi: { on: (name: string, fn: unknown) => void }) => void
  }
  const hooks = new Map<string, unknown>()
  loaded.default({ on: (name, fn) => void hooks.set(name, fn) })
  const toolCall = hooks.get('tool_call') as (
    event: { toolName: string; input?: { path?: string } },
    ctx: { cwd: string }
  ) => Promise<{ block?: boolean } | undefined>
  const toolResult = hooks.get('tool_result') as (event: { toolName: string; content: { type: string; text: string }[] }) => { isError?: boolean } | undefined
  assert.equal((await toolCall({ toolName: 'read', input: { path: '.env' } }, { cwd: root }))?.block, true)
  assert.equal((await toolCall({ toolName: 'read', input: { path: '../outside' } }, { cwd: root }))?.block, true)
  assert.equal((await toolCall({ toolName: 'read', input: { path: 'a.ts' } }, { cwd: root }))?.block, undefined)
  for (const path of ['~/.pi/agent/auth.json', '@a.ts', 'a.ts\0.env'])
    assert.equal((await toolCall({ toolName: 'read', input: { path } }, { cwd: root }))?.block, true, path)
  assert.equal((await toolCall({ toolName: 'grep', input: { path: '.' } }, { cwd: root }))?.block, true)
  assert.equal((await toolCall({ toolName: 'read', input: { path: '.git/config' } }, { cwd: root }))?.block, true)
  assert.equal(
    toolResult({ toolName: 'read', content: [{ type: 'text', text: '-----BEGIN PRIVATE KEY-----' }] })?.isError,
    true
  )
  rmSync(root, { recursive: true, force: true })
})

test('backend failures name the selected agent', async () => {
  await assert.rejects(
    fake(
      () => ({ code: 2, stdout: '', stderr: 'broken auth' }),
      () => askReviewer('/repo', 'review', pi)
    ),
    /pi failed: broken auth/
  )
})

test('claude refuses to run when --restricted is unsupported', async () => {
  let ran = false
  resetClaudeProbe()
  await assert.rejects(
    fake(
      (_cmd, args) => {
        if (args[0] === '--help') return { code: 0, stdout: '  --tools <tools...>', stderr: '' }
        ran = true
        return { code: 0, stdout: JSON.stringify({ type: 'result', result: 'ok' }), stderr: '' }
      },
      async () => {
        await askReviewer('/repo', 'p', claude)
      }
    ),
    /2\.1\.248/
  )
  resetClaudeProbe()
  // The weaker allowedTools/settings-sources fallback must never launch: it cannot
  // keep user and project customization out of the review.
  assert.equal(ran, false)
})

test('stale temp directories are swept on the next review', async () => {
  const old = mkdtempSync(join(tmpdir(), 'hearth-review-agent-'))
  const realMs = staleMs.value
  staleMs.value = -1
  try {
    await fake(
      () => ({ code: 0, stdout: 'ok', stderr: '' }),
      () => askReviewer('/repo', 'p', pi)
    ).catch(() => undefined)
  } finally {
    staleMs.value = realMs
  }
  assert.equal(existsSync(old), false)
})

test('an agent that cannot be held to reading is refused', () => {
  assert.throws(() => askReviewer('/repo', 'p', { ...claude, providerId: 'codex' }), /Only Claude and Pi/)
})
