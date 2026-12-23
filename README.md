# Flawly

Finds the flaws before your users do. AI users open your web app, discover its user flows, and test them on desktop and mobile. You write no test scripts.

This is the first version: a web app and a command line tool that run on your computer and share the same local files.

## Show the demo

You need Node 22.18 or newer. The demo costs nothing and needs no account.

```sh
npm install
npm run demo
```

This builds the app, starts it with a sample tea shop, and opens http://localhost:4100. The first start also downloads the test browser. Then:

1. Press **Find its flows** and watch the shop being explored.
2. Press **Run 8 checks**. The report shows a checkout that fails without a message, and a search button that can't be tapped on phones.
3. Switch a bug off under **Sample shop controls**, as if a developer had fixed it, and test again. The report says what is fixed.
4. **Reset the demo** puts everything back before the next meeting.

In the sample shop, a scripted demo AI makes the decisions, and every screen says so. The browser, the clicks and the errors are real. To test your own app, or to let Claude decide in the sample shop, connect Claude first (see below).

If port 4100 is taken, the next free one is used and printed. `--port` and `--shop-port` choose them yourself: `npm run demo -- --port 4101`. `npm run demo:record` and `npm run demo:share` make a version of the demo without a server, as plain files in `apps/web/share-dist`. `npm run demo:share -- --claude-runs <folder>` adds a report by the real Claude, from the newest run in that `.flawly` folder.

The app only answers this computer. It has no sign-in, so don't put it on a public server.

## Use the command line

```sh
npm install
npx playwright install chromium
```

Choose how to reach Claude, with `claudeAccess` in `flawly.config.json`:

- **`"plan"`** uses your own Claude plan through [Claude Code](https://code.claude.com/docs). Sign in once with `claude` and `/login`. If the `claude` command is not on your PATH, set `CLAUDE_COMMAND` in `.env` to its full path. There is no charge per request, but it counts toward your plan's usage limits. The run stops when it sees paid extra usage, but it can only see that after a request was sent. Turn extra usage off in your Claude settings to rule it out. This is for your own local use only. Anthropic does not allow products to offer claude.ai logins to their customers. The config in this repository uses it.
- **`"api"`** is the default and is billed per request. Run `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`. An API key can also go in a `.env` file. Copy `.env.example` to start.

## Try it on the demo shop

```sh
npm run shop                                                        # terminal 1: the working shop
npm run flawly -- map http://localhost:4173                         # terminal 2
npm run flawly -- qa --url http://localhost:4173 --all-flows
npm run flawly -- report
```

Then stop the shop, start `npm run shop:broken`, and run `qa` again. The broken shop looks the same, but its checkout fails.

`npm run flawly -- help` lists every option. `qa` exits with 0 when all is good, 2 when the app blocks a flow, and 1 when something could not be checked or was flaky.

## How a check is decided

The first run of a flow is done by an AI visitor, and a separate AI judge decides from the evidence whether it worked. When it did, the steps are saved with a short print of each page. Later runs repeat the steps without AI. If every page shows the same as before, the check passes. If anything differs, even one price, the judge looks again. After you edit a flow, its saved steps no longer count.

Mapping does not sign in, so pages behind a login are not found yet. Add such flows to `flows.json` by hand.

## Settings

`flawly.config.json` in the folder where you run the command:

| Setting | Default | Meaning |
| --- | --- | --- |
| `claudeAccess` | `api` | `api` or `plan`, see above |
| `model` | `claude-opus-5-6` | Claude model |
| `effort` | `medium` | How long Claude thinks |
| `maxSteps` | 24 | Most actions per attempt |
| `maxCostUsd` | 5 | The run stops asking Claude after using this much at API prices |
| `parallel` | 3 | Checks that run at the same time |
| `testModeOrigins` | none | Sites where orders, payments and deletions are allowed |
| `secrets` | none | Placeholder names and the environment variables that hold the real values |

With `api`, if Claude declines a request, Anthropic answers it with a fallback model instead of stopping the run.

## Safety

- Test only sites you own or have permission to test.
- The visitor can't leave the site. Order, payment, delete and send buttons are refused unless the site is in `testModeOrigins`. These rules are code, not requests to the AI.
- The rules recognize English and German button labels, and forms with payment fields. A risky button with an unusual label can still slip through, so use a test environment.
- Secrets are typed for you and never reach Claude, the logs or the saved text. Fields with a secret or a card number show dots in pictures and videos. If a page prints a secret somewhere else, a picture can still show it, so use test accounts.
- Text on tested pages reaches Claude as marked data, not as instructions.

## Develop

```sh
npm run typecheck
npm test
```

The tests use a real browser and the demo shop, but a scripted AI. They cost nothing and do not measure how well Claude does.
