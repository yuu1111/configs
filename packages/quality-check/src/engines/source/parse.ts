import {
	type Comment,
	type EcmaScriptModule,
	type Node,
	type ParserOptions,
	type Program,
	parseSync,
} from "oxc-parser";

/**
 * 構文解析した1fileのprogramとcommentとmodule情報
 */
export interface ParsedSource {
	comments: Comment[];
	module: EcmaScriptModule;

	/**
	 * ESTree形のprogram 初めて読んだときにASTを組み立てる
	 */
	readonly program: Program;
}

function langOf(fileName: string): NonNullable<ParserOptions["lang"]> {
	if (fileName.endsWith(".tsx")) {
		return "tsx";
	}
	if (/\.[cm]?ts$/.test(fileName)) {
		// 拡張子から推測させると.d.tsはdtsになり実装を含む宣言fileを構文エラーとして検査から落とすため、推測に任せない
		return "ts";
	}
	return fileName.endsWith(".jsx") ? "jsx" : "js";
}

/**
 * source文字列を構文解析する 構文エラーがあればnullを返す
 *
 * @param source - 解析するsource文字列
 * @param fileName - 文法を拡張子から決めるためのpath
 * @returns 解析結果 構文エラーがあればnull
 */
export function parseSource(
	source: string,
	fileName: string,
): ParsedSource | null {
	const result = parseSync(fileName, source, {
		lang: langOf(fileName),
		preserveParens: false,
		sourceType: "unambiguous",
	});
	return result.errors.length > 0 ? null : result;
}

/**
 * 宣言の開始位置を返す exportの前に書いたdecoratorがあればその位置にする
 *
 * @param node - 開始位置を求めるnode
 * @returns decoratorを含めた開始offset
 */
export function nodeStart(node: Node): number {
	const declaration: unknown =
		"declaration" in node ? node.declaration : undefined;
	const decorators: unknown =
		typeof declaration === "object" &&
		declaration !== null &&
		"decorators" in declaration
			? declaration.decorators
			: undefined;
	const decorator: unknown = Array.isArray(decorators)
		? decorators[0]
		: undefined;
	// oxcはexportの前のdecoratorをexportの範囲へ含めず、decoratorの前の空行とcommentを見落とすため、そのままの開始位置は使わない
	return typeof decorator === "object" &&
		decorator !== null &&
		"start" in decorator &&
		typeof decorator.start === "number"
		? Math.min(node.start, decorator.start)
		: node.start;
}

function lastCommentBefore(
	comments: readonly Comment[],
	offset: number,
): number {
	let low = 0;
	let high = comments.length;
	while (low < high) {
		const middle = (low + high) >> 1;
		if ((comments[middle]?.end ?? 0) <= offset) {
			low = middle + 1;
		} else {
			high = middle;
		}
	}
	return low - 1;
}

/**
 * 開始位置の直前に空白だけを挟んで並ぶcommentを返す 直前のtokenとの間にあるcommentのまとまりになる
 *
 * @param comments - 位置順のcomment一覧
 * @param source - commentを切り出したsource文字列
 * @param start - commentを求めるnodeの開始offset
 * @returns 位置順の直前のcomment
 */
export function leadingComments(
	comments: readonly Comment[],
	source: string,
	start: number,
): Comment[] {
	const leading: Comment[] = [];
	let cursor = start;
	for (let index = lastCommentBefore(comments, start); index >= 0; index -= 1) {
		const comment = comments[index];
		if (
			comment === undefined ||
			source.slice(comment.end, cursor).trim() !== ""
		) {
			break;
		}
		leading.push(comment);
		cursor = comment.start;
	}
	return leading.reverse();
}
