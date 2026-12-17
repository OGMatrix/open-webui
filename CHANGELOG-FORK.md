# Changelog — fork

Changes made in this fork, on top of Open WebUI. Upstream's own changelog is
in [CHANGELOG.md](CHANGELOG.md) and is left untouched, so the two never have
to be untangled from each other.

Each entry names the upstream version it was built on. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions are the
upstream version plus a fork counter, so `0.11.3-ogm.2` is the second release
cut from upstream 0.11.3.

Releases are produced by the `Fork · Release` workflow, which writes this file.

<!-- fork-release: new entries are inserted directly below this line -->

## [0.14.1-ogm.1] - 2026-12-17

Built on Open WebUI `0.14.1` (`upstream/dev` at `3a24d6a16`), fork commit `a5699ba35`.

Upstream: 103 commit(s) merged from open-webui/open-webui, 0.14.0 to 0.14.1.

### Fixed

- **i18n:** restore translations the upstream merge left empty (63c029e50)
- **structuredOutput:** scope the resource declarations where they are used (a5699ba35)

### Changed

- The chat reports on its own context, server, and state (e20ff5b2c)
## [0.14.0-ogm.1] - 2026-12-15

Built on Open WebUI `0.14.0` (`upstream/dev` at `43d750e34`), fork commit `222feccdb`.

Upstream: 3403 commit(s) merged from open-webui/open-webui, 0.11.4 to 0.14.0.

### Fixed

- The model selector opens again (2334b6e94)
- **migrations:** repair reparented head so existing installs apply upstream migrations (946aae1cc)

### Changed

- Context compaction honours its own config semantics (0cf6dc09b)
- Voluntary two-factor on upstream's MFA rails (a0d5af220)
- The note tools the prompts name are the ones that exist (d7dba814c)
- Tool rows say what the call was, and what an edit changed (3626f88a8)
- The flat layout shows what the folded one learned (4cf59cd18)
- Folded steps keep what top-level steps keep, and a table exports code as code (a37ec63ab)
- The files tab browses MCP filesystem servers again (9c7d385a1)
- Search marks the setting it found, and the chip row keeps fitting (222feccdb)
## [0.11.4-ogm.1] - 2026-09-24

Built on Open WebUI `0.11.4` (`upstream/dev` at `bbfa876af`), fork commit `7a6c67f49`.

Upstream: 237 commit(s) merged from open-webui/open-webui, 0.11.3 to 0.11.4.

### Added

- Let an answer hand the reader a file to download (0167e7a2a)

### Fixed

- The interface permission covers the fork's own settings too (aeff9c593)
- **i18n:** put back the settings translations the last sync dropped (85041ceff)
- Make the branch answer and build again after the last sync (1cd709f4f)
## [0.11.3-ogm.10] - 2026-09-11

Built on Open WebUI `0.11.3` (`upstream/dev` at `7aaa4a692`), fork commit `3f06218af`.

Upstream: 35 commit(s) merged from open-webui/open-webui, still 0.11.3.

### Added

- The composer row fits itself instead of scrolling sideways (5c5273c66)
- Lay an answer's steps out one below another, and fold bursts of tool calls (f0a9e5461)

### Fixed

- Keep the thinking effort chosen on an empty chat (f6c450bd4)
- A chat born from its first message keeps what it was sent with (57e049de0)
- **i18n:** restore 647 translations two upstream syncs left empty (d49b2ff81)
## [0.11.3-ogm.9] - 2026-09-08

Built on Open WebUI `0.11.3` (`upstream/dev` at `ba34bee2d`), fork commit `03b627c16`.

Upstream: 18 commit(s) merged from open-webui/open-webui, still 0.11.3.

### Added

- Let a conversation remember which tools it was using (73cddbce4)
- Presets, one switch for a whole list, and a word before you send (0010a2de3)

### Fixed

- Stop the context gauge being squeezed into a column (61b5d04aa)
## [0.11.3-ogm.8] - 2026-09-07

