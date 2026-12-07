import type { EngineReport, ReportFinding } from "./report";
import type { SourceSet } from "./source/set";

/**
 * 統合runnerがengineへ渡すrule選択
 */
export interface RuleSelection {
	disable: string[];
	enable: string[];
	error: string[];
	warn: string[];
	options?: Record<string, Record<string, string>>;
}

/**
 * rule選択で指定した重大度を検出へ反映する
 *
 * @param findings - 重大度を変更する検出
 * @param rules - ruleごとの選択
 * @returns 指定した重大度を反映した検出
 */
export function applyRuleSeverities(
	findings: readonly ReportFinding[],
	rules: RuleSelection,
): ReportFinding[] {
	return findings.map((finding) => {
		if (rules.error.includes(finding.rule)) {
			return { ...finding, severity: "error" };
		}
		if (rules.warn.includes(finding.rule)) {
			return { ...finding, severity: "warning" };
		}
		return finding;
	});
}

/**
 * in-processで起動するengineへ渡す条件
 */
export interface FindingEngineContext {
	cwd: string;
	includes: string[];
	rules: RuleSelection;
	sources: SourceSet;
	targets: string[];
}

/**
 * in-processで起動するengine 検出のJSONを介さず報告を直接返す
 */
export type FindingEngine = (context: FindingEngineContext) => EngineReport;
