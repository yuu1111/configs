import { relative } from "node:path";
import type { Comment } from "oxc-parser";
import { normalizePath } from "../../utils/files";
import { compareFindings } from "../findings";
import { type ParsedSource, parseSource } from "../source/parse";
import { positionAt } from "../source/position";
import type { SourceSet } from "../source/set";
import { type CommentPiece, extractComments } from "./comments";
import { FILE_EXTENSIONS, type OptInRuleId, type RuleId } from "./rule-ids";
import {
	classifyComment,
	type Finding,
	findJapanesePeriod,
	isCrampedComment,
	normalizeComment,
} from "./rules";

/**
 * commentを検査する拡張子
 */
export const SUPPORTED_EXTENSIONS: ReadonlySet<string> = new Set(
	FILE_EXTENSIONS,
);

function toPiece(comment: Comment): CommentPiece {
	return {
		end: comment.end,
		kind: comment.type === "Line" ? "line" : "block",
		start: comment.start,
		text: comment.value,
	};
}

/**
 * 構文解析で得たcommentを使う 解析できなかったfileは字句走査で拾う
 *
 * @param parsed - 構文解析の結果 構文エラーのあるfileはnull
 * @param source - commentを拾うsource文字列
 * @returns 位置順のcomment
 */
export function commentsOf(
	parsed: ParsedSource | null,
	source: string,
): CommentPiece[] {
	if (parsed === null) {
		// commentの検査は構文の正しさに依らないため、構文エラーのfileで検出を落とさないよう字句走査を残す
		return extractComments(source);
	}
	const hashbang = source.startsWith("#!");
	return parsed.comments
		.filter((comment) => !(hashbang && comment.start === 0))
		.map(toPiece);
}

/**
 * commentの一覧からcomment違反を検出する 既定ではopt-in ruleを実行しない
 *
 * @param comments - 位置順のcomment
 * @param source - commentを拾ったsource文字列
 * @param file - 指摘に載せるfileのpath
 * @param enabled - 追加で有効にするopt-in ruleの一覧
 * @param disabled - 追加で無効にするruleの一覧
 * @returns 検出したcomment違反の一覧
 */
export function scanComments(
	comments: readonly CommentPiece[],
	source: string,
	file: string,
	enabled: readonly OptInRuleId[] = [],
	disabled: readonly RuleId[] = [],
): Finding[] {
	const findings: Finding[] = [];
	for (const comment of comments) {
		const text = normalizeComment(comment.text);
		const rule = classifyComment(comment.text);
		if (rule !== null) {
			const position = positionAt(source, comment.start);
			findings.push({
				column: position.column,
				file,
				line: position.line,
				rule,
				text,
			});
		}
		if (
			enabled.includes("cramped-comment") &&
			comment.kind === "block" &&
			source.slice(comment.start, comment.end).includes("\n") &&
			isCrampedComment(source, comment.start)
		) {
			const position = positionAt(source, comment.start);
			findings.push({
				column: position.column,
				file,
				line: position.line,
				rule: "cramped-comment",
				text,
			});
		}
		if (!enabled.includes("japanese-period")) {
			continue;
		}
		const offset = findJapanesePeriod(comment.text);
		if (offset < 0) {
			continue;
		}
		const position = positionAt(source, comment.start + 2 + offset);
		findings.push({
			column: position.column,
			file,
			line: position.line,
			rule: "japanese-period",
			text,
		});
	}
	return findings.filter((finding) => !disabled.includes(finding.rule));
}

/**
 * source文字列を走査してcomment違反を検出する 既定ではopt-in ruleを実行しない
 *
 * @param source - 走査するsource文字列
 * @param file - 指摘に載せるfileのpath 拡張子から文法を決める
 * @param enabled - 追加で有効にするopt-in ruleの一覧
 * @param disabled - 追加で無効にするruleの一覧
 * @returns 検出したcomment違反の一覧
 */
export function scanSource(
	source: string,
	file: string,
	enabled: readonly OptInRuleId[] = [],
	disabled: readonly RuleId[] = [],
): Finding[] {
	return scanComments(
		commentsOf(parseSource(source, file), source),
		source,
		file,
		enabled,
		disabled,
	);
}

/**
 * 複数fileの違反をまとめて位置順に並べる
 *
 * @param files - 検査するfileの絶対path一覧
 * @param sources - fileの読み込みと構文解析を受け持つ層
 * @param cwd - 指摘に載せる相対pathの基準ディレクトリ
 * @param enabled - 追加で有効にするopt-in ruleの一覧
 * @param disabled - 追加で無効にするruleの一覧
 * @returns 位置順に並べたcomment違反の一覧
 */
export function scanFiles(
	files: readonly string[],
	sources: SourceSet,
	cwd: string,
	enabled: readonly OptInRuleId[] = [],
	disabled: readonly RuleId[] = [],
): Finding[] {
	const findings: Finding[] = [];
	for (const file of files) {
		const source = sources.read(file);
		findings.push(
			...scanComments(
				commentsOf(sources.parse(file), source),
				source,
				normalizePath(relative(cwd, file)),
				enabled,
				disabled,
			),
		);
	}
	return findings.sort(compareFindings);
}
