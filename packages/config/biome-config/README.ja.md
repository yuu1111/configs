[English](README.md)

# @yuu1111/biome-config

共有の [Biome](https://biomejs.dev/) 設定

## Install

```bash
bun add -D @yuu1111/biome-config
```

## Usage

`biome` をextendsし、CSSを持つProjectは `react` をextendsする

```json
{
	"$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
	"extends": [
		"@yuu1111/biome-config/biome"
	]
}
```

GritQLのpluginとして配っていた自作ruleは、OxlintのJS pluginとして [`@yuu1111/oxc-config`](../oxc-config/README.ja.md) に移した
GritQLのpluginはBiomeのlintを約2倍遅くしていたが、Oxlintでは同じ検査が1秒未満で終わる

## Presets

| Preset  | 用途                          |
| ------- | ----------------------------- |
| `biome` | formatter、lint rule、VCS連携 |
| `react` | `biome` にCSSとTailwindを足す |

### biome

| Setting                                                 | 値                         |
| ------------------------------------------------------- | -------------------------- |
| `vcs`                                                   | git、`useIgnoreFile`       |
| `formatter`                                             | 有効、`indentStyle: "tab"` |
| `javascript.formatter.quoteStyle`                       | `double`                   |
| `json.formatter.expand`                                 | `always`                   |
| `markdown.formatter.enabled`                            | `true`                     |
| `assist.source.organizeImports`                         | `on`                       |
| `linter.rules.preset`                                   | `recommended`              |
| `nursery.noFloatingPromises`                            | `off`                      |
| `style.useImportsFirst`                                 | `error`                    |
| `performance.noBarrelFile`、`performance.noReExportAll` | `error`                    |
| `complexity.noExcessiveCognitiveComplexity`             | `warn`                     |
| `style.noExportedImports`                               | `error`                    |
| `style.useSingleVarDeclarator`                          | `error`                    |
| `style.noNestedTernary`、`style.useErrorCause`          | `warn`                     |
| `suspicious.noEmptyBlockStatements`                     | `warn`                     |

`nursery.noFloatingPromises` は型情報を使い、Biomeのlintの時間の大半を占める
同じ検出は [`@yuu1111/oxc-config`](../oxc-config/README.ja.md) の `oxlint/base` が `typescript/no-floating-promises` としてerrorで行うため、Biome側では切る

```json
{
	"$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
	"extends": [
		"@yuu1111/biome-config/biome"
	]
}
```

### react

CSSのformatterとlinterを足し、Tailwind directiveを有効にする

```json
{
	"$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
	"extends": [
		"@yuu1111/biome-config/react"
	]
}
```
