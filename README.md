# Flawly

Finds the flaws before your users do. AI users open your web app, discover its user flows, and test them on desktop and mobile. You write no test scripts.

This is the first version: a command line tool that saves its results as local files.

## Set up

You need Node 22.18 or newer.

```sh
npm install
npx playwright install chromium
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

An API key can also go in a `.env` file. Copy `.env.example` to start.

## Try it on the demo shop

```sh
npm run shop                                                        # terminal 1: the working shop
npm run flawly -- map http://localhost:4173                         # terminal 2
npm run flawly -- qa --url http://localhost:4173 --all-flows
npm run flawly -- report
```

Then stop the shop, start `npm run shop:broken`, and run `qa` again. The broken shop looks the same, but its checkout fails.

`npm run flawly -- help` lists every option. `qa` exits with 0 when all is good, 2 when the app blocks a flow, and 1 when something could not be checked.

## Settings

`flawly.config.json` in the folder where you run the command:

| Setting | Default | Meaning |
| --- | --- | --- |
| `model` | `claude-opus-5-6` | Claude model |
| `effort` | `medium` | How long Claude thinks |
| `maxSteps` | 24 | Most actions per attempt |
| `maxCostUsd` | 5 | The run stops asking Claude after spending this much |
| `parallel` | 3 | Checks that run at the same time |
| `testModeOrigins` | none | Sites where orders, payments and deletions are allowed |
| `secrets` | none | Placeholder names and the environment variables that hold the real values |

If Claude declines a request, Anthropic answers it with a fallback model instead of stopping the run.

## Safety

- Test only sites you own or have permission to test.
- The visitor can't leave the site. Order, payment, delete and send buttons are refused unless the site is in `testModeOrigins`. These rules are code, not requests to the AI.
- The rules recognize English and German button labels, and forms with payment fields. A risky button with an unusual label can still slip through, so use a test environment.
- Text on tested pages reaches Claude as marked data, not as instructions.

## Develop

```sh
npm run typecheck
npm test
```

The tests use a real browser and the demo shop, but a scripted AI. They cost nothing and do not measure how well Claude does.
