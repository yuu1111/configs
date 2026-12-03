import { relative } from "node:path";
import { normalizePath } from "../../utils/files";
import { compareFindings } from "../findings";
import { type ParsedSource, parseSource } from "../source/parse";
import type { SourceSet } from "../source/set";
import { collectAdjacentDefinitions } from "./parse";
import { FILE_EXTENSIONS, type RuleId } from "./rule-ids";
import {
	classifyGap,
	countBlankLines,
	type Finding,
	requiresBlankLine,
	ruleFor,
} from "./rules";

/**
 * codeが検査する拡張子
 */
export const SUPPORTED_EXTENSIONS: ReadonlySet<string> = new Set(
	FILE_EXTENSIONS,
);

/**
 * 構文解析したsourceの定義の間隔を検査する 解析できなかったfileは対象外にする
 *
 * @param parsed - 構文解析の結果 構文エラーのあるfileはnull
 * @param source - 定義の間隔を検査するsource文字列
 * @param file - 指摘に載せるfileのpath
 * @param disabled - 追加で無効にするruleの一覧
 * @returns 検出した定義の間隔の違反
 */
export function scanParsed(
	parsed: ParsedSource | null,
	source: string,
	file: string,
	disabled: readonly RuleId[] = [],
): Finding[] {
	if (parsed === null) {
		return [];
	}
	const findings: Finding[] = [];
	for (const pair of collectAdjacentDefinitions(parsed.program, source)) {
		if (!requiresBlankLine(pair.previous.kind, pair.next.kind)) {
			continue;
		}
		const blankLines = countBlankLines(
			source,
			pair.previous.end,
			pair.next.start,
		);
		const classification = classifyGap(
			blankLines,
			pair.next.kind,
			pair.next.name,
		);
		if (classification === null) {
			continue;
		}
		findings.push({
			column: pair.next.column,
			file,
			line: pair.next.line,
			message: classification.message,
			rule: ruleFor(pair.previous.kind, pair.next.kind),
			severity: classification.severity,
		});
	}
	return findings.filter((finding) => !disabled.includes(finding.rule));
}

/**
 * source文字列の定義の間隔を検査する
 *
 * @param source - 定義の間隔を検査するsource文字列
 * @param file - 指摘に載せるfileのpath 拡張子から文法を決める
 * @param disabled - 追加で無効にするruleの一覧
 * @returns 検出した定義の間隔の違反
 */
export function scanSource(
	source: string,
	file: string,
	disabled: readonly RuleId[] = [],
): Finding[] {
	return scanParsed(parseSource(source, file), source, file, disabled);
}

/**
 * 複数fileの違反をまとめて位置順に並べる
 *
 * @param files - 検査するfileの絶対path一覧
 * @param sources - fileの読み込みと構文解析を受け持つ層
 * @param cwd - 指摘に載せる相対pathの基準directory
 * @param disabled - 追加で無効にするruleの一覧
 * @returns 位置順に並べた定義の間隔の違反
 */
export function scanFiles(
	files: readonly string[],
	sources: SourceSet,
	cwd: string,
	disabled: readonly RuleId[] = [],
): Finding[] {
	const findings: Finding[] = [];
	for (const file of files) {
		findings.push(
			...scanParsed(
				sources.parse(file),
				sources.read(file),
				normalizePath(relative(cwd, file)),
				disabled,
			),
		);
	}
	return findings.sort(compareFindings);
}
