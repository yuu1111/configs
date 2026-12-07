import type { EngineName } from "../engines/catalog";
import type { RuleSelection } from "../engines/contract";

/**
 * rule1つ分の状態 offで無効 onでengineの既定 warnとerrorで重大度を変更する
 */
export type RuleState = "off" | "on" | "warn" | "error";

/**
 * engineへ渡す起動条件
 */
export interface EngineOptions {
	args: string[];
}

/**
 * 型検査へ渡す起動条件
 */
export interface TypecheckOptions extends EngineOptions {
	tool: "tsc" | "bun";
	projects: string[];
}

/**
 * ruleへの操作 presetは全ruleを一括で設定し stateは指定したruleの状態を変え optionsはruleごとのoptionを重ねる
 */
export type RuleOp =
	| { kind: "preset"; value: "all" | "none" | "recommended" }
	| { kind: "state"; rules: string[]; state: RuleState }
	| { kind: "options"; options: Record<string, string>; rule: string };

/**
 * file globで選んだfileだけへ重ねるrule設定
 */
export interface RuleOverride {
	files: string[];
	ops: RuleOp[];
}

/**
 * 検出engineへ渡す起動条件 検出engineはin-processで走るため追加の引数は持たない
 */
export interface RuleEngineOptions {
	includes: string[];
	ops: RuleOp[];
	overrides: RuleOverride[];
	rules: RuleSelection;
}

/**
 * engine名ごとの起動条件
 */
export interface EngineConfigMap {
	biome: EngineOptions;
	oxlint: EngineOptions;
	oxfmt: EngineOptions;
	typecheck: TypecheckOptions;
	knip: EngineOptions;
	code: RuleEngineOptions;
	comment: RuleEngineOptions;
	markdown: RuleEngineOptions;
	tsdoc: RuleEngineOptions;
}

/**
 * quality.jsonが表す統合検査の設定
 */
export interface QualityConfig {
	engines: Partial<Record<EngineName, boolean>>;
	config: Partial<EngineConfigMap>;
	failOnWarnings: boolean;
	baseline: string | false;
}
