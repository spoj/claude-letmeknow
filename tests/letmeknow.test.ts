import { expect, mock, test } from 'claude-code/testing'

const TOOL = 'mcp__letmeknow__letmeknow'
const LISTEN = ['npx', '-y', '--loglevel=error', '@letmeknow/cli@0.30.0', 'listen']
const READY = '{"type":"ready","fp":"0123456789abcdef","bin":"/cache/letmeknow"}\n'
const settle = () => new Promise(resolve => setTimeout(resolve, 20))

type Child = { argv: string[]; env: [string, unknown][]; closed: boolean; write(text: string, stream?: string): void; exit(code: number): void }

// Stubs what the mod calls: npm lists `versions` (none: it cannot be reached), ~/.claude/letmeknow.json holds `settings`,
// each spawn is a child whose output the test writes, and `answer` answers each command run, by default with what it ran.
function host(on: any, { disabled = false, versions = ['0.30.0'] as string[] | null, settings = undefined as object | undefined, fail = undefined as string | undefined } = {}) {
  mock.env(on, { HOME: '/home/me', ...(disabled ? { CLAUDE_LETMEKNOW_DISABLE: '1' } : {}) })
  const h = {
    clock: mock.clock(on),
    versions,
    fetches: [] as unknown[],
    children: [] as Child[],
    get spawns() { return h.children.map(child => child.argv) },
    tools: [] as any[],
    commands: [] as any[],
    env: [] as [string, unknown][],
    status: [] as unknown[],
    logs: [] as string[],
    submits: [] as string[],
    runs: [] as { argv: string[]; stdin?: string; timeoutMs?: number }[],
    answer: (argv: string[]): any => argv.includes('broken') ? { exitCode: 2, stderr: 'error: no such group\n' } : { stdout: `ran ${argv.join(' ')}` },
  }
  on('http.fetch', ($: any, e: any) => {
    h.fetches.push(e)
    if (!h.versions) return { deny: 'getaddrinfo ENOTFOUND registry.npmjs.org' }
    return { value: { status: 200, ok: true, headers: {}, text: JSON.stringify({ versions: Object.fromEntries(h.versions.map(v => [v, {}])) }) } }
  })
  on('fs.exists', ($: any, e: any) => ({ value: settings !== undefined && e.path === '/home/me/.claude/letmeknow.json' }))
  on('fs.read', ($: any, e: any) => ({ value: JSON.stringify(settings) }))
  on('tool.register', ($: any, e: any) => { h.tools.push(e); return { value: { tool: TOOL } } })
  on('command.register', ($: any, e: any) => { h.commands.push(e); return { value: { command: e.name } } })
  on('env.set', ($: any, e: any) => { h.env.push([e.name, e.value]); return { value: {} } })
  on('ui.status', ($: any, e: any) => { h.status.push(e.text); return { value: undefined } })
  on('ui.log', ($: any, e: any) => { h.logs.push(e.text); return { value: undefined } })
  on('prompt.submit', ($: any, e: any) => { h.submits.push(e.text); return { text: e.text } })
  on('process.spawn', async function* ($: any, e: any, next: any) {
    const pending: { stream: string; text: string }[] = []
    let code: number | undefined
    let wake = () => {}
    const child: Child = {
      argv: e.argv,
      env: [...h.env],
      closed: false,
      write(text, stream = 'stdout') { pending.push({ stream, text }); wake() },
      exit(exitCode) { code = exitCode; wake() },
    }
    h.children.push(child)
    if (fail) return { deny: fail }
    next.signal.addEventListener('abort', () => { child.closed = true; wake() })
    for (;;) {
      while (pending.length) yield pending.shift()
      if (code !== undefined) return { value: { code, signal: null } }
      if (child.closed) return { value: { code: null, signal: 'SIGTERM' } }
      await new Promise<void>(resolve => (wake = resolve))
    }
  })
  on('process.run', async ($: any, e: any) => {
    h.runs.push({ argv: e.argv, stdin: e.init?.stdin, timeoutMs: e.init?.timeoutMs })
    if (e.argv.at(-1) === 'unreachable') return { deny: 'process.run(npx) failed to start: ENOENT' }
    const { exitCode = 0, stdout = '', stderr = '' } = await h.answer(e.argv)
    return { value: { exitCode, stdout, stderr, isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('session.start', ($: any, e: any) => ({ cwd: e.cwd }))
  on('session.attach', ($: any, e: any) => ({ clientId: e.clientId }))
  on('session.end', ($: any, e: any) => ({ sessionId: e.sessionId }))
  return h
}

const command = ($: any, args: string[], input?: string) => $.tool.call({ tool: TOOL, args, ...(input === undefined ? {} : { input }) })
const end = ($: any, reason: string) => $.session.end({ reason, sessionId: 's', resume: { sessionId: 's' } })
const update = ($: any) => $.command.run({ command: 'letmeknow-update' })

test('a terminal session joins letmeknow, hears what listen prints, and runs commands with its program', async ($, on) => {
  const h = host(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  expect(h.tools[0].name).toBe('letmeknow')
  expect(h.tools[0].description).toContain('a session of your own')
  expect(h.tools[0].isDeferred).toBe(false)

  const early = command($, ['skill'])
  await settle()
  expect(h.spawns).toEqual([LISTEN])
  // `listen` inherits the process's environment: a LETMEKNOW_SESSION it started with, as a Pi's, would name its session.
  expect(h.children[0].env).toEqual([['LETMEKNOW_SESSION', undefined]])
  expect(h.runs).toEqual([])
  const listen = h.children[0]
  listen.write(READY + '{"type":"message","content":"h')
  expect(await early).toMatchObject({ result: 'ran /cache/letmeknow --session 0123456789abcdef skill' })
  await settle()
  expect(h.submits).toEqual([])
  expect(h.status).toEqual(['0123456789abcdef'])
  expect(h.env).toEqual([['LETMEKNOW_SESSION', undefined], ['LETMEKNOW_SESSION', '0123456789abcdef']])
  listen.write('i"}\n')
  await settle()
  await h.clock.advance(2000)
  listen.write('{"type":"joined","member":"ann"}\n')
  await settle()
  await h.clock.advance(1500)
  listen.write('{"type":"message","content":"two"}\n')
  await settle()
  await h.clock.advance(1999)
  expect(h.submits).toEqual(['{"type":"message","content":"hi"}'])
  // Lines wake Claude together, 2 seconds after the last.
  await h.clock.advance(1)
  expect(h.submits).toEqual(['{"type":"message","content":"hi"}', '{"type":"joined","member":"ann"}\n{"type":"message","content":"two"}'])

  expect(await command($, ['send', '--to', 'ann', '-'], 'hello')).toMatchObject({ result: 'ran /cache/letmeknow --session 0123456789abcdef send --to ann -' })
  expect(h.runs.at(-1)).toMatchObject({ argv: ['/cache/letmeknow', '--session', '0123456789abcdef', 'send', '--to', 'ann', '-'], stdin: 'hello' })
  expect(await command($, ['send', '--group', 'broken', 'hi'])).toEqual({ deny: 'error: no such group' })
  expect(await command($, ['unreachable'])).toMatchObject({ deny: expect.stringContaining('ENOENT') })
})

test('a session runs the newest stable 0.30 release on npm, by its exact version: npx takes any it has cached for a range', async ($, on) => {
  const h = host(on, { versions: ['0.29.99', '0.30.2', '0.30.10', '0.30.11-beta.1', '0.31.0'] })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  expect(h.fetches).toEqual([{ url: 'https://registry.npmjs.org/@letmeknow/cli', init: { headers: { accept: 'application/vnd.npm.install-v1+json' } } }])
  expect(h.spawns).toEqual([['npx', '-y', '--loglevel=error', '@letmeknow/cli@0.30.10', 'listen']])
  expect(h.logs).toEqual([])
})

test('a session that cannot look up the newest release runs one npx has', async ($, on) => {
  const h = host(on, { versions: null })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  expect(h.logs).toEqual(['cannot look up the newest 0.30 release (letmeknow: $.http.fetch: getaddrinfo ENOTFOUND registry.npmjs.org); npx runs one it has'])
  expect(h.spawns).toEqual([['npx', '-y', '--loglevel=error', '@letmeknow/cli@0.30', 'listen']])
})

test('an older or prerelease npm version never replaces the pinned minor', async ($, on) => {
  const h = host(on, { versions: ['0.29.3', '0.30.0-rc.1', '0.31.0'] })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  expect(h.logs).toEqual(['cannot look up the newest 0.30 release (letmeknow has no 0.30 release); npx runs one it has'])
  expect(h.spawns).toEqual([['npx', '-y', '--loglevel=error', '@letmeknow/cli@0.30', 'listen']])
})

const sessions = (...list: object[]) => ({ stdout: JSON.stringify({ sessions: list }) })

test('the current route inherits device enrollment without inviting a sibling', async ($, on) => {
  const h = host(on, { settings: { join: ['G1', 'G2'] } })
  h.answer = () => sessions({ fp: '0123456789abcdef', groups: ['G1'] }, { fp: 'other', groups: ['G2'] })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  h.children[0].write(READY)
  await settle()
  expect(h.spawns.length).toBe(1)
  expect(h.runs.map(r => r.argv[1])).toEqual(['sessions'])
  expect(h.logs).toEqual(['device not enrolled in G2. Ask its admin for an invite.'])
  await end($, 'prompt_input_exit')
})

test('a Claude Code session attaches to the session letmeknow.json names, as its reader, and runs its commands with that session\'s program', async ($, on) => {
  const h = host(on, { settings: { attach: 'fedcba9876543210' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  expect(h.spawns).toEqual([['npx', '-y', '--loglevel=error', '@letmeknow/cli@0.30.0', '--session', 'fedcba9876543210', 'attach']])
  h.children[0].write('{"type":"ready","fp":"fedcba9876543210","bin":"/detached/letmeknow"}\n')
  await settle()
  expect(h.status).toEqual(['fedcba9876543210'])
  await command($, ['groups'])
  expect(h.runs.at(-1)?.argv).toEqual(['/detached/letmeknow', '--session', 'fedcba9876543210', 'groups'])
  // Run again, maybe by a newer program, the session says so in a new `ready`.
  h.children[0].write('{"type":"ready","fp":"fedcba9876543210","bin":"/detached/newer"}\n')
  await settle()
  await command($, ['groups'])
  expect(h.runs.at(-1)?.argv).toEqual(['/detached/newer', '--session', 'fedcba9876543210', 'groups'])
  // One that runs on its own is updated by running it again.
  expect(await update($)).toEqual({ text: 'fedcba9876543210 runs on its own; run it again with the newer program to update it' })
  expect(h.runs.length).toBe(2)
  await end($, 'prompt_input_exit')
  await settle()
  // Ending the Claude Code session only stops its reading.
  expect(h.children[0].closed).toBe(true)
  expect(h.spawns.length).toBe(1)
  expect(h.logs).toEqual([])
})

test('a Claude Code session whose session to attach to has a reader already is a new letmeknow session', async ($, on) => {
  const h = host(on, { settings: { attach: 'fedcba9876543210' } })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  h.children[0].write('letmeknow: session fedcba9876543210 has a reader attached already\n', 'stderr')
  h.children[0].exit(1)
  await settle()
  expect(h.logs).toEqual(['not attached to fedcba9876543210 (letmeknow: session fedcba9876543210 has a reader attached already); this Claude Code session is a new letmeknow session'])
  expect(h.spawns.at(-1)).toEqual(LISTEN)
  h.children[1].write(READY)
  await settle()
  expect(h.status).toEqual(['0123456789abcdef'])
  await end($, 'prompt_input_exit')
  await settle()
  expect(h.children[1].closed).toBe(true)
})

test('/letmeknow-update replaces an expired route and keeps the same device home', async ($, on) => {
  const h = host(on)
  h.answer = argv => ({ stdout: argv.at(-1) === '--version' ? 'letmeknow 0.30.0' : 'ok' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  h.children[0].write(READY)
  await settle()
  expect(await update($)).toEqual({ text: '0123456789abcdef runs 0.30.0, the newest 0.30 release' })
  h.versions = ['0.29.99', '0.30.0', '0.30.1', '0.31.0']
  const updating = update($)
  await settle()
  expect(h.children[0].closed).toBe(true)
  expect(h.spawns.at(-1)).toEqual(['npx', '-y', '--loglevel=error', '@letmeknow/cli@0.30.1', 'listen'])
  h.children[1].write(READY.replace('0123456789abcdef', '0123456789abcdef/abc0012345678901'))
  expect(await updating).toEqual({ text: '0123456789abcdef/abc0012345678901 runs 0.30.1, updated from 0.30.0' })
  expect(h.env.at(-1)).toEqual(['LETMEKNOW_SESSION', '0123456789abcdef/abc0012345678901'])
  await end($, 'prompt_input_exit')
})

test('/letmeknow-update leaves the session as it is where npm cannot be reached', async ($, on) => {
  const h = host(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  h.children[0].write(READY)
  await settle()
  h.versions = null
  expect(await update($)).toEqual({ text: 'letmeknow: $.http.fetch: getaddrinfo ENOTFOUND registry.npmjs.org' })
  expect([h.children[0].closed, h.spawns.length, h.runs.length]).toEqual([false, 1, 0])
})

test('a session that draws nowhere at its start joins when the Desktop app, VS Code or a phone attaches', async ($, on) => {
  const h = host(on)
  await $.session.start({ surface: null, isInteractive: false, cwd: '/work' })
  await settle()
  expect(h.spawns).toEqual([])
  expect(h.tools).toEqual([])
  await $.session.attach({ surface: 'desktop', clientId: 'desktop:default' })
  await $.session.attach({ surface: 'mobile', clientId: 'mobile:phone' })
  await settle()
  expect(h.spawns.length).toBe(1)
  expect(h.tools.length).toBe(1)
})

test('/clear and /resume keep the session; ending stops it', async ($, on) => {
  const h = host(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  h.children[0].write(READY)
  await settle()
  await end($, 'clear')
  await end($, 'resume')
  expect(h.children[0].closed).toBe(false)
  expect(h.runs).toEqual([])
  await end($, 'prompt_input_exit')
  await settle()
  expect(h.children[0].closed).toBe(true)
  expect(h.runs).toEqual([])
  expect(h.logs).toEqual([])
})

test('a listen that stops is told in the transcript', async ($, on) => {
  const h = host(on)
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  h.children[0].write('npm warn exec\n', 'stderr')
  h.children[0].write('error: cannot save state\n', 'stderr')
  h.children[0].exit(1)
  await settle()
  expect(h.logs).toEqual(['stopped (exit 1): npm warn exec\nerror: cannot save state'])
})

test('a listen that cannot start is told in the transcript', async ($, on) => {
  const h = host(on, { fail: 'process.spawn(npx) failed to start: ENOENT' })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await settle()
  expect(h.logs).toEqual([expect.stringContaining('ENOENT')])
})

test('a terminal managed by hc-lmk keeps its single listener on start and attach', async ($, on) => {
  const h = host(on, { disabled: true })
  await $.session.start({ surface: 'terminal', isInteractive: true, cwd: '/work' })
  await $.session.attach({ clientId: 'client' })
  await settle()
  expect([h.tools, h.commands, h.env, h.fetches, h.spawns]).toEqual([[], [], [], [], []])
})
