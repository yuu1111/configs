import { readFileSync } from "node:fs";
import {
	type CollectFilesOptions,
	collectFiles,
	listFiles,
} from "../../utils/files";
import { type ParsedSource, parseSource } from "./parse";

/**
 * 1回の実行の中で対象fileの収集と読み込みと構文解析を1回ずつに抑える層
 */
export interface SourceSet {
	/**
	 * 対象pathから拡張子とglobに合うfileを集める directoryの走査結果は実行の中で使い回す
	 *
	 * @param targets - fileまたはdirectoryのpath一覧
	 * @param options - 収集する拡張子と除外するpathの条件
	 * @returns 合致したfileの絶対path一覧
	 */
	collect(targets: readonly string[], options: CollectFilesOptions): string[];

	/**
	 * fileを構文解析する 構文エラーのあるfileはnullになる
	 *
	 * @param file - 解析するfileの絶対path
	 * @returns 解析結果 構文エラーがあればnull
	 */
	parse(file: string): ParsedSource | null;

	/**
	 * fileをUTF-8で読む
	 *
	 * @param file - 読むfileの絶対path
	 * @returns fileの内容
	 */
	read(file: string): string;
}

/**
 * 空の層を作る 統合runnerは1回の実行に1つ作り全engineへ渡す
 *
 * @returns 収集と読み込みと解析の結果を覚える層
 */
export function createSourceSet(): SourceSet {
	const listings = new Map<string, string[]>();
	const texts = new Map<string, string>();
	const parsed = new Map<string, ParsedSource | null>();
	const list = (directory: string): string[] => {
		let files = listings.get(directory);
		if (files === undefined) {
			files = listFiles(directory);
			listings.set(directory, files);
		}
		return files;
	};
	const read = (file: string): string => {
		let text = texts.get(file);
		if (text === undefined) {
			text = readFileSync(file, "utf8");
			texts.set(file, text);
		}
		return text;
	};
	return {
		collect: (targets, options) => collectFiles(targets, options, list),
		parse: (file) => {
			if (!parsed.has(file)) {
				parsed.set(file, parseSource(read(file), file));
			}
			return parsed.get(file) ?? null;
		},
		read,
	};
}
