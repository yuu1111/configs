[English](README.md)

# @yuu1111/oxc-config

共有の [Oxlint](https://oxc.rs/docs/guide/usage/linter) と [Oxfmt](https://oxc.rs/docs/guide/usage/formatter) 設定

## Install

```bash
bun add -D @yuu1111/oxc-config oxlint oxfmt
```

## Usage

`.oxlintrc.json` で `base` をextendsし、Projectに必要なrule層を足す

```json
{
	"$schema": "./node_modules/oxlint/configuration_schema.json",
	"extends": [
		"./node_modules/@yuu1111/oxc-config/oxlint/base.json",
		"./node_modules/@yuu1111/oxc-config/oxlint/core.json"
	]
}
```

Oxlintの `extends` はpackage specifierを受け取らず、file pathだけを解決する
そのため `node_modules` 経由のpathを書く

Oxfmtは `oxfmt.config.ts` でpresetをimportする

```ts
import { yamlOnly } from "@yuu1111/oxc-config/oxfmt";

export default { ...yamlOnly };
```

## Presets

| Preset             | 用途                                                                         |
| ------------------ | ---------------------------------------------------------------------------- |
| `oxlint/base`      | `correctness`、`typescript/no-deprecated`、`typescript/no-floating-promises` |
| `oxlint/core`      | 汎用のrule 10個                                                              |
| `oxlint/network`   | `fetch` のrule 2つ                                                           |
| `oxlint/discord`   | Discordのrule 1つ                                                            |
| `oxlint/scoped`    | Project側で対象層を選ぶrule 2つを読み込むだけ                                |
| `oxfmt` `base`     | Biomeの共有設定と揃えた書式                                                  |
| `oxfmt` `yamlOnly` | `base` の対象をYAMLだけにし、Biomeと対象を分ける                             |

`oxlint/*` のruleはすべて1つのJS plugin `yuu1111` に入り、presetはそのruleを有効にするだけになる
`@yuu1111/biome-config` 2.xがGritQLのpluginとして配っていたruleを移したもので、2.xの `plugins/core`、`plugins/network`、`plugins/discord` はそれぞれ同名のpresetへ置き換える

### oxlint/core

| Rule                            | 重大度  | Default | 検出対象                                                                                                            |
| ------------------------------- | ------- | ------- | ------------------------------------------------------------------------------------------------------------------- |
| `no-reexports`                  | warning | true    | 既存bindingを転送するだけのexport（`export default value`、`export const a = b`、`export type Alias = Imported`）   |
| `no-placeholder-implementation` | error   | true    | `Not implemented`、`TODO`、`coming soon` を含むerrorのthrow                                                         |
| `no-incomplete-implementation`  | warning | true    | `null`・`[]`・`{}` へ置き換えるcatch、logだけのcatch                                                                |
| `no-double-assertion`           | error   | true    | `as unknown as T`                                                                                                   |
| `no-type-safety-bypass`         | warning | true    | `Record<string, unknown>` のassertion、未検証のJSON assertion、静的な `Reflect.get`、receiver無しの `Reflect.apply` |
| `no-unsafe-errno-assertion`     | warning | true    | `NodeJS.ErrnoException` のassertion経由で `code` を読むコード                                                       |
| `no-meaningless-test`           | warning | true    | 空の `test`・`it` callback                                                                                          |
| `no-tautological-assertion`     | error   | true    | identifierやliteralを自分自身と比較する `toBe`・`toEqual`・`toStrictEqual`                                          |
| `no-useless-abstraction`        | warning | true    | 同じ引数を別の関数へ渡すだけの名前付き単一引数arrow function                                                        |
| `no-ternary-statement`          | warning | true    | `flag ? enable() : disable()` のような文としてのternary                                                             |

Biomeのpluginは1つのruleにerrorとwarningを混ぜていたが、Oxlintはruleごとに重大度を1つ持つため、errorの検出を別のruleへ分けた
意図的な例外は理由を添えて抑制する

```ts
// oxlint-disable-next-line yuu1111/no-incomplete-implementation -- An optional cache miss is an expected fallback
cacheRequest.catch(() => null);
```

### oxlint/network

| Rule                            | 重大度  | Default | 検出対象                                                                  |
| ------------------------------- | ------- | ------- | ------------------------------------------------------------------------- |
| `require-fetch-abort-signal`    | warning | true    | `signal` optionを省いた `fetch` 呼び出し                                  |
| `require-abort-timeout-cleanup` | warning | true    | `setTimeout` callbackで `fetch` をabortしながらそのtimerをclearしない関数 |

### oxlint/discord

| Rule                                | 重大度  | Default | 検出対象                                                     |
| ----------------------------------- | ------- | ------- | ------------------------------------------------------------ |
| `no-unsafe-dynamic-discord-message` | warning | true    | 明示的な `allowedMentions` policy無しで送る動的なmessage内容 |

### oxlint/scoped

| Rule                 | 重大度 | Default | 検出対象                                                                       |
| -------------------- | ------ | ------- | ------------------------------------------------------------------------------ |
| `no-adapter-import`  | error  | false   | `integrations/` か `adapters/` を含むpathのimport                              |
| `no-direct-response` | error  | false   | 対象層での `new Response(...)`、`Response.json(...)`、`Response.redirect(...)` |

対象層はProjectごとに違うため、presetはpluginを読み込むだけでruleを有効にしない
`overrides` で対象層を選んで有効にする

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

| Setting          | 値                                        |
| ---------------- | ----------------------------------------- |
| `useTabs`        | `true`                                    |
| `singleQuote`    | `false`                                   |
| `endOfLine`      | `lf`                                      |
| `ignorePatterns` | `yamlOnly` だけ、YAML以外をすべて除外する |

`yamlOnly` は `*` で一度除外し、directoryを辿れるように戻したうえで `.yaml` と `.yml` だけを対象へ戻す
Oxfmtだけでformatする場合は `base` を使い、Projectの値を足す

```ts
import { base } from "@yuu1111/oxc-config/oxfmt";

export default {
	...base,
	ignorePatterns: ["dist/**"],
};
```
