import { relative } from "node:path";
import { normalizePath } from "../../utils/files";
import { compareFindings } from "../findings";
import { type ParsedSource, parseSource } from "../source/parse";
import type { SourceSet } from "../source/set";
import { collectSource } from "./parse";
import {
	FILE_EXTENSIONS,
	type OptInRuleId,
	type RuleId,
	type RuleScopes,
} from "./rule-ids";
import { classifyDeclaration, type Finding, orphanFinding } from "./rules";

/**
 * 検査するTypeScriptの拡張子
 */
export const TYPESCRIPT_EXTENSIONS: ReadonlySet<string> = new Set(
	FILE_EXTENSIONS,
);

/**
 * 構文解析したsourceの宣言からTSDoc違反を検出する 解析できなかったfileは対象外にする
 *
 * @param parsed - 構文解析の結果 構文エラーのあるfileはnull
 * @param source - 解析したsource文字列
 * @param file - 指摘に載せるfileのpath
 * @param enabled - 実行するopt-in ruleの識別子一覧
 * @param disabled - 追加で無効にするruleの一覧
 * @param scopes - ruleごとの検査する宣言の広さ
 * @returns 検出したTSDoc違反
 */
export function scanParsed(
	parsed: ParsedSource | null,
	source: string,
	file: string,
	enabled: readonly OptInRuleId[] = [],
	disabled: readonly RuleId[] = [],
	scopes: RuleScopes = {},
): Finding[] {
	if (parsed === null) {
		return [];
	}
	const { declarations, orphans } = collectSource(parsed, source);
	return [
		...declarations.flatMap((declaration) =>
			classifyDeclaration(declaration, file, source, enabled, scopes),
		),
		...orphans.map((comment) => orphanFinding(comment, file)),
	].filter((finding) => !disabled.includes(finding.rule));
}

/**
 * source文字列の宣言を解析してTSDoc違反を検出する
 *
 * @param source - 解析するsource文字列
 * @param file - 指摘に載せるfileのpath 拡張子から文法を決める
 * @param enabled - 実行するopt-in ruleの識別子一覧
 * @param disabled - 追加で無効にするruleの一覧
 * @param scopes - ruleごとの検査する宣言の広さ
 * @returns 検出したTSDoc違反
 */
export function scanSource(
	source: string,
	file: string,
	enabled: readonly OptInRuleId[] = [],
	disabled: readonly RuleId[] = [],
	scopes: RuleScopes = {},
): Finding[] {
	return scanParsed(
		parseSource(source, file),
		source,
		file,
		enabled,
		disabled,
		scopes,
	);
}

/**
 * 複数fileの違反をまとめて位置順に並べる
 *
 * @param files - 検査するfileの絶対path一覧
 * @param sources - fileの読み込みと構文解析を受け持つ層
 * @param cwd - 指摘に載せる相対pathの基準ディレクトリ
 * @param enabled - 実行するopt-in ruleの識別子一覧
 * @param disabled - 追加で無効にするruleの一覧
 * @param scopes - ruleごとの検査する宣言の広さ
 * @returns 位置順に並べたTSDoc違反
 */
export function scanFiles(
	files: readonly string[],
	sources: SourceSet,
	cwd: string,
	enabled: readonly OptInRuleId[] = [],
	disabled: readonly RuleId[] = [],
	scopes: RuleScopes = {},
): Finding[] {
	const findings: Finding[] = [];
	for (const file of files) {
		findings.push(
			...scanParsed(
				sources.parse(file),
				sources.read(file),
				normalizePath(relative(cwd, file)),
				enabled,
				disabled,
				scopes,
			),
		);
	}
	return findings.sort(compareFindings);
}
