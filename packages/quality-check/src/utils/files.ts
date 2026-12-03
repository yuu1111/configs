import { readdirSync, statSync } from "node:fs";
import { extname, join, relative, resolve } from "node:path";

const IGNORED_DIRECTORIES = new Set([
	"build",
	"coverage",
	"dist",
	"node_modules",
	"out",
	"vendor",
]);

/**
 * 区切り文字を統一し先頭の./と末尾の/を除いたpathを返す
 *
 * @param path - 区切り文字を統一する対象のpath
 * @returns 区切り文字を/へ統一し先頭の./と末尾の/を除いたpath
 */
export function normalizePath(path: string): string {
	return path.split("\\").join("/").replace(/^\.\//, "").replace(/\/+$/, "");
}

/**
 * file収集の対象と除外の条件
 */
export interface CollectFilesOptions {
	/**
	 * 収集する拡張子
	 */
	extensions: ReadonlySet<string>;

	/**
	 * 相対pathを解決する基準
	 */
	cwd?: string;

	/**
	 * 収集する相対pathのglob 否定globは先に選んだ対象を除外する
	 */
	includes?: string[];
}

/**
 * 順序付きglobを1度だけ組み立てた判定
 */
type IncludeMatcher = (path: string) => boolean;

function includeMatcher(includes: readonly string[]): IncludeMatcher {
	const entries = includes.map((entry) => {
		const excluded = entry.startsWith("!");
		return {
			excluded,
			glob: new Bun.Glob(excluded ? entry.slice(1) : entry),
		};
	});
	return (path) => {
		let included = false;
		for (const entry of entries) {
			if (entry.glob.match(path)) {
				included = !entry.excluded;
			}
		}
		return included;
	};
}

/**
 * 相対pathが順序付きglobに選ばれるか 否定globは先に選んだ対象を除外し 後の肯定globで再び含められる
 *
 * @param path - 基準directoryからの相対path
 * @param includes - 順序付きの肯定globと否定glob
 * @returns 選ばれるならtrue
 */
export function isIncluded(path: string, includes: readonly string[]): boolean {
	return includeMatcher(includes)(path);
}

function walk(directory: string, files: string[]): void {
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		if (entry.name.startsWith(".")) {
			continue;
		}
		const path = join(directory, entry.name);
		if (entry.isDirectory()) {
			if (!IGNORED_DIRECTORIES.has(entry.name)) {
				walk(path, files);
			}
			continue;
		}
		if (entry.isFile()) {
			files.push(path);
		}
	}
}

/**
 * directory配下のfileを拡張子を問わずすべて返す 隠しentryと生成物のdirectoryは辿らない
 *
 * @param directory - 走査するdirectoryの絶対path
 * @returns 配下にあるfileの絶対path一覧
 */
export function listFiles(directory: string): string[] {
	const files: string[] = [];
	walk(directory, files);
	return files;
}

/**
 * 対象pathを走査して拡張子に合うfile一覧を集める
 *
 * @param targets - fileまたはディレクトリのpath一覧
 * @param options - 収集する拡張子と除外するpathの条件
 * @param list - directory配下のfileを返す関数 走査結果を使い回すときに差し替える
 * @returns 拡張子に合い除外に該当しないfileの絶対path一覧
 */
export function collectFiles(
	targets: readonly string[],
	options: CollectFilesOptions,
	list: (directory: string) => readonly string[] = listFiles,
): string[] {
	const cwd = options.cwd ?? process.cwd();
	const matches = includeMatcher(options.includes ?? ["**"]);
	const files = new Set<string>();
	for (const target of targets) {
		const absolute = resolve(cwd, target);
		let stats: ReturnType<typeof statSync>;
		try {
			stats = statSync(absolute);
		} catch {
			continue;
		}
		if (stats.isFile()) {
			if (options.extensions.has(extname(absolute))) {
				files.add(absolute);
			}
			continue;
		}
		for (const file of list(absolute)) {
			if (options.extensions.has(extname(file))) {
				files.add(file);
			}
		}
	}
	return [...files]
		.filter((file) => matches(normalizePath(relative(cwd, file))))
		.sort();
}
