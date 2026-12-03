[日本語](README.ja.md)

# @yuu1111/oxc-config

Shared [Oxlint](https://oxc.rs/docs/guide/usage/linter) and [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) configuration.

## Install

```bash
bun add -D @yuu1111/oxc-config oxlint oxfmt
```

## Usage

Extend `base` in `.oxlintrc.json` and add the rule layers the project needs:

```json
{
	"$schema": "./node_modules/oxlint/configuration_schema.json",
	"extends": [
		"./node_modules/@yuu1111/oxc-config/oxlint/base.json",
		"./node_modules/@yuu1111/oxc-config/oxlint/core.json"
	]
}
```

Oxlint's `extends` resolves file paths only and rejects package specifiers, so write the path through `node_modules`.

Oxfmt imports a preset from `oxfmt.config.ts`:

```ts
import { yamlOnly } from "@yuu1111/oxc-config/oxfmt";

export default { ...yamlOnly };
```

## Presets

| Preset             | Use case                                                                         |
| ------------------ | -------------------------------------------------------------------------------- |
| `oxlint/base`      | `correctness`, `typescript/no-deprecated`, and `typescript/no-floating-promises` |
| `oxlint/core`      | 10 general-purpose rules                                                         |
| `oxlint/network`   | 2 rules for `fetch`                                                              |
| `oxlint/discord`   | 1 rule for Discord                                                               |
| `oxlint/scoped`    | Loads 2 rules that the project turns on for its own layers                       |
| `oxfmt` `base`     | Formatting aligned with the shared Biome configuration                           |
| `oxfmt` `yamlOnly` | `base` restricted to YAML so that it does not overlap with Biome                 |

Every `oxlint/*` rule lives in one JS plugin named `yuu1111`, and a preset only turns rules on.
They replace the GritQL plugins that `@yuu1111/biome-config` 2.x shipped; swap `plugins/core`, `plugins/network`, and `plugins/discord` for the preset of the same name.

### oxlint/core

| Rule                            | Severity | Default | Detects                                                                                                                       |
| ------------------------------- | -------- | ------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `no-reexports`                  | warning  | true    | Exports that only forward an existing binding (`export default value`, `export const a = b`, `export type Alias = Imported`)  |
| `no-placeholder-implementation` | error    | true    | Throwing an error that says `Not implemented`, `TODO`, or `coming soon`                                                       |
| `no-incomplete-implementation`  | warning  | true    | Catches that replace a failure with `null`, `[]`, or `{}`, and catches that only log                                          |
| `no-double-assertion`           | error    | true    | `as unknown as T`                                                                                                             |
| `no-type-safety-bypass`         | warning  | true    | `Record<string, unknown>` assertions, unchecked JSON assertions, static `Reflect.get`, and `Reflect.apply` without a receiver |
| `no-unsafe-errno-assertion`     | warning  | true    | Reading `code` through a `NodeJS.ErrnoException` assertion                                                                    |
| `no-meaningless-test`           | warning  | true    | Empty `test` and `it` callbacks                                                                                               |
| `no-tautological-assertion`     | error    | true    | `toBe`, `toEqual`, and `toStrictEqual` comparing an identifier or literal with itself                                         |
| `no-useless-abstraction`        | warning  | true    | Named single-argument arrow functions that only pass the argument on                                                          |
| `no-ternary-statement`          | warning  | true    | Ternaries used as statements, such as `flag ? enable() : disable()`                                                           |

The Biome plugins mixed errors and warnings in one rule, while Oxlint gives each rule one severity, so the error cases are separate rules here.
Suppress an intentional exception with a reason:

```ts
// oxlint-disable-next-line yuu1111/no-incomplete-implementation -- An optional cache miss is an expected fallback
cacheRequest.catch(() => null);
```

### oxlint/network

| Rule                            | Severity | Default | Detects                                                                        |
| ------------------------------- | -------- | ------- | ------------------------------------------------------------------------------ |
| `require-fetch-abort-signal`    | warning  | true    | `fetch` calls without a `signal` option                                        |
| `require-abort-timeout-cleanup` | warning  | true    | Functions that abort a `fetch` from a `setTimeout` callback but never clear it |

### oxlint/discord

| Rule                                | Severity | Default | Detects                                                                   |
| ----------------------------------- | -------- | ------- | ------------------------------------------------------------------------- |
| `no-unsafe-dynamic-discord-message` | warning  | true    | Dynamic message content sent without an explicit `allowedMentions` policy |

### oxlint/scoped

| Rule                 | Severity | Default | Detects                                                                              |
| -------------------- | -------- | ------- | ------------------------------------------------------------------------------------ |
| `no-adapter-import`  | error    | false   | Imports from a path containing `integrations/` or `adapters/`                        |
| `no-direct-response` | error    | false   | `new Response(...)`, `Response.json(...)`, and `Response.redirect(...)` in the layer |

The target layer differs per project, so the preset only loads the plugin and leaves these rules off.
Turn them on for the layer with `overrides`:

```json
{
	"extends": [
		"./node_modules/@yuu1111/oxc-config/oxlint/base.json",
		"./node_modules/@yuu1111/oxc-config/oxlint/scoped.json"
	],
	"overrides": [
		{
			"files": [
				"src/modules/authorization/**"
			],
			"rules": {
				"yuu1111/no-adapter-import": "error"
			}
		}
	]
}
```

### oxfmt

| Setting          | Value                                          |
| ---------------- | ---------------------------------------------- |
| `useTabs`        | `true`                                         |
| `singleQuote`    | `false`                                        |
| `endOfLine`      | `lf`                                           |
| `ignorePatterns` | `yamlOnly` only, excluding everything but YAML |

`yamlOnly` excludes everything with `*`, re-includes directories so they can be walked, and then re-includes `.yaml` and `.yml`.
A project that formats with Oxfmt alone uses `base` and adds its own values:

```ts
import { base } from "@yuu1111/oxc-config/oxfmt";

export default {
	...base,
	ignorePatterns: ["dist/**"],
};
```