Built on Open WebUI `0.11.3` (`upstream/dev` at `57acc2b68`), fork commit `1e173188d`.

Upstream: 41 commit(s) merged from open-webui/open-webui, still 0.11.3.

### Added

- Make a long answer comfortable to read (921f3eb10)

### Fixed

- Follow the answer from a signal that actually fires (877a161e9)
## [0.11.3-ogm.7] - 2026-09-05

Built on Open WebUI `0.11.3` (`upstream/dev` at `85b11a4f3`), fork commit `5162ca7aa`.

### Added

- Open an answer as a document beside the chat (775ce4fb7)

### Fixed

- The composer row was unusable on a phone (60b0c9a17)
- Five things that were wrong on screen (6ff46bd5a)
- Follow the answer, pad the table, keep the document (5162ca7aa)
## [0.11.3-ogm.6] - 2026-09-05

Built on Open WebUI `0.11.3` (`upstream/dev` at `85b11a4f3`), fork commit `754519ea5`.

Upstream: 3 commit(s) merged from open-webui/open-webui, still 0.11.3.

### Added

- Sort the composer toolbar into openers and state (437265203)
- Find in conversation (2fd068bc8)
- Move between turns, and show the shape of the conversation (d7f2c13eb)
- Browse a filesystem MCP server from the chat (0d3dc8b31)

### Fixed

- One jump-to-latest button, that actually re-attaches (14049dcaa)
- Reach without a mouse what was only revealed by one (202f9327b)
- A button inside a button, and two leftover logs (0a043af5d)

### Changed

- Make the context ring readable, and put the number on it (1f2c3adbb)
## [0.11.3-ogm.5] - 2026-09-05

Built on Open WebUI `0.11.3` (`upstream/dev` at `8652227ea`), fork commit `6d74f53fc`.

Upstream: 11 commit(s) merged from open-webui/open-webui, still 0.11.3.

### Fixed

- Compact a chat that has already been compacted once (423285862)
- Say the microphone was never asked for, instead of refused (2710634d0)

### Changed

- Stop tables crushing their own columns (2f5cec08d)
## [0.11.3-ogm.4] - 2026-09-04

Built on Open WebUI `0.11.3` (`upstream/dev` at `bd0b3875b`), fork commit `50ed2900f`.

Upstream: 10 commit(s) merged from open-webui/open-webui, still 0.11.3.

### Added

- Show compaction where it happens, and say when it is coming (163c1fb66)
- Fold an agentic turn back into something readable (bcd3a9c7d)

### Changed

- Read a tool-call group's tokens once instead of nine times (d1b7dcc05)
## [0.11.3-ogm.3] - 2026-09-04

Built on Open WebUI `0.11.3` (`upstream/dev` at `18a48cffb`), fork commit `5e494c37c`.

Upstream: 19 commit(s) merged from open-webui/open-webui, still 0.11.3.

### Added

- Compact a chat before it stops fitting, not after (6a163509a)
- Say what compaction cost, and stop the build misnaming itself (4ed7115fa)
- Pre token usage in context window (df9434b15)
## [0.11.3-ogm.2] - 2026-09-03

Built on Open WebUI `0.11.3` (`upstream/dev` at `0cf48a04c`), fork commit `62279696f`.

### Added

- Say which model is warm, and where it comes from, before opening anything (1f88045b4)
- Let this fork say which build it is, without touching upstream's (a239ba7a9)
- Stop feeding a model its own thinking back, when asked (bb9c92fff)
- Find the warm models without hunting for them (66f177d47)
- A second factor, and a way back in without it (5aa231838)
- Turn the second factor on, and be asked for it (b69a5c619)
- Say what a tool was asked, instead of showing its JSON (62279696f)

### Fixed

- Stop the frame lurching every time the pace is remeasured (349b0f1b6)
- Make the phase correction actually run, and give opacity its ease back (c6f362532)
- Measure the pace once, and then let the frame be still (4d89a79b7)
- Put back what a background tab misses, and stop printing code at people (26698852c)
- Stop one malformed tool call from taking the whole answer with it (7d83eb482)
## [0.11.3-ogm.1] - 2026-09-02

