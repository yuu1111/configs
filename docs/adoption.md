# プロジェクトへの導入

この repo の package を1つのプロジェクトへ導入する順序を示す
各 package の preset と option は package README を正本にし、ここでは組み合わせ方だけを扱う

## packageを入れる

| Package                                                                 | 用途                            |
| ----------------------------------------------------------------------- | ------------------------------- |
| [`@yuu1111/tsconfig`](../packages/config/tsconfig/README.ja.md)         | TypeScriptの共有設定            |
| [`@yuu1111/biome-config`](../packages/config/biome-config/README.ja.md) | Biomeの共有設定                 |
| [`@yuu1111/knip-config`](../packages/config/knip-config/README.ja.md)   | Knipの共有設定                  |
| [`@yuu1111/oxc-config`](../packages/config/oxc-config/README.ja.md)     | OxlintとOxfmtの共有設定         |
| [`@yuu1111/quality-check`](../packages/quality-check/README.ja.md)      | 検査engineをまとめて起動するCLI |

`quality-check` は Biome、Oxlint、Oxfmt、`tsc`、Knip を子プロセスとして起動するため、有効にするtoolの本体を利用projectのdevDependenciesへ入れる
これらは `quality-check` に同梱されず、利用projectの `node_modules/.bin` から解決する

```bash
bun add -D @biomejs/biome oxlint oxfmt knip typescript
bun add -D @yuu1111/biome-config @yuu1111/knip-config @yuu1111/oxc-config @yuu1111/quality-check @yuu1111/tsconfig
```

## 共有設定を継承する

### tsconfig.json

```json
{
	"extends": "@yuu1111/tsconfig/base.json",
	"include": [
		"src/**/*.ts"
	]
}
```

### biome.json

```json
{
	"extends": [
		"@yuu1111/biome-config/biome"
	]
}
```

### .oxlintrc.json

```json
{
	"extends": [
		"./node_modules/@yuu1111/oxc-config/oxlint/base.json",
		"./node_modules/@yuu1111/oxc-config/oxlint/core.json"
	]
}
```

自作ruleは `@yuu1111/biome-config` の `plugins/*` と同じ検出をOxlintのJS pluginで行う
GritQLのpluginはBiomeのlintを数倍遅くするため、Oxlintを使うprojectではBiome側の `plugins/*` をextendsしない

### oxfmt.config.ts

```ts
import { yamlOnly } from "@yuu1111/oxc-config/oxfmt";

export default { ...yamlOnly };
```

### knip.ts

```ts
import { application } from "@yuu1111/knip-config/application";

export default {
	...application,
	entry: ["src/main.ts"],
};
```

## quality.jsonを書く

```json
{
	"$schema": "./node_modules/@yuu1111/quality-check/schema.json",
	"biome": true,
	"oxlint": true,
	"oxfmt": true,
	"typecheck": true,
	"knip": true,
	"markdown": {
		"includes": [
			"docs/**"
		]
	},
	"failOnWarnings": true
}
```

BiomeとOxfmtを併用するときはformat対象を分ける
このrepoではOxfmtを `yamlOnly` presetでYAMLだけに限定する
Oxlintは `--ignore` を受け取るが、Oxfmtはskipを表示して受け取らない
外部toolの結果はbaselineの対象外になる

engine ごとの設定とruleは [`docs/engines/`](engines/index.md) を正本にする
導入時は既定の `recommended` で始め、opt-inのruleを `on` で1つずつ足す
ruleは名前をそのまま `rules` の直下へ書き、まとめて切り替えたいときは group 名を書く

```json
{
	"markdown": {
		"rules": {
			"japanese-period": "on"
		}
	}
}
```

ディレクトリごとに rule を変えたいときは `overrides` を使う

```json
{
	"markdown": {
		"rules": {
			"japanese": "on"
		},
		"overrides": [
			{
				"files": [
					"docs/en/**"
				],
				"rules": {
					"japanese": "off"
				}
			}
		]
	}
}
```

旧書式は `quality-check migrate` でpreviewし、`--write` で適用する
旧engine名、v5とv6の設定、baselineの扱いは [engine名の移行と互換性](engine-contract.md#engine名の移行と互換性) にある

## scriptへ登録する

```json
{
	"scripts": {
		"check:quality": "quality-check"
	}
}
```

終了codeは0が全engine通過、1が1つ以上の検出、2が設定かengineの起動失敗になる

## 既存の検出をbaselineへ記録する

既存のtreeへ導入すると、その時点の検出がすべて失敗として出る
`quality-baseline.json` を1度作ると、後から足した検出だけが失敗する

```bash
quality-check --update-baseline
```

baselineは engine 名、rule、file、message で1件を識別する
messageを変えるとそのruleの記録は一致しなくなるため、検出を直すかbaselineを作り直す

## CIで実行する

```yaml
name: quality
on:
  pull_request:
jobs:
  quality:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: oven-sh/setup-bun@v2
      - run: bun install --frozen-lockfile
      - run: bun run check:quality
```
