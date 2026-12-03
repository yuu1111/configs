[日本語](README.ja.md)

# @yuu1111/biome-config

Shared [Biome](https://biomejs.dev/) configuration.

## Install

```bash
bun add -D @yuu1111/biome-config
```

## Usage

Extend `biome`, or `react` for a project with CSS:

```json
{
	"$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
	"extends": [
		"@yuu1111/biome-config/biome"
	]
}
```

The custom rules that used to ship as GritQL plugins live in [`@yuu1111/oxc-config`](../oxc-config/README.md) as an Oxlint JS plugin.
GritQL plugins made the Biome lint about twice as slow, and Oxlint runs the same checks in well under a second.

## Presets

| Preset  | Use case                                   |
| ------- | ------------------------------------------ |
| `biome` | Formatter, lint rules, and VCS integration |
| `react` | `biome` plus CSS and Tailwind              |

### biome

| Setting                                                 | Value                         |
| ------------------------------------------------------- | ----------------------------- |
| `vcs`                                                   | git, `useIgnoreFile`          |
| `formatter`                                             | enabled, `indentStyle: "tab"` |
| `javascript.formatter.quoteStyle`                       | `double`                      |
| `json.formatter.expand`                                 | `always`                      |
| `markdown.formatter.enabled`                            | `true`                        |
| `assist.source.organizeImports`                         | `on`                          |
| `linter.rules.preset`                                   | `recommended`                 |
| `nursery.noFloatingPromises`                            | `off`                         |
| `style.useImportsFirst`                                 | `error`                       |
| `performance.noBarrelFile`, `performance.noReExportAll` | `error`                       |
| `complexity.noExcessiveCognitiveComplexity`             | `warn`                        |
| `style.noExportedImports`                               | `error`                       |
| `style.useSingleVarDeclarator`                          | `error`                       |
| `style.noNestedTernary`, `style.useErrorCause`          | `warn`                        |
| `suspicious.noEmptyBlockStatements`                     | `warn`                        |

`nursery.noFloatingPromises` uses type information and takes most of the Biome lint time.
The `oxlint/base` preset of [`@yuu1111/oxc-config`](../oxc-config/README.md) reports the same problem as an error through `typescript/no-floating-promises`, so Biome leaves it off.

```json
{
	"$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
	"extends": [
		"@yuu1111/biome-config/biome"
	]
}
```

### react

Adds the CSS formatter and linter, with the Tailwind directives enabled.

```json
{
	"$schema": "./node_modules/@biomejs/biome/configuration_schema.json",
	"extends": [
		"@yuu1111/biome-config/react"
	]
}
```