Built on Open WebUI `0.11.3` (`upstream/dev` at `0cf48a04c`), fork commit `fc295704f`.

### Added

- Show live token count, speed and elapsed time under each response (2412cf345)
- Show a placeholder while a chat title is generated, then reveal it (63d51cc5d)
- Pick the thinking effort per model from the chat input (f2c224633)
- Read thinking support from the provider instead of only guessing from the model name (aeda0a162)
- Trust a gateway's advertised parameters for thinking support (143840043)
- Ask llama.cpp what the loaded model can do (9f0342555)
- Show context window usage and token totals in the message input (37b116230)
- Put the context indicator in the input bar instead of behind a slash command (4052bde0c)
- Derive the context window from the model so the usage bar has a scale (003aa99f8)
- Show prefill progress and estimated time while the prompt is read (43d1d888e)
- Chart the decode rate across a chat's turns (b3f726d3f)
- Estimate what a chat cost where the provider publishes prices (66c8ae3f2)
- Load a model straight from the model picker (dbbc97d70)
- Warn before a message would overflow the context window (db973d9eb)
- Use the effort levels a gateway states for a model (944cd050a)
- Render bare LaTeX environments such as align and cases (2437c2034)
- Let models check a diagram before it reaches the chat (d937df2ac)
- Make tables, prose and diagrams worth looking at (2ef276afc)
- Let the model ask a real question, not just pick one of three (08438c844)
- Tell model names apart when they are nearly the same (235cafea7)
- Land settings search on the setting, and tie each row together (d9a956360)
- Make each integration row say what it is and whether it is on (3affd6a46)
- Put family headings in the model list (a86aae9df)
- Recognise Hermes Agent, and show the tools it is running (a2c096e7a)
- Say what a Hermes server brings while you connect it (d7d10104d)
- Offer the thinking levels a model itself accepts (170c10c2c)
- Start a new chat on the thinking level that will actually be used (f0a898c64)
- Let the input frame show how fast the model is answering (b48cf554a)
- Light the input from the inside, with grain over it (8c2650c15)
- Let the frame show what is happening, not just that something is (326bff4b9)
- Choose the input animation by watching it, not by reading its name (3ffd283eb)
- Fit the designer into the page, and give the frame a way in and out (66071db6a)
- Let the light leave the box, in step with the edge (8144b16a8)

### Fixed

- Break the calendar import cycle that stops the backend booting (75bb9fa21)
- Make the title placeholder shimmer visible and reveal the generated title, not the stand-in (033b47a08)
- Make the title placeholder shimmer loop seamlessly (4d245383e)
- Give the thinking effort dropdown an opaque surface (8e1b3f79b)
- Match the app's menu style, and toggle thinking where a model only has on and off (8d20cce37)
- Size the context ring like the icons beside it (93065ae55)
- Read the context size from a llama.cpp router's model arguments (4307132b5)
- Drop the redundant caret and refresh context figures while streaming (336f94b85)
- One ask_user, and a diagram check that asks the parser (cd6377cf3)
- Do not forget what a model said, and do not load one to ask (b3e49dc62)
- Show the animation on an ordinary answer, not just a merged one (9a4d520f5)
- **ci:** let a dry run mean it, and leave live alone (cd2041d83)
- **ci:** tell the truth when a sync pull request cannot be opened (0384d7a8e)
- **ci:** stop claiming a pull request that was refused (d659cfb5a)
- **ci:** a boolean input is not a boolean, and a skip is not a success (6dd583bb8)
- **ci:** decide in a shell what an expression kept getting wrong (fc295704f)

### Changed

- Stop re-dialling MCP servers on every message (21b32cd9f)

### Internal

- Add a script to keep the live branch in sync with upstream dev (fda24fb76)
- Release this fork, and keep it current with upstream (7a757d1c4)
