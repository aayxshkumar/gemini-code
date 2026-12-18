<p align="center"><img src="ui/gemini_code_ui/assets/logo.png" width="112" alt="gemini-code logo"></p>

# gemini-code

A Claude-Code-style coding agent that runs on the **Gemini web UI** (**3.8 Thinking**
by default) — or on **Gemini Enterprise** — for people who have a Gemini web
subscription but no Gemini API or CLI access. Use it in the terminal, or as a
[desktop app](#desktop-app).

It drives a real, logged-in Chrome tab with Playwright: your prompt goes into the
composer, Gemini's reply is parsed back out, and any tools it asks for run
**locally on your machine**.

```
✻ gemini-code — Claude-Code-style agent on the Gemini web UI

  cwd     my-project
  model   Thinking (picker: 3.8 Thinking)
  context project tree (41 lines), GEMINI.md, 1 doc (README.md)
  tools   read_file, write_file, edit_file, search_code, git_status, git_diff, run_bash, check_output, kill_process, list_files, remember, fetch_url, web_search, delegate_tasks, update_plan, screenshot_page, read_page, browser_open, browser_do
  workers up to 3 parallel Gemini tabs
  mode    orchestrator — main tab plans & validates, workers implement

› read package.json and tell me the version
⏺ read_file(package.json)
  ⎿ 26 lines (738 B)

The version is 0.1.0.
```

## Quick start (macOS / Linux)

One command installs everything (Node and Python via Homebrew if missing, the agent,
the desktop app) and puts it on your PATH:

```bash
curl -fsSL https://raw.githubusercontent.com/aayxshkumar/gemini-code/main/install.sh | bash
```

Then open a new terminal, `cd` into a project and run `gemini-code`. The desktop app
is `gemini-code-ui` (on macOS also **Gemini Code** in Spotlight). Run the same command
again to update. Windows: see [Install](#install).

---

## Read this first

- **This automates a consumer web UI, not a sanctioned API.** Google's terms don't
  cover scripted use of the Gemini web app the way they cover the API/CLI. Keep it
  to low-volume personal use on your own logged-in session.
- **It does not bypass anything.** Google blocks sign-in from automated browsers on
  purpose. Rather than defeat that, this tool never automates the login: *you* open
  a normal Chrome window and sign in by hand, and it attaches afterwards (see
  [Why login is manual](#why-login-is-manual)). There is deliberately no stealth,
  fingerprint-spoofing or detection-evasion code here, and please don't add any.
- **It runs shell commands and writes files on your machine.** Every write, shell
  command and network request asks for a y/N first. Read them.
- **Expect selector drift.** It depends on Gemini's DOM. When Google redesigns,
  [`src/driver/selectors.ts`](src/driver/selectors.ts) is the one file to fix.

## Install

### Windows (recommended path)

Open **PowerShell** (Windows Terminal is best; the old console works but renders
plainer) and run:

```powershell
irm https://raw.githubusercontent.com/aayxshkumar/gemini-code/main/install.ps1 | iex
```

That checks Node and your browser (Chrome **or Microsoft Edge** — both work),
downloads the latest release to `%USERPROFILE%\.gemini-code\app`, adds
`gemini-code` to your user PATH, and runs `gemini-code doctor`. No admin rights.

Then, **in a new terminal**:

```powershell
cd C:\src\my-project
gemini-code
```

The first run opens the browser for you to sign in to Gemini once, then lists
the models your account's picker offers (e.g. `3.8 Thinking`) and asks which to
use. The choice is saved.

**From a clone instead** (when you want `git pull` to update it):

```powershell
git clone https://github.com/aayxshkumar/gemini-code.git
cd gemini-code
powershell -ExecutionPolicy Bypass -File .\setup.ps1     # or: npm run setup
```

(`-ExecutionPolicy Bypass` is needed because Windows blocks local scripts by
default; it applies to this one command only.)

**Windows notes**

- **Shell for commands.** The agent runs commands in **Git Bash** when
  [Git for Windows](https://git-scm.com/download/win) is installed — install it,
  it's what the model writes best. Without it, PowerShell is used (and the model
  is told to write PowerShell), then cmd.exe as a last resort. The WSL `bash.exe`
  in System32 is never picked. Override with `gemini-code config set shell pwsh.exe`.
- **Browser.** Chrome if present, otherwise Edge (`msedge.exe`). Point at another
  Chromium with `gemini-code config set chrome "C:\\path\\to\\browser.exe"`.
- **Paste an image.** Windows Terminal keeps Ctrl+V for itself, so type `/paste`
  after copying a screenshot (Win+Shift+S).
- **CRLF files** are edited and written back as CRLF; searches work on CRLF
  checkouts.
- `gemini-code doctor` tells you which shell and browser it found and whether
  you're on the legacy console.

Both Windows scripts (`install.ps1`, `setup.ps1`) run on a real Windows runner
in CI on every push, so they are tested, not assumed.

### macOS / Linux

```bash
curl -fsSL https://raw.githubusercontent.com/aayxshkumar/gemini-code/main/install.sh | bash
```

That one line does everything, with no sudo:

- installs **Node.js 20+** (and **Python 3.10+** for the desktop app) with Homebrew if
  they're missing
- clones `main` into `~/.gemini-code/app` and builds it
- sets up the [desktop app](#desktop-app) in its own Python venv
- puts `gemini-code` and `gemini-code-ui` in `~/.local/bin` and adds that to your PATH
  (`~/.zshrc`, or `~/.bash_profile` / `~/.bashrc` for bash)
- on macOS, adds **Gemini Code.app** to `~/Applications`, so Spotlight and Launchpad find it
- runs `gemini-code doctor`

Open a new terminal afterwards (or `exec $SHELL -l`), then just run `gemini-code`.
Running the same line again updates in place; your sign-in and settings are kept.

Options, set before `bash`: `GEMINI_CODE_NO_UI=1` skips the desktop app,
`GEMINI_CODE_NO_PATH=1` leaves your shell profile alone, `GEMINI_CODE_REF=<branch>`
installs another branch, `PREFIX=<dir>` changes where the launchers go. For example:
`curl -fsSL .../install.sh | GEMINI_CODE_NO_UI=1 bash`.

To work on the code instead, clone it and run `./setup.sh`, which points `gemini-code`
at your checkout.

### New machine checklist

1. Install [Node.js 20+](https://nodejs.org) (`winget install OpenJS.NodeJS.LTS`), and
   [Git for Windows](https://git-scm.com/download/win). Chrome or Edge must be present.
2. Run the install command above.
3. `gemini-code doctor` — it tells you exactly what's still missing, if anything.
4. `cd` into a project and run `gemini-code`; sign in when the browser opens; pick
   your model when asked (`--model "3.8 Thinking"` also works).
5. Optional defaults with `gemini-code config set <key> <value>` (see [Settings](#settings)):
   `autoApprove edits` is the practical one on a real project.

### Requirements

| Requirement | Why | Check |
| --- | --- | --- |
| **macOS, Linux or Windows** | Chrome launching and clipboard paste are implemented per platform | — |
| **Node.js 20+** | ES modules, built-in `fetch` | `node -v` |
| **Google Chrome** | the agent drives a real Chrome | — |
| **A Gemini account** | you sign in once, by hand | — |

On an older Node, [nvm](https://github.com/nvm-sh/nvm) is the quickest fix:
`nvm install 20 && nvm use 20`.

> **No browser download.** Unlike most Playwright projects, this needs no
> `npx playwright install` — it drives the Chrome you already have, and the test
> suites do too. A clean install is ~55 MB.

### Updating

Re-run the install command (it updates `~/.gemini-code/app` in place), or in a clone:
`git pull && npm run build`.

### Uninstalling

```bash
rm -f ~/.local/bin/gemini-code ~/.local/bin/gemini-code-ui   # the launchers (installer route)
rm -rf ~/Applications/"Gemini Code.app"                      # macOS app shortcut
# and delete the "# added by gemini-code installer" lines from ~/.zshrc
npm unlink -g gemini-code        # if you installed from source
rm -rf ~/.gemini-code            # app + Chrome profile (this signs you out)
```

On Windows: delete `%USERPROFILE%\.gemini-code` and remove its `bin` folder from
your PATH.

### Where things live

| Path | What | Commit it? |
| --- | --- | --- |
| `~/.gemini-code/app` | the installed program | n/a |
| `~/.gemini-code/profile` | Chrome profile — **holds a live Google session** | **never** |
| `~/.gemini-code/config.json` | your saved defaults (`gemini-code config`) | n/a |
| `<project>/.gemini-code.json` | per-project overrides of the same keys | yes, if useful |
| `<project>/GEMINI.md` | durable project memory | yes, if useful |
| `<project>/GEMINI-PLAN.md` | in-flight task journal | usually not |
| `<project>/.gemini-code-tmp/` | attachments, screenshots, undo snapshots | no |

Add to the `.gitignore` of any project you run it in:

```gitignore
.gemini-code-tmp/
GEMINI-PLAN.md
```

### Using your Gems

If you keep a Gem for a project — its conventions, its architecture, the decisions
you'd otherwise re-explain every session — point gemini-code at it:

```bash
gemini-code --gem "Kite 2"          # by name (a unique part of the name is enough)
gemini-code --gem coding-partner    # or by the id in the Gem's URL
GEMINI_CODE_GEM="Kite 2" gemini-code
```

The Gem is a **reference, not the driver**. The coding conversation stays an ordinary
Gemini thread, and the agent gets one extra tool:

```
ask_gem(question) -> what the Gem says
```

It uses that when it needs background the files can't tell it — how something is
normally done here, why a thing is the way it is, which approach fits. The Gem answers
in its own tab, keeps its history across questions, and never sees your working tree or
runs anything. The tool's description says so plainly, so the agent reads the code for
facts about the code and asks the Gem for the reasoning around it.

That separation is deliberate. A Gem's instructions shape every reply, so running the
whole loop inside one means the Gem is also responsible for following the tool protocol
— and a conversational Gem answers with prose where a tool call was asked for, costing
nudge turns. Consulting it keeps each side doing what it's good at.

If you do want the old behaviour, ask for it:

```bash
gemini-code --gem "Kite 2" --gem-mode inside
```

Mid-session, `/gems` lists the account's Gems, `/gem <name>` points `ask_gem` at one and
`/gem off` stops using it. Both start a fresh thread, since the tool list changes.

Worth knowing:

- **Workers share the one Gem tab.** Questions are queued, so parallel workers can't
  interleave two prompts in the same thread.
- **The tab opens on first use** and closes with the session, so a Gem you never ask
  anything costs nothing.
- **A failed consult isn't fatal** — the agent is told to carry on from the files.
- **An ambiguous name is refused, not guessed.** "Kite" with both "Kite 2 Backend" and
  "Kite 2 Frontend" on the account lists both instead of picking one.
- **In `inside` mode a new thread stays in the Gem.** Gems live in the URL, so the UI's
  own "New chat" would quietly drop out of one; `/clear` re-enters it.

### Troubleshooting

Start with `gemini-code doctor`: it checks Node, Chrome, the profile, your PATH,
the debug port and whether the Gemini session is signed in, and prints the fix
next to anything wrong.

| Symptom | Cause / fix |
| --- | --- |
| `Thinking isn't in this account's model picker — using Auto instead` | Google shows different pickers to different accounts: some have a `3.8 Thinking` model, others `Auto` / `3.1 Pro` / `4 Argon` plus a Thinking level submenu. `thinking` means the Thinking model where there is one, else Auto with Thinking level High. `/models` shows your picker; `/model <label>` selects anything in it, no code change needed |
| `"3.1 Pro" is locked on this account` | That entry needs a paid Gemini plan. Locked entries are never clicked (clicking only opens an upgrade prompt) |
| `command not found: gemini-code` | `~/.local/bin` isn't on your PATH — the installer prints the line to add |
| `Couldn't attach to Chrome on port 9222` | Chrome isn't up: `gemini-code open-chrome`, sign in, retry |
| `Your Gemini session is signed out` | Session expired: `gemini-code login` and sign in |
| "this browser or app may not be secure" | You tried signing in inside an automated browser — use `gemini-code open-chrome`, which opens a normal one |
| Nothing sends / `no new response ever appeared` | Gemini's markup changed; recalibrate [`src/driver/selectors.ts`](src/driver/selectors.ts) |
| Replies but takes no action | Protocol drift in a long thread — `/clear` starts a fresh one |
| Windows: commands fail on `ls`, `rm -rf`, `grep` | No Git Bash found, so they ran in cmd.exe. Install [Git for Windows](https://git-scm.com/download/win) or set `GEMINI_CODE_SHELL` |
| `Couldn't use Gem "..."` | Check the exact name with `/gems` — the id from the Gem's URL works too |
| `edit_file`: "that text isn't in ..." repeatedly | Fixed in 0.6.2 — CRLF files could never match. The error now shows the nearest real lines |
| Replies look like normal chat, no tools used | Usually the primer never sent. Update to 0.6.1+; if it persists, `/clear` and retry — the agent now also nudges itself when a task ends with no tool call |
| `serve`: "Refusing to listen on ... without an API key" | You set `--host` to a network address. Add `--api-key`, or keep the default `127.0.0.1` |
| API returns 403 "Origin ... is not allowed" | A browser app is calling it. Start with `--cors-origin <that app's URL>` |
| `Ctrl+V` does nothing | Your terminal keeps Ctrl+V for its own paste (usual on Windows Terminal and some Linux setups). Type `/paste` instead — same thing |

### Why there's no single-file binary

Tried it; it doesn't hold up. Playwright reads its own files at runtime — its
`package.json`, the browser registry, `launchApp` — so bundling it into one
executable fails with a different `MODULE_NOT_FOUND` each time you patch the last
one. A binary built that way would break in ways users couldn't diagnose, and again
on every Playwright upgrade.

The installer and the release tarball (`npm run package`, ~4 MB) are the honest
version of the same idea: one command, no build. They need Node on the machine,
which is a small ask next to Chrome, which is needed anyway.

The [desktop app's exe](#desktop-app) gets around this without bundling Playwright: it's
an archive that carries Node and real `node_modules`, and unpacks them when it starts.

## Versioning

Semantic versioning, reported by `gemini-code --version`.

| Version | Highlights |
| --- | --- |
| **0.15.1** | Fix: the desktop app and `gemini-code` failed with **403 Forbidden** on laptops with a company proxy (`HTTP_PROXY`/`HTTPS_PROXY`), because the connection to the browser's local debug port went through the proxy. Loopback now always bypasses it, and a 403 from the debug port explains itself |
| **0.15.0** | **Permission rules**: per-project `allow`/`deny` for commands, writes and hosts, with commands split by bash, PowerShell or cmd rules, deny seeing through wrappers and nested shells, trust-on-first-use for a project's own settings, and `/permissions`. **Safe `/undo`**: refuses to overwrite your edits (`--force` keeps `.conflict` copies), multi-step, byte for byte, crash-safe history (`/undo list`). **`multi_edit` across files, all or nothing**. **`.gitignore` honoured in every walk**, the same way git does, so `.env` files are never listed. **`serve`**: cancel on disconnect, a bounded queue (429/503 with Retry-After), and safe image URL fetches. **Gems** (from upstream's unmerged `claude/take-a-look-3ed65l`): sessions inside a Gem keep making tool calls, and failed Gem tabs are closed and retried instead of failing for good |
| **0.14.0** | **Gemini Enterprise**: sign in at your organisation's Gemini Enterprise link (`--enterprise <url>`, `/enterprise`, `gemini-code config set enterprise <url>`). **Upstream merged** (Muruganandham18/gemini-code through its 0.12.0): desktop app and standalone Windows exe, Mac app, MCP servers, Claude-compatible skills (`gemini-code skills add`), on-demand tool loading with `tool_search`, plan mode, `multi_edit`, `read_files`, notebooks, code outline/symbols, git log/show/blame, `search_code` context lines, a folder per chat, and the model picker fixed after Gemini's November 2026 menu change |
| **0.13.0** | **Crash resume**: the journal records the Gemini thread; after a crash, `continue` (or `/resume`) reopens that exact thread and picks up from the first unfinished step, with the plan's steps carried over; falls back to a journal-primed fresh thread when the thread is gone |
| **0.12.0** | **Windows first**: Microsoft Edge works as the browser; command shell is Git Bash → PowerShell → cmd (never the WSL launcher) with the model told which syntax to write; ASCII output on the legacy console; `npm run setup` works on Windows; `install.ps1` and `setup.ps1` run in CI on a Windows runner; README leads with the Windows path |
| **0.11.1** | Windows: `search_code` parsed nothing from `git grep` on CRLF checkouts (every hit ended in `\r`); walk results now use forward slashes; CI green on Ubuntu, macOS and Windows |
| **0.11.0** | **Stalls and failures handled**: Ctrl+C cancels the task (twice quits); a stuck generation is stopped before a resend; a closed tab, dropped connection or dead Chrome is recovered and the thread re-primed from the journal; offline and signed-out pauses wait instead of burning retries; a tool that never returns is abandoned; identical or ping-pong calls and endless exploring are pointed out; "can't see the attachment" resends inline; optional wall-clock task cap; binary reads refused; advisory lock when two sessions share a project |
| **0.10.0** | Agent threads run as Gemini **Temporary chats** (your history stays yours); messages over the composer's 32k limit are attached in full instead of silently cut; `ask_user` for genuine ambiguity; unattended runs decline instead of hanging on a y/N; structured handoff notes on compaction; coding-standards block in the primer; quota messages recognised |
| **0.9.0** | **Built for big, multi-repo codebases.** `--add-dir` workspace roots (read, search, edit and run commands in dependency repos); read-before-edit and changed-on-disk gates; edits echo the changed region; `find_files`; ripgrep/git-grep search with a `path` scope; "did you mean" on wrong paths; answers are checked for paths that don't exist; Gemini's own error replies are retried; AGENTS.md / CLAUDE.md honoured as instructions; auto-compaction with a handoff note (`/compact`); `autoApprove=edits` |
| **0.8.0** | **Model choice is yours at startup**: a live chooser on first run, `--model`, `/models`, picker labels like `3.8 Thinking` work directly; `thinking` is the default (the Thinking model where offered, else Auto with Thinking level High); locked models are skipped; several tool calls per reply; lenient tool-call JSON; `gemini-code doctor`, `gemini-code config` and a persistent config file; `setup.sh`/`setup.ps1` for clones; CI and tagged releases |
| **0.4.1** | Windows: commands run in the same console with output captured, Git Bash preferred over cmd, process trees killed properly |
| **0.4.0** | command output saved to searchable logs; errors surfaced from anywhere in a long build |
| **0.3.1** | stops the loop ending on a progress report; continuation nudging from the plan |
| **0.3.0** | `web_search`, verified interactive browsing (click / back / type+submit / JS buttons) |
| **0.2.1** | fixes confirmation prompts double-echoing and leaking answers into the task queue; cross-platform build fix |
| **0.2.0** | interactive browsing, image input, file-editing tools, parallel workers, orchestrator mode, plan journal, `/undo`, cross-platform installers |
| **0.1.0** | first working agent loop: prompted tool calls, read/write/bash, context and memory |

Because this drives a UI nobody versions for us, **patch releases are mostly
selector repairs**. If it suddenly stops sending or reading replies, update before
debugging.

## Use

Just run it:

```bash
cd ~/code/my-project
gemini-code
```

It starts Chrome itself if one isn't already running (a dedicated profile at
`~/.gemini-code/profile`, separate from your everyday browsing), attaches, and goes.

**The one manual step is signing in** — and only when you're actually signed out.
The profile keeps the session, so that's typically once, not once per run. When it
happens, the agent detects it, brings the Chrome window to the front, and waits
while you sign in, then carries on by itself. In a non-interactive shell it fails
immediately with instructions instead of blocking, since there's nobody there to
sign in.

Why signing in stays manual: Google deliberately blocks sign-in from
automation-driven browsers, and this project doesn't try to defeat that (see
[Why login is manual](#why-login-is-manual)). Nothing here ever touches your
credentials.

`gemini-code open-chrome` and `gemini-code login` still exist if you'd rather do
those steps explicitly.

Type a task. `/help` lists commands. `exit` quits.

### Commands

| Command | What it does |
| --- | --- |
| `/model` | show current model |
| `/models` | list the models in this account's picker, live, with locked ones marked |
| `/model <name>` | switch model: an alias (`thinking`, `auto`, `fast`, `fastest`, `pro`, `argon`), a number from `/models`, or a picker label such as `3.8 Thinking` |
| `/level low\|medium\|high` | the picker's Thinking level (default `high`; the account default is Low) |
| `/thinking on\|off` | the Extended thinking toggle, on pickers that have one |
| `/undo` | revert the last task's file changes; refuses, changing nothing, if you edited them since (`/undo --force` keeps yours as `.conflict`; `/undo list` shows what each undo would do) |
| `/plan`, `/plan clear` | show / delete the progress journal |
| `/resume` or typing `continue` | pick up the interrupted task in `GEMINI-PLAN.md`, in its original Gemini thread when it still exists |
| `/memory`, `/remember <note>` | show / append durable project memory |
| `ask_user` (tool) | the model can ask you one real question with options; see [Asking instead of guessing](#asking-instead-of-guessing) |
| `/roots`, `/add-dir <path>` | show the workspace roots / add another repository mid-session |
| `/compact` | close the thread and continue in a fresh one from a handoff note the model writes for itself |
| `/clear` | start a fresh Gemini thread |
| `/gems` | list the Gems on your account |
| `/gem <name>`, `/gem off` | consult a Gem for project knowledge, or stop using one |
| `Ctrl+V` or `/paste` | attach an image from the clipboard (macOS, Windows, Linux) |
| `/image <path>` | attach an image file — or just drag one into the terminal |
| `/tools` | list tools available to Gemini |
| `/exit` | quit |

Typing **while a task runs** steers it — your text is folded into the next turn as a
`USER UPDATE`, so you can redirect mid-flight instead of waiting.

### Settings

Every setting can be an environment variable, a key in `~/.gemini-code/config.json`
(managed by `gemini-code config set <key> <value>`), or a key in a project's
`.gemini-code.json`. Environment wins over project file, which wins over the user file.

```bash
gemini-code config                     # what's in effect, and where each value comes from
gemini-code config set model pro       # saved to ~/.gemini-code/config.json
gemini-code config set workers 2
gemini-code config set autoApprove true
gemini-code config unset model
```

Friendly keys: `model`, `thinkingLevel`, `thinking`, `addDirs`, `compactTurns`, `temporaryChat`, `workers`, `orchestrator`, `autoApprove`, `maxTurns`,
`shell`, `chrome`, `profile`, `gem`, `responseTimeoutMs`, `apiPort`, `apiKey` — or any
raw `GEMINI_CODE_*` name from the table.

| Variable | Default | Purpose |
| --- | --- | --- |
| `GEMINI_CODE_MODEL` | `thinking` | an alias (`thinking` \| `auto` \| `fast` \| `fastest` \| `pro` \| `argon`) or a picker label (`"3.8 Thinking"`). Unset on an interactive first start → the chooser asks |
| `GEMINI_CODE_THINKING_LEVEL` | `high` | `low` \| `medium` \| `high` — the picker's Thinking level submenu |
| `GEMINI_CODE_THINKING` | `off` | `on` turns on the Extended thinking toggle, on pickers that have one |
| `GEMINI_CODE_CHROME` | auto-detected | path to the Chrome executable |
| `GEMINI_CODE_GEM` | unset | Gem to consult, by name or id (same as `--gem`) |
| `GEMINI_CODE_GEM_MODE` | `reference` | `inside` runs the whole session in the Gem |
| `GEMINI_CODE_ORCHESTRATOR` | `1` | `0` = one tab does everything |
| `GEMINI_CODE_MAX_WORKERS` | `3` | parallel worker tabs |
| `GEMINI_CODE_ADD_DIRS` | unset | extra workspace roots, PATH-style separated (same as `--add-dir`; config key `addDirs` takes a list) |
| `GEMINI_CODE_AUTO_APPROVE` | unset | `edits` runs file writes/edits without asking (commands and requests still ask); `edits,commands` also runs commands; `1`/`all` skips everything |
| `GEMINI_CODE_TOOL_TIMEOUT_MS` | `600000` | a single tool call that takes longer is abandoned with an error (foreground commands have their own shorter limit) |
| `GEMINI_CODE_EXPLORE_NUDGE_TURNS` | `20` | consecutive read-only calls before the model is told to act or report; `0` disables |
| `GEMINI_CODE_TASK_TIMEOUT_MIN` | `0` | wall-clock cap on one task, in minutes; `0` = none (the turn limit still applies) |
| `GEMINI_CODE_OFFLINE_WAIT_MS` | `300000` | how long to wait for the network to return before giving a turn up |
| `GEMINI_CODE_TEMPORARY_CHAT` | `1` | `0` keeps the agent's threads in your Gemini history instead of running them as Temporary chats |
| `GEMINI_CODE_DEBUG_INPUT` | unset | `1` traces every keystroke and line readline receives, for a terminal where answers don't seem to arrive |
| `GEMINI_CODE_PROMPT_UNATTENDED` | unset | `1` still asks y/N questions when stdin isn't a terminal (for scripts that pipe answers in); otherwise unattended runs decline unapproved actions at once |
| `GEMINI_CODE_COMPACT_TURNS` | `40` | exchanges per thread before the thread is closed and continued fresh from a handoff note; `0` disables |
| `GEMINI_CODE_IDLE_NUDGES` | `1` | times to push back on a task that ends with no tool call |
| `GEMINI_CODE_MAX_TURNS` | `60` | tool-call turns one task may take |
| `GEMINI_CODE_STALL_TURNS` | `8` | failing turns before it's told to change approach |
| `GEMINI_CODE_REPEAT_FAILURES` | `3` | identical failures before the same |
| `GEMINI_CODE_PROFILE` | `~/.gemini-code/profile` | Chrome profile dir |
| `GEMINI_CODE_URL` | `https://gemini.google.com` | Gemini address, for companies that serve it from their own URL (e.g. `https://gemini.google.com.<proxy>`). A host or a full `/app` link works |
| `GEMINI_CODE_RESPONSE_TIMEOUT_MS` | `300000` | how long to wait for a reply |
| `GEMINI_CODE_TURN_RETRIES` | `2` | re-sends before a turn fails |
| `GEMINI_CODE_WORKER_RETRIES` | `1` | worker retries in a fresh tab |
| `GEMINI_CODE_MAX_REPORT_CHARS` | `2000` | cap on what a worker reports back |
| `GEMINI_CODE_REMINDER_TURNS` | `5` | how often the tool-call contract is restated |
| `GEMINI_CODE_DRIFT_NUDGES` | `2` | nudges when a reply abandons the protocol |
| `GEMINI_CODE_BASH_TIMEOUT_MS` | `60000` | foreground command timeout |
| `GEMINI_CODE_MCP_TIMEOUT_MS` | `60000` | how long one MCP tool call may take |
| `GEMINI_CODE_SHELL` | Git Bash on Windows, else `sh` | shell commands run in (e.g. `powershell.exe`) |
| `GEMINI_CODE_CLAUDE_SKILLS` | `1` | `0` = don't use skills from `~/.claude/skills` |

## Gemini Enterprise

If your organisation gives you **Gemini Enterprise** (formerly Agentspace) instead of
gemini.google.com, point gemini-code at your organisation's link — the address in your
browser when Gemini Enterprise is open, which ends in `/cid/<id>`:

```text
https://vertexaisearch.cloud.google.com/home/cid/<id>
https://business.gemini.google/home/cid/<id>
```

Any one of these sets it, and it is saved to `~/.gemini-code/config.json` for next time:

| Where | How |
| --- | --- |
| First start | gemini-code asks *"Where do you sign in?"* — paste the link, or press Enter for gemini.google.com |
| While running | `/enterprise <link>` switches the session (fresh thread); `/enterprise` shows it; `/enterprise off` goes back |
| Command line | `gemini-code --enterprise <link>` or `gemini-code open-chrome <link>` (opens it so you can sign in) |
| Config | `gemini-code config set enterprise <link>` (or `off`), or `GEMINI_CODE_ENTERPRISE_URL` |
| Desktop app | Settings › General › *Gemini Enterprise link* |

Chrome then opens your link instead of gemini.google.com. Sign in there by hand (Google
account, or your organisation's SSO) and gemini-code carries on by itself: a redirect to
a sign-in page counts as signed out, and it waits until the tab is back on your link.

What changes on Enterprise:

- **Models**: Enterprise picks its own model, so `--model`, `/model`, `/models`, `/level` and
  `/thinking` don't apply and the startup chooser is skipped.
- **Temporary chats and Gems** are consumer features; they're off.
- **New threads** start by reopening your link.

**Calibration.** Enterprise is a different web app from gemini.google.com, and its page
structure can differ between organisations. gemini-code ships an Enterprise selector set,
but it hasn't been checked against every tenant. If a prompt doesn't send or a reply isn't
read, sign in, type a word in the composer, and run:

```powershell
gemini-code probe
```

It lists which selectors match on your page and writes an outline of the page's controls to
`~/.gemini-code/probe.txt`. Put corrected selectors in `~/.gemini-code/selectors.json`, with
no rebuild needed:

```json
{ "responseContainer": "ucs-summary", "composerInput": "div.ProseMirror[contenteditable=\"true\"]" }
```

## Use it as an OpenAI-compatible API

`gemini-code serve` puts an OpenAI-style HTTP API in front of your signed-in Gemini
session, so any app, script or SDK that lets you set a base URL can use it — no code
changes beyond that:

```bash
gemini-code serve                 # http://127.0.0.1:8787/v1
```

```python
from openai import OpenAI
client = OpenAI(base_url="http://127.0.0.1:8787/v1", api_key="anything")
r = client.chat.completions.create(
    model="gemini-web-thinking",
    messages=[{"role": "user", "content": "Explain CORS in two sentences."}],
)
print(r.choices[0].message.content)
```

```ts
import OpenAI from "openai";
const client = new OpenAI({ baseURL: "http://127.0.0.1:8787/v1", apiKey: "anything" });
```

```bash
curl http://127.0.0.1:8787/v1/chat/completions -H "Content-Type: application/json" \
  -d '{"model":"gemini-web-thinking","messages":[{"role":"user","content":"Hello"}]}'
```

**Claude Code** works too. It speaks Anthropic's Messages API, which the server also
serves at `/v1/messages`:

```bash
gemini-code serve
ANTHROPIC_BASE_URL=http://127.0.0.1:8787 ANTHROPIC_AUTH_TOKEN=anything claude
```

Tested with Claude Code 2.1 against a live session: it creates, runs and edits files
through its own tools, each turn continuing the same Gemini thread. Worth knowing:

- Claude Code's first request is ~110 KB (its system prompt plus a dozen tool schemas).
  Anything over `GEMINI_CODE_API_INLINE_CHARS` (20,000) goes to Gemini as an attached
  `request.md` instead of being typed into the box.
- `opus` maps to the top model, `haiku` to the lightest, everything else to the default.
  A model your plan doesn't include is noted once and skipped, not retried per request.
- Claude Code sends small side requests (titles, summaries) next to each turn. Those take
  a second tab so they don't wipe the main conversation; `--tabs` caps how many open, and
  `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1` turns most of them off.
- Expect roughly 10-20 s per turn: slower than the real API.

**What's supported** (all tested with the official OpenAI Python SDK against a live
session):

| Feature | Notes |
| --- | --- |
| `GET /v1/models` | `gemini-web-thinking` (default), `gemini-web-flash`, `gemini-web-pro`, `gemini-web-flash-lite` |
| `POST /v1/chat/completions` | system, user, assistant and tool messages |
| `POST /v1/messages` | Anthropic Messages API (Claude Code): streaming, `tool_use` / `tool_result`, images |
| Streaming (`stream: true`) | server-sent events ending in `[DONE]`; `stream_options.include_usage` works |
| Function calling (`tools`) | returns real `tool_calls` with `finish_reason: "tool_calls"`; `tool_choice` `auto` / `required` / a named function / `none` |
| Images | `image_url` parts, as `data:` URLs or `http(s)` URLs |
| Markdown output | code fences with their language, headings, lists and tables, rebuilt from the rendered reply |

Model names are lenient: `gemini-2.5-pro` picks Pro, anything with `thinking` picks
3.8 Thinking, anything with `lite` picks Flash-Lite, and names it doesn't know (a
hard-coded `gpt-4o`, say) get the default rather than an error.

**How a stateless API maps onto a stateful chat.** Every API request carries the whole
conversation; a Gemini tab remembers its own thread. When a request is exactly an
earlier one plus new turns — how chat clients and agent loops normally work — it
**continues that tab's thread** and sends only the new turn, which is faster and keeps
Gemini's own context. Anything else starts a fresh thread with the conversation folded
into one prompt.

**Concurrency.** Each request gets its own tab (`--tabs`, default 2, max 8). Tabs open on
demand, and requests beyond that wait in line, served oldest first. The line is bounded:
past `--queue` waiting requests a new one gets **429** (`rate_limit_error`,
`queue_full`) at once, and one that waits longer than `--queue-timeout` gets **503**
(`server_error`, `queue_timeout`). Both carry `Retry-After: 30`.

**Cancelling.** A client that hangs up, by aborting a stream or closing the connection,
frees its tab:
- If it was queued, it leaves the queue.
- If the prompt hadn't been sent yet, it never is.
- If Gemini was already replying, gemini-code presses Stop (retrying for up to 10 s) and
  starts the next request on a fresh thread.

The tab is handed on only after the call running on it returns. An error after the prompt
reached Gemini carries `x-should-retry: false`, so SDKs don't send it twice.

**Image URLs.** `image_url` parts can be `data:` URLs or http(s) URLs. http(s) URLs are
fetched safely:
- Every hop is resolved and refused if *any* address is private, local, link-local or
  cloud metadata (IPv4-mapped, NAT64 and 6to4 forms too).
- The connection goes to exactly the checked address, and HTTPS still verifies the host
  name.
- At most 3 redirects, each checked again.
- Compressed bodies are refused, and the download stops just past 15 MB.
- One 30 s deadline covers all of a request's images.
- The body must really be a PNG, JPEG, GIF or WebP.

`--remote-images off` accepts `data:` URLs only. `--private-images on` allows private
hosts, for a local setup; every other check still applies. A refused image is a 400
and leaves the tab's thread as it was.

| Flag | Env | Default |
| --- | --- | --- |
| `--port` | `GEMINI_CODE_API_PORT` | `8787` |
| `--host` | `GEMINI_CODE_API_HOST` | `127.0.0.1` |
| `--tabs` | `GEMINI_CODE_API_TABS` | `2` |
| `--api-key` | `GEMINI_CODE_API_KEY` | none |
| `--cors-origin` (repeatable) | `GEMINI_CODE_API_CORS` (comma-separated) | none |
| `--queue` | `GEMINI_CODE_API_QUEUE` | `8` |
| `--queue-timeout` (seconds) | `GEMINI_CODE_API_QUEUE_TIMEOUT` | `120` |
| `--remote-images on\|off` | `GEMINI_CODE_API_REMOTE_IMAGES` | `on` |
| `--private-images on\|off` | `GEMINI_CODE_API_PRIVATE_IMAGES` | `off` |

**Security** — this exposes your Gemini account, so the defaults are strict:

- It listens on **localhost only**. Binding to any other address is refused unless an
  API key is set, since otherwise anyone who could reach the port could use your account.
- With `--api-key`, every request needs `Authorization: Bearer <key>`.
- **Requests from web pages are refused** unless you allow that page's origin with
  `--cors-origin`. A site you happen to visit could otherwise send requests to
  localhost and use the account. Requests must also be `application/json`, which makes
  browsers ask permission (a preflight) first.

**Limits worth knowing:** `usage` token counts are estimates (the web UI reports none);
streaming arrives in bursts rather than token by token, because it's read off the page
as Gemini renders it; and latency is that of the web UI — a few seconds for a short
answer. It's your personal Gemini session, so keep it for your own tools rather than
putting it behind a public service.

## Desktop app

A native app (PySide6, no web server) with the chat and every setting in one window.

**macOS / Linux:** the [one-line install](#macos--linux) sets it up. Open it with
`gemini-code-ui`, or on macOS search **Gemini Code** in Spotlight.

Download it from the [latest release](https://github.com/aayxshkumar/gemini-code/releases/latest).
Node.js and the agent are inside, so Google Chrome is all you need installed.

- **Windows:** `gemini-code.exe`. It's one file that unpacks itself to a temp folder when
  it starts. It isn't code-signed, so SmartScreen may warn you the first time: choose
  **More info**, then **Run anyway**.
- **Mac (Apple Silicon):** `gemini-code-macos-arm64.zip`. Unzip it and move
  `gemini-code.app` to Applications. It isn't signed by Apple, so the first time macOS says
  it can't be opened: open **System Settings → Privacy & Security** and choose **Open
  Anyway**, or run `xattr -dr com.apple.quarantine /Applications/gemini-code.app`. Intel
  Macs can use the [terminal install](#install) instead.

To run it from a checkout instead, which needs Node.js and Python 3.10+:

```powershell
powershell -ExecutionPolicy Bypass -File ui\setup.ps1
```

Then double-click `ui\gemini-code-ui.bat`. On macOS or Linux, `npm install && npm run
build`, make a venv, `pip install -r ui/requirements.txt`, and from `ui/` run
`python -m gemini_code_ui`. `ui\build_exe.ps1` builds the exe yourself, and `ui/build_mac.sh`
the Mac app.

Choose a project folder and the agent starts there. The first time, Chrome opens for
you to sign in by hand; the app carries on by itself once you have.

| Page | What's there |
| --- | --- |
| **Chat** | Tasks and questions, live tool activity, rendered answers, and Allow/Deny for each write, command and network request. Typing during a task steers it, and **Stop** ends it before the next turn. Attach images with the button, by pasting, or by dropping them on the composer. The terminal's slash commands work; `/help` lists them. |
| **Plan** | `GEMINI-PLAN.md`, the journal of the current task |
| **Memory** | `GEMINI.md`, the durable project memory |
| **Skills** | Your skills, and installing more from GitHub |
| **MCP servers** | How each server is doing, and an editor for the project's `.mcp.json` |
| **Settings** | Every `GEMINI_CODE_*` variable in [Environment](#environment), with the same defaults. Model and thinking live in the composer's picker instead |
| **API server** | Start and stop `gemini-code serve`, with its address, port, tabs, key and CORS origins |
| **Logs** | Everything the agent reported |

The picker in the composer lists exactly what Gemini's own picker offers your account,
read from the browser each time it opens, so it follows new models and plan changes by
itself. Models above your plan show **Upgrade** and can't be chosen: Gemini answers those
with a paid upgrade dialog, so the agent refuses them without clicking.

Model, thinking and Gem changes apply at once. Saving **Settings** restarts the agent,
because it reads most of them only at startup, and that starts a new Gemini thread.

**Stop** can't interrupt Gemini mid-reply, or worker tabs that are already running: it
takes effect at the next turn of the main tab. **Restart agent** is the hard stop.

Settings are kept in `~/.gemini-code/ui-settings.json`, including the API key if you set
one, unencrypted.

The app runs the agent as a child process and talks to it over `gemini-code bridge`:
one JSON object per line on stdin and stdout, documented in
[`src/bridge/bridge.ts`](src/bridge/bridge.ts). Anything else could drive it the same way.

```bash
python ui/tests/test_app.py        # the app against a fake agent, no browser
python ui/tests/real_bridge.py     # the real agent over its pipes
```

## Tools

Gemini is told which system it's working on: Windows, macOS or Linux, which shell its
commands run in (Git Bash, cmd or PowerShell on Windows), whether the tools are BSD or GNU,
and which of `python`/`python3`, `node` and `git` are actually installed. Windows Python is
found by running it, since a Store install is invisible to a file check and Windows ships a
fake `python.exe` that only opens the Store.

Gemini sees a small core set in full. The rest are named and nothing more, and it loads
what it needs with `tool_search`, so the first message stays small and context goes on
the work.

| Claude Code | Here | Loaded |
| --- | --- | --- |
| Read | `read_file`, and `read_files` for several at once | core, on demand |
| Write | `write_file` | core |
| Edit, MultiEdit | `edit_file`, `multi_edit` | core, on demand |
| Glob | `find_files` | core |
| Grep | `search_code` | core |
| Bash | `run_bash` | core |
| BashOutput, KillShell | `check_output`, `kill_process` | core, on demand |
| Monitor | `wait_for_output` | on demand |
| LS | `list_files`, `file_info` | core, on demand |
| NotebookRead, NotebookEdit | `notebook_read`, `notebook_edit` | on demand |
| WebFetch, WebSearch | `fetch_url`, `web_search` | on demand |
| Browser tools | `read_page`, `screenshot_page`, `browser_open`, `browser_do`, `browser_close` | on demand |
| Task | `delegate_tasks` | core |
| TodoWrite | `update_plan` | core |
| AskUserQuestion | `ask_user` | core |
| EnterPlanMode, ExitPlanMode | `enter_plan_mode`, `exit_plan_mode` | on demand |
| Skill | `use_skill`, see [Skills](#skills) | core |
| ToolSearch | `tool_search` | core |
| LSP | `code_outline`, `find_symbol`: pattern-based, not a language server | on demand |
| git through Bash | `git_status`, `git_diff`, and read-only `git_log`, `git_show`, `git_blame` | core, on demand |
| File operations through Bash | `move_file`, `copy_file`, `delete_file`, all undoable with `/undo` | on demand |

**multi_edit is all or nothing.** It takes `{path, old_text, new_text, replace_all?}` edits
across one or more existing files. Everything is checked first (workspace, read-before-edit,
each match, ambiguity, overlaps), and one problem means no file changes. Every `old_text` is
matched against the file as it is now, so edits can't chain and order doesn't matter. You
approve once for the whole batch. New contents are written to temp files and renamed into
place, and a failure partway restores the files already replaced. `/undo` reverts the
batch together. It doesn't create files, and it replaces each file by rename, so hard links
to an edited file are broken.

**Loading.** `tool_search` takes keywords, or `select:a,b` to load several in one call,
which matters because each tool call is a whole Gemini message. Calling a tool that was
never loaded runs nothing and returns its definition, so a guess at its arguments costs a
turn rather than doing the wrong thing. Worker tabs load their own.

**Plan mode.** Only tools on an explicit read-only list run, so a new tool is blocked
until someone decides it's safe. Gemini can enter it with `enter_plan_mode`, or you can
with the **Plan mode** button in the app. It ends when you approve a plan through
`exit_plan_mode`.

Not here: git worktrees, and scheduled or cloud agents.

## MCP servers

Tools from other programs arrive as `mcp__<server>__<tool>`, loaded on demand like the
rest, so a server with fifty tools costs fifty names rather than fifty schemas. List them
in `.mcp.json` in the project, in the same format as Claude Code, or in
`~/.gemini-code/mcp.json` for every project. The desktop app's **MCP servers** page shows
how each is doing and edits the project's file.

```json
{
  "mcpServers": {
    "files": { "command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "."] },
    "tracker": { "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer ${TRACKER_TOKEN}" } }
  }
}
```

A project's config can name any command, so opening a repository never runs one:

- Each server in a project's `.mcp.json` needs your approval before it starts, **even with
  auto-approve on**. It's remembered until its config changes.
- Each tool call asks first, like any other side effect.
- Plan mode blocks all MCP tools, whatever a server says about them.
- A server gets a minimal environment, not your shell's secrets. `${VAR}` in the config
  passes one on deliberately.

Servers run over stdio, Streamable HTTP, or SSE (`"type": "sse"`). OAuth sign-in isn't
supported, so an HTTP server needs a token in `headers`. In the exe and Mac app, a server
started with `node` uses the bundled Node, so it works without Node installed; one started
with `npx` or `python` still needs that installed. `/mcp` lists servers in the terminal.

## Skills

Skills use the same format as Claude Code: a folder with a `SKILL.md`, plus whatever scripts
and references it bundles. Install them from any public GitHub repository:

```bash
gemini-code skills add anthropics/skills --only=pdf,docx
gemini-code skills add https://github.com/owner/repo/tree/main/skills/my-skill
gemini-code skills list
gemini-code skills remove pdf
```

In the desktop app, the **Skills** page does the same: paste a repository, tick what you
want, and install. A repository with several skills asks which you want, and `--all` takes
them all. Installed skills go in `~/.gemini-code/skills`.

Skills are also picked up from `.gemini-code/skills` and `.claude/skills` in the project and
from `~/.claude/skills`, so what you already have for Claude Code works here. Gemini sees
each skill's name and description at the start of a thread and loads the rest with
`use_skill` when one fits, including its bundled files. `${CLAUDE_SKILL_DIR}`, `{baseDir}`
and `$ARGUMENTS` work, and Claude Code's tool names are translated to the ones here.

Worth knowing:

- **A skill is instructions the agent follows, so only install ones you trust.** Installing
  shows how many scripts a skill bundles. Running one still asks first, like any command.
- **Only you can install a skill.** No tool does it, so a page Gemini reads can't add one.
- **Names and descriptions go to Gemini**, including those in `~/.claude/skills`. Turn that
  folder off with `GEMINI_CODE_CLAUDE_SKILLS=0`, or in Settings.
- **Some skills can't work here.** One that depends on a Claude-only feature, or on a tool
  that doesn't exist here, will run into that when followed.
- New skills join Gemini's list at the next new chat.

## How it works

### Tool use without function-calling

The web UI has no function-calling API, so tool use is prompted: Gemini is told to
emit a JSON code block, and this program parses it, runs the tool locally, and sends
the result back as the next message in the same thread. Gemini's own UI keeps the
conversation history — this tool never replays it.

A reply may carry **several independent tool calls** — one code block each, or a
JSON array in one block. They run in order and every result comes back in one
message, headed `[i/N]`, so reading three files costs one trip through the web UI
instead of three. The primer tells Gemini to batch reads and searches that don't
depend on each other, and never a call whose arguments depend on an earlier result.
The parser also repairs the JSON models most often get slightly wrong (a trailing
comma, a `//` comment, `tool`/`function` instead of `name`), instead of bouncing
the turn back for a retry.

One subtlety worth knowing: the UI renders markdown to HTML before we can read it,
so a ` ``` ` fence never survives as literal backticks — only the *content* of the
rendered code block does. Tool-call detection therefore looks for `{name, args}`
JSON inside rendered code blocks, not for fence characters.

### Master / worker

By default the main tab is an **orchestrator**, not a coder. It plans
(`update_plan`), delegates implementation to parallel worker tabs
(`delegate_tasks`), then **validates** the result — reading a key file, running the
build — and delegates a correction round if something's wrong.

This exists to protect the main thread's context. The web UI gives no
context-window control and silently truncates long threads, so if the main tab
writes the code itself its thread fills with file contents and it loses the plot on
the actual product. Workers return **short reports**, hard-truncated on the way back
so a worker that ignores its brief still can't flood the orchestrator. Workers can't
delegate further, so it can't nest.

Set `GEMINI_CODE_ORCHESTRATOR=0` for small one-off tasks where delegation is just
overhead.

### Images and screenshots

Gemini can see things, two ways:

- **You give it an image** — press **Ctrl+V** (not Cmd+V) to attach whatever
  screenshot is on your clipboard; `/paste` does the same, `/image <path>` takes a
  file, and dragging a file into the terminal works too.

  It has to be **Ctrl+V**: macOS terminals handle Cmd+V themselves and deliver only
  clipboard *text* to the process, so an image paste arrives as nothing at all and
  there's no keystroke to hook. Ctrl+V does reach the program, so that's the
  binding — same reason Claude Code uses it.

  If your terminal claims Ctrl+V for its own paste (Windows Terminal does, and so do
  some Linux setups), `/paste` does exactly the same thing.
- **It searches** — `web_search` returns titles, URLs and snippets (DuckDuckGo's
  HTML endpoint: no API key, and not Google, which blocks automated requests).
  For a package's current version, fetching the registry directly is more
  reliable, and the tool description says so.
- **It browses interactively** — `browser_open` opens a live tab and returns the
  page text *plus a numbered list of its buttons, links and inputs*;
  `browser_do` clicks them, types into them, submits, scrolls, goes back or
  screenshots. The page stays open between calls, so it can click → look → type →
  click again, the way a person does. Refs are numbered rather than CSS selectors
  because asking a model to invent `div.css-1x7f2 > button:nth-child(3)` from a
  text dump is guesswork that silently clicks the wrong thing.

  Approval is **per origin**: this tab shares the browser's signed-in session, so
  approving `example.com` must not silently authorise a hop to `mail.google.com`.
  Each new origin is confirmed on arrival, and an action that navigates somewhere
  unapproved is reversed.
- **It takes its own** — the `screenshot_page` tool opens a URL in a throwaway tab
  of the same browser, captures it (optionally `fullPage`, or one `selector`), and
  attaches the image to its next message. It works against localhost dev servers,
  so the agent can look at the page it just built instead of reasoning about the
  HTML blind. Confirmed per-URL, because the page loads with your session cookies.

Files you supply are never deleted after sending; only images the agent generated
in its own temp directory are cleaned up.

### Big codebases and cross-repo work

A real codebase is rarely one directory. Point the agent at every repository
the task touches:

```bash
cd ~/src/checkout-service
gemini-code --add-dir ../shared-lib --add-dir ../platform-sdk
```

or commit it per project in `.gemini-code.json`:

```json
{ "addDirs": ["../shared-lib", "../platform-sdk"] }
```

Every root is a place the agent can read, search, edit and run commands —
`read_file("../shared-lib/src/money.js")`, `search_code` with `path: "../shared-lib"`,
`run_bash` with `cwd: "../shared-lib"`, `git_diff` with `cwd` — and nowhere else
is reachable, same as before. The primer carries a shallow tree of each extra
root plus its README and `AGENTS.md`, and tells the model to read a
dependency's real code rather than assume its API. In a live run against an
app whose test failed because of a rounding bug in a sibling library, the
agent found the cause in the library, fixed it there (as the app's `AGENTS.md`
required), added a regression test beside it, and verified both repos' suites.

What keeps it honest at scale, borrowed from Claude Code, OpenCode and Codex:

- **Read before you edit.** `edit_file` and `write_file` refuse a file the model
  hasn't read in this thread, and refuse one that changed on disk since (another
  worker, a build step, you). The model is told exactly what to do instead. This
  is the single biggest defence against "old_text from memory" and files silently
  rewritten from a stale picture.
- **Edits echo the result.** Every successful edit returns the changed region with
  a few lines of context, so a misplaced edit is visible immediately.
- **Find, don't guess.** `find_files` (glob) and `search_code` run on ripgrep or
  `git grep` where available, and on a walk that applies the same `.gitignore` rules
  where not (`.env` files are never listed or searched), and take a `path` scope — a
  subdirectory, another root, or a vendored tree such as `node_modules/some-dep`
  (ignore rules are dropped when the scope itself is ignored). A `read_file` on a
  path that doesn't exist answers with the closest real paths.
- **Answers are checked.** A final answer that cites a file which doesn't exist
  anywhere in the workspace is sent back once with the list of missing paths, and
  the model is told to locate the real ones or say it couldn't. Hedged answers
  ("probably in config.ts", "let's look at…") count as unfinished and are pushed
  to go and look. Verified live on the Vite monorepo: the first reply hedged, was
  pushed back, and the final one cited the right default and enforcement lines.
- **Gemini's own errors are retried.** "I encountered an error doing what you
  asked" is the web UI failing, not an answer; the turn is re-sent.
- **Project instructions are rules.** `AGENTS.md`, `CLAUDE.md`, `.cursorrules`,
  `.github/copilot-instructions.md` and `CONTRIBUTING.md` are sent first, marked as
  instructions that take precedence, and never cut by the context budget. Other
  docs are capped and ranked (README and architecture notes before changelogs
  and blog posts).
- **Long tasks don't rot.** After `GEMINI_CODE_COMPACT_TURNS` exchanges (default
  40) the model writes a handoff note — task, done, remaining, facts learned,
  open problems — and the work continues in a fresh thread with that note and
  the open plan steps. `/compact` does it on demand. The new thread has read
  nothing, so the edit gate makes it re-read before it changes anything.
- **Approve by kind.** `autoApprove=edits` is the practical setting on a real
  project: edits run (reviewable with `git_diff`, reversible with `/undo`) while
  shell commands and network requests still ask.

### How the Gemini web UI constrains this, and what the driver does about it

Measured against the live UI, not assumed:

- **The composer keeps 32,000 characters and drops the rest.** A message over
  that would lose its tail — and the TASK comes last. Anything longer is sent as
  a head plus the complete message as an attachment, with a note saying so.
  Tool output over ~4,000 characters was already attached; this closes the gap
  for huge tasks and pasted specs.
- **Threads are Temporary chats** by default. Every task is a Gemini conversation,
  and an agent produces dozens a day; as ordinary chats they bury your own in the
  sidebar and feed Gemini's personalisation with tool-call JSON. Temporary chats
  keep uploads and the model picker, parse identically, and don't appear in your
  history. `temporaryChat=false` turns it off; the banner says which you got.
- **Gemini's own error replies are retried.** "I encountered an error doing what
  you asked" and quota messages are the UI failing, not an answer.
- **The reply isn't finished when the stop button goes.** The rendered text keeps
  growing for about a second after; the driver waits for both signals.
- **A reply can't be read until it's rendered**, so streaming to the API arrives
  in bursts.

### Asking instead of guessing

The model has an `ask_user` tool for the one kind of question worth stopping
for: a genuine decision the code can't settle — which of two designs, whether to
touch a second repository, a missing URL. It offers numbered options and returns
your answer. It is told not to use it for permission (writes and commands are
confirmed separately) or for anything the other tools could find out. Unattended
(piped stdin, CI) it answers itself: proceed on the safest assumption and say so.

Unattended runs also no longer hang on a y/N. Without a terminal, an action that
isn't pre-approved is declined immediately with a message telling the model not to
retry and to report what it skipped — and telling you which
`GEMINI_CODE_AUTO_APPROVE` value would allow it.

### When things stall or break

Long unattended runs fail in boring ways, so each one has a specific answer:

| What goes wrong | What happens |
| --- | --- |
| The task is stuck and you're watching | **Ctrl+C once** cancels it: generation is stopped, the journal is marked interrupted, the prompt comes back. Ctrl+C again quits |
| Gemini never finishes a reply | After the response timeout the generation is **stopped**, then the turn is re-sent (not just waited on again) |
| Gemini answers with its own error or a quota message | The turn is re-sent, attachments included, a few times before it's reported |
| The model says it can't see an attachment | The attachment's content is re-sent inline, once or twice |
| The tab is closed, the renderer crashes, the CDP connection drops, Chrome quits | A new tab is opened (or Chrome reconnected / relaunched), the thread is **re-primed from the journal** — task, plan, last actions — and the in-flight message is re-sent. The model is told to re-read files before editing |
| The network drops | Waits for the tab to be online again (`GEMINI_CODE_OFFLINE_WAIT_MS`) without spending a retry |
| The session signs out mid-task | Interactive: the window comes to the front and the run waits for you. Unattended: a clear failure, with the journal intact |
| A tool never returns | Abandoned after `GEMINI_CODE_TOOL_TIMEOUT_MS` with an error the model can act on |
| The same call three times in a row, or A-B-A-B | Noted inside the result, once per streak: "you already have this; take the next real step" |
| Twenty read-only calls with no change | Noted inside the result: act, answer, or say what blocks you |
| The same tool failing the same way, or nothing succeeding for several turns | Told plainly to change approach, with the ways out (already in 0.6) |
| A reply with no tool call that isn't finished | Drift, idle, continue and hedge nudges push it on; a prose question is redirected to `ask_user` |
| A task that runs too long | Turn limit (`GEMINI_CODE_MAX_TURNS`), thread compaction, and an optional wall-clock cap (`GEMINI_CODE_TASK_TIMEOUT_MIN`) |
| The model reads a binary file | Refused with a hint, instead of thousands of garbage tokens |
| Two sessions in one project | An advisory lock warns that both will write the journal and checkpoints |
| The process is killed | The journal already says `in_progress`/`interrupted`; the next run offers to continue it. Background processes are killed on exit |

Every one of these leaves `GEMINI-PLAN.md` telling the truth about how far the
task got, which is what makes "run it again" safe.

### Protocol drift in long threads

Prompted tool-calling degrades as a thread grows: the primer falls out of a context
the web UI truncates without telling anyone, and Gemini reverts to chatting —
"Sure, I'll create that file:" followed by the contents in a code block, with no
tool call. To a parser that's indistinguishable from a finished answer, so the task
would end having done nothing, which looks like the app ignoring the reply.

A second failure looks similar but isn't drift: the model follows the protocol
correctly and simply **stops early**, answering with a progress report — *"the
migration is underway…"* — which has no tool call, so the loop treats it as
finished and the work ends half-done. Two signals catch it: **plan steps it
recorded but never ticked off** (the strongest evidence), and language describing
work still in flight. Either pushes it to carry on
(`GEMINI_CODE_CONTINUE_NUDGES`, default 3). Completion wording still ends the
task normally.

For drift proper, the tool-call contract is **restated every few turns**
(`GEMINI_CODE_REMINDER_TURNS`), and a reply that pasted code while *announcing* an
action gets **nudged back** to the protocol (`GEMINI_CODE_DRIFT_NUDGES`, default 2)
rather than accepted. The nudges are capped so a genuine answer that happens to
quote code can't cause a loop.

If a session has gone very long and quality is dropping, `/clear` starts a fresh
thread — the plan journal carries the work forward.

### Long-running commands

`npm run dev` and friends never exit, so running one in the foreground would block
the agent until a timeout, then kill the server anyway. Those are detected and
**started in the background** instead, returning a handle immediately:

```
⏺ run_bash(npm run dev)
  ⎿ Started in the background as "bg_mu1kcjgg"
⏺ check_output(id: bg_mu1kcjgg)
⏺ kill_process(id: bg_mu1kcjgg)
  ⎿ Stopped "bg_mu1kcjgg" and its children.
```

**Every command's output is saved to a log**, foreground ones included, and the
result reports its id. That matters for builds: a failing `npm run build` can emit
thousands of lines with the error in the *middle*, so returning a tail throws away
the part that explains the failure. On a non-zero exit the error lines are pulled
out and shown wherever they appear:

```
Exit code 1
Error lines found in the output:
  line 1501: ERROR in src/components/Customer.vue:42  Cannot find name 'defineProps'

[3003 lines total, saved as "fg_mu2y6diu" — search it with
 check_output {"id": "fg_mu2y6diu", "grep": "error"} rather than re-running]
```

`check_output` then greps that log with surrounding context, so the agent finds
the cause without paging through the whole thing or re-running the build.

Set `background: true` explicitly for anything else that doesn't return.
Everything is spawned in its own **process group**, so killing takes the whole tree
down — otherwise `npm run dev` orphans the node server, which keeps holding its
port after the agent is gone. Anything still running is stopped when the CLI exits.

### Working in real code

The composer budget is the binding constraint, so the file tools are built to move
as little text through the thread as possible:

- **`edit_file`** replaces an exact piece of text, leaving the rest alone. Changing
  a constant in a 600-line file costs a few hundred bytes instead of regenerating
  6 KB — and regeneration silently loses anything the model doesn't reproduce
  exactly. An ambiguous match is **refused**, never guessed, so it can't quietly
  edit the wrong line.
- **`search_code`** finds things by regex (`file:line`) without reading files.
- **`read_file`** takes `offset`/`limit` and windows large files rather than
  dumping them. It returns text **verbatim, without line numbers** — deliberately,
  because the model copies from it straight into `edit_file`, and a `42 ` prefix
  would make every edit fail to match.
- **`git_status` / `git_diff`** let it review what it actually changed before
  calling a task done. Read-only, so no confirmation.
- **`/undo`** reverts the last task's file changes: what was overwritten comes back
  byte for byte (CRLF, BOM, binary), and what it created is removed. Each `/undo`
  goes back one more task (the last 10 are kept), and `/undo list` shows them.
  **On a conflict it changes nothing.** That covers a file you edited or deleted after
  the agent, one changed by someone else while the task ran, and a write that never
  finished. It lists the conflicting files and keeps the checkpoint, because undoing
  would destroy your work. `/undo --force` saves each of those as `<file>.conflict`
  (never over an existing one) and then undoes everything.

  Snapshots are taken before each write and stored once per content. The record is
  saved before the file is touched, and a write whose backup fails is refused. The
  history file is written atomically, and a damaged one is set aside and reported,
  never treated as empty. Checkpoints from 0.13.0 still work; since they have no
  record of what the agent wrote, the current versions are saved to
  `.gemini-code-tmp/backups/before-undo-*` first. Not covered: file permissions,
  and changes made through `run_bash`.

A real run against a 600-line file: `search_code` → `read_file` (9 lines) →
`edit_file` (1 replacement), with all 199 functions intact.

### Context

- **Project tree** — built at startup so Gemini knows the layout without spending
  tool calls on `ls`.
- **Project docs** — every `.md` in the project (README, `docs/`) as initial
  knowledge about intent and conventions.
- **`GEMINI.md`** — durable memory replayed every session; Gemini appends to it via
  the `remember` tool.
- The tool-call rules always go **inline** (Gemini can't emit a valid call without
  them). Bulky knowledge is **uploaded as a file** when it outgrows the composer, as
  is any tool output over ~4,000 chars.

### Crash-resumable plan journal

Every task writes `GEMINI-PLAN.md` as it goes — the task, the model's checklist,
the Gemini thread it runs in, and a timestamped log of every tool call, flushed
after each step:

```md
- **Status:** in_progress
- **Task:** Add the export endpoint and its tests
- **Thread:** https://gemini.google.com/app/8f3a…
## Plan
- [x] Add the route
- [ ] Write the tests
## Progress
- 15:40:01 write_file(src/export.py) -> ok
```

Because it's written during the work rather than at the end, a file left
`in_progress` (or `interrupted`, which Ctrl+C sets) is itself the signal that work
was cut short — a crash, a closed laptop, a killed terminal.

**To resume: start `gemini-code` again, sign in if asked, and type `continue`.**
(`/resume` does the same.) The banner tells you what it found:

```
⟳ unfinished task in GEMINI-PLAN.md (in_progress): "Add the export endpoint and its tests"
  its Gemini thread is reopened; type continue (or /resume) to pick it up, or /plan clear to drop it
```

Two cases:

- **The thread still exists** (the default when `temporaryChat` is `false`, or when
  Chrome stayed open): it's reopened by URL, so the model continues with the
  *whole* conversation — every file it read, every decision — not a summary. The
  only thing it's told is that the local process restarted, so it must re-read a
  file before editing it (the edit gate enforces that anyway).
- **The thread is gone** (a temporary chat after the browser closed, or deleted):
  a fresh thread is primed with the journal — original task, step list with what's
  ticked off, last actions — and the model is told to check the disk before redoing
  anything.

Either way, `continue` expands into a full task: the original goal, the plan
status and the last actions, with the instruction to pick up from the first
unfinished step. The plan's steps carry over into the resumed run rather than
being replaced, so `/plan` keeps telling the truth across the restart.

If you want resume to reopen the real thread after a crash, set
`gemini-code config set temporaryChat false` — temporary chats don't survive the
browser closing.

### Why login is manual

Google's sign-in flow detects browsers driven over the DevTools protocol — which is
what Playwright always is, on any Chrome binary — and refuses to complete login on
them. That's an intentional anti-automation control, and this project does not try
to defeat it.

Instead `open-chrome` launches an ordinary Chrome window that you sign into by hand,
and the agent **attaches** to it afterwards over CDP. Verified: `navigator.webdriver`
is `false` on the attached page, because nothing automated it at launch time. Only
the security-sensitive step stays human.

### Tab marking

Worker tabs get a pinned title (`🤖 gemini-code · <name>`), a distinct favicon, and a
`beforeunload` guard so Chrome asks before you close one mid-task. Chrome tab
*groups* would be ideal but are only reachable from the `chrome.tabGroups`
**extension** API — the DevTools Protocol exposes nothing for them.

## Safety model

Every file write, shell command and network request asks y/N first, showing exactly what
will happen (`fetch_url` shows the full URL, since a request can carry local data off the
machine). Prompts are serialized, so parallel workers can't interleave them. File tools
refuse paths outside the workspace. `GEMINI_CODE_AUTO_APPROVE` (`edits`,
`edits,commands` or `all`) skips the question by kind. Leave it off until you trust it.

### Permission rules

To approve or refuse things in advance, add `permissions` to `~/.gemini-code/config.json`
or to a project's `.gemini-code.json`:

```json
{
  "permissions": {
    "allow": {
      "commands": ["git status", "git diff *", "npm test", "npm run lint"],
      "writes": ["src/**", "tests/**", "*.md"],
      "hosts": ["api.github.com", "*.githubusercontent.com"]
    },
    "deny": {
      "commands": ["git push *", "rm -rf *", "Remove-Item *"],
      "writes": [".env", "secrets/"],
      "hosts": ["*.internal"]
    }
  }
}
```

- **deny** refuses without asking. It wins over allow and over `GEMINI_CODE_AUTO_APPROVE`.
- **allow** runs without asking.
- **Anything else asks as before**, with the reason on a `why it asks:` line. With no rules
  configured, every prompt is exactly as it was.

| Rules | Syntax | Covers |
| --- | --- | --- |
| `commands` | words; a final `*` matches any rest (or none); `*`/`?` inside a word are globs | `run_bash` |
| `writes` | gitignore-style globs from the project root (`.env` = any `.env`, `/build` = only the top one, `dir/` = everything in it) | `write_file`, `edit_file`, `multi_edit`, `move_file`, `copy_file`, `delete_file`, `notebook_edit`, shell redirects (`> file`) |
| `hosts` | `github.com` exactly, `*.github.com` any subdomain, `*` anything; optional `:port` | `fetch_url` and each of its redirects; deny also blocks `read_page`, `screenshot_page`, `browser_open`, `browser_do` |

**How a command is checked.** The line is split by the rules of the shell that runs it:
bash (Git Bash), PowerShell or cmd.exe. Quotes are respected, so
`git commit -m "a && b"` is one command.
- **Allow:** *every* command in the line must be allowed as written, so `git status && rm x`
  isn't approved by `"git status"`. This includes commands inside `$(...)`, backticks, `<(...)`,
  PowerShell `$(...)`/`@(...)` and script blocks, and cmd groups.
- **Deny** sees further, into what each command really runs:
  - wrappers (`sudo`, `env`, `xargs`, `timeout`, `nohup`, `find -exec`…);
  - a path to the program (`/usr/bin/git`, `git.exe`);
  - PowerShell aliases and cmd synonyms (`rm`/`del`/`ri` for `Remove-Item`);
  - commands handed to another shell (`bash -c`, `eval`, `pwsh -Command` and
    `-EncodedCommand`, `cmd /c`, `Invoke-Expression`).
- **Never auto-approved** (it asks instead): anything the splitter can't read with certainty,
  such as heredocs, unterminated quotes, a command name from a variable, `for`/`case`
  bodies, or `LD_PRELOAD=`-style assignments.

**Paths** are checked as written and through symlinks: a deny on either refuses, and allow
needs both. Windows' trailing dots and `:stream` suffixes are normalised, so `.env.` is still
`.env`. Writing `.gemini-code.json` or anything in `.git/` always asks.

**Trust.** A project's **deny** rules always apply. Its **allow** rules don't, at first.
Neither do its `autoApprove`, `shell`, `chrome`, `profile`, `GEMINI_CODE_HOME`, enterprise
link and API host/key/CORS settings, or a `.gemini-code-profile` folder in it. On the first
start, gemini-code lists them and asks whether you trust them. The answer is stored in
`~/.gemini-code/trust.json` against exactly those settings, and you're asked again when they
change. Unattended runs never trust. This is so a cloned repository can't switch the
questions off by itself.

`/permissions` shows the rules in force, where each came from, and what's held back.
`/permissions check <command | path | url>` shows the decision without running anything.
`/permissions reset` forgets the project's trust answer. Rules are read once, at startup.

**What rules can't protect against.** The splitter sees the command line, not what programs
do. An allowed `npm test` runs whatever the project's test script says. A script file
(`bash build.sh`), an alias or a shell function is opaque, and so is a program that runs
other programs from its own config (`make`, `git` hooks and aliases). An allowed `node -e`
is arbitrary code. Prefer narrow allow rules, and deny the things you never want.

Your Chrome profile (`~/.gemini-code/profile`) holds a live Google session. Treat it
like a password: never commit it, never copy it around. It's gitignored here.

## Development

```bash
./setup.sh           # clone -> on your PATH, pointing at this checkout
npm test             # 106 tests: parser, tools, loop, workers, plan, context, API
npm run test:browser # headless Chromium: launch, logged-out detection, interactive browsing
npm run test:e2e     # REAL Gemini round trip (needs open-chrome + sign-in)
npm run dev          # run from source without building
```

```
src/
  driver/     Playwright automation (selectors.ts is the DOM-coupled file)
  agent/      prompt contract, tool-call parsing, the agent loop, worker pool
  tools/      read/edit/write/find/search/git/bash/fetch/browse/remember/update_plan (+ fileState: read-before-edit)
  workspace.ts  the roots the agent may touch (project + --add-dir)
  agent/citations.ts  checks the paths a final answer cites
  context/    project tree, docs, GEMINI.md memory, plan journal
  server/     the OpenAI-compatible API
  scripts/    open-chrome, login, doctor, config subcommands
  ui/         terminal formatting
  config.ts   ~/.gemini-code/config.json and <project>/.gemini-code.json -> env
  bridge/     the agent as JSON lines over stdio, for the desktop app
  cli.ts      REPL, slash commands, orchestrator wiring
ui/           the desktop app (Python, PySide6)
```

The non-obvious failures found while building this — the ones that cost real
debugging time, several of them traps anyone automating a chat web UI will hit — are
written up in [`docs/engineering-notes.md`](docs/engineering-notes.md).

## Licence

MIT
