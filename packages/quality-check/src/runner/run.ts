import { relative } from "node:path";
import { enabledEngines } from "../config/parse";
import { selectionFor } from "../config/rules";
import type { QualityConfig, RuleEngineOptions } from "../config/types";
import {
	type EngineName,
	type FindingEngineName,
	type ProcessEngineName,
	RULE_VOCABULARY,
} from "../engines/catalog";
import type { FindingEngineContext } from "../engines/contract";
import { compareFindings } from "../engines/findings";
import { canonicalEngineName } from "../engines/legacy-names";
import {
	FINDING_ENGINES,
	type FindingEngineRegistry,
	isFindingEngine,
} from "../engines/registry";
import type { EngineReport } from "../engines/report";
import { createSourceSet, type SourceSet } from "../engines/source/set";
import { isIncluded, normalizePath } from "../utils/files";
import {
	type BaselineEntry,
	type BaselineFile,
	compareWithBaseline,
} from "./baseline";
import {
	buildEngineCommands,
	type EngineCommandContext,
	type EngineProcessResult,
	type EngineRunner,
	engineBin,
	type RunOverrides,
	resolveExecutable,
	runEngineProcess,
	skippedEngineOptions,
} from "./external";
import { type NormalizedFinding, normalizeReport } from "./findings";
import { resolveTargets } from "./targets";

/**
 * engine1つ分の実行状態
 */
export type EngineStatus = "error" | "failed" | "passed";

/**
 * engine1つ分の実行結果
 */
export interface EngineResult {
	/**
	 * baseline適用前の阻害する検出
	 */
	detected: NormalizedFinding[];

	/**
	 * engineの起動から結果の解釈までの所要ms 起動しなかった場合はnull
	 */
	durationMs: number | null;

	/**
	 * 子プロセスengineの終了code in-processのengineはnull
	 */
	exitCode: number | null;
	message?: string;
	name: EngineName;
	output: string;

	/**
	 * baseline適用後に残った阻害する検出
	 */
	reported: NormalizedFinding[];
	resolved: number;

	/**
	 * engineが受け取らなかった起動条件
	 */
	skipped: string[];
	status: EngineStatus;
	warnings: NormalizedFinding[];
}

/**
 * 実行時間を計測する前のengine1つ分の結果
 */
type EngineOutcome = Omit<EngineResult, "durationMs">;

/**
 * engineをまとめて起動するための実行条件
 */
export interface RunOptions {
	/**
	 * 適用するbaseline nullなら差分判定を行わない
	 */
	baseline: BaselineFile | null;

	/**
	 * engine自身の出力へ色を付けるか
	 */
	color: boolean;
	config: QualityConfig;
	cwd: string;

	/**
	 * in-processのengine実装 テストでは差し替える
	 */
	findingEngines?: FindingEngineRegistry;

	/**
	 * コマンドラインから渡された起動条件の上書き
	 */
	overrides: RunOverrides;

	/**
	 * 起動するengineの指定 省略時と空配列は設定で有効なengineすべてになる
	 */
	selected?: readonly EngineName[];

	/**
	 * engineの実行fileを解決する関数 テストでは差し替える
	 */
	resolve?: (
		name: ProcessEngineName,
		cwd: string,
		config: QualityConfig,
	) => string | null;
	runner?: EngineRunner;
}

function baseResult(
	name: EngineName,
	exitCode: number | null,
	output: string,
): Omit<EngineOutcome, "status"> {
	return {
		detected: [],
		exitCode,
		name,
		output,
		reported: [],
		resolved: 0,
		skipped: [],
		warnings: [],
	};
}

function joinOutput(result: EngineProcessResult): string {
	return [result.stdout, result.stderr]
		.map((part) => part.trimEnd())
		.filter((part) => part !== "")
		.join("\n");
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 起動ごとの終了codeを1つへ寄せる 2は起動そのものの失敗として扱う
 */
function combineExitCode(codes: (number | null)[]): number | null {
	if (codes.some((code) => code === 2)) {
		return 2;
	}
	const failed = codes.find((code) => code !== 0);
	return failed === undefined ? 0 : failed;
}

/**
 * 1つのengineのために起動したコマンドとその結果
 */
interface ExecutedCommand {
	command: string[];
	result: EngineProcessResult;
}

/**
 * engineのコマンドを並行して起動し、出力を起動した順にまとめる
 */
async function runCommands(
	commands: string[][],
	options: { cwd: string },
	runner: EngineRunner,
): Promise<{ exitCode: number | null; output: string }> {
	const executed: ExecutedCommand[] = await Promise.all(
		commands.map(async (command) => ({
			command,
			result: await runner(command, options),
		})),
	);
	const labeled = commands.length > 1;
	const output = executed
		.map(({ command, result }) => {
			const text = joinOutput(result);
			if (!labeled) {
				return text;
			}
			const header = `$ ${command.join(" ")}`;
			return text === "" ? header : `${header}\n${text}`;
		})
		.filter((block) => block !== "")
		.join("\n\n");
	const exitCode = combineExitCode(
		executed.map((entry) => entry.result.exitCode),
	);
	return { exitCode, output };
}

async function runProcessEngine(
	name: ProcessEngineName,
	options: RunOptions,
	executable: string,
	context: EngineCommandContext,
	runner: EngineRunner,
): Promise<EngineOutcome> {
	const commands = buildEngineCommands(name, executable, context);
	const { exitCode, output } = await runCommands(
		commands,
		{ cwd: options.cwd },
		runner,
	);
	if (exitCode === 2) {
		return {
			...baseResult(name, 2, output),
			message: `${name} could not finish`,
			status: "error",
		};
	}
	return {
		...baseResult(name, exitCode, output),
		status: exitCode === 0 ? "passed" : "failed",
	};
}

/**
 * 検出engineが無いときに使う既定のrule選択を返す
 *
 * @returns どのruleも選ばない起動条件
 */
function defaultRuleOptions(): RuleEngineOptions {
	return {
		includes: ["**"],
		ops: [],
		overrides: [],
		rules: { disable: [], enable: [], error: [], warn: [] },
	};
}

function exclusionPatterns(paths: readonly string[]): string[] {
	return paths.flatMap((path) => {
		const normalized = normalizePath(path);
		return [`!${normalized}`, `!${normalized}/**`];
	});
}

/**
 * 上書きがあるときfileごとのrule選択でfileを分けて検出engineを起動し 報告をまとめる
 *
 * 上書きが無ければ全fileを1回で検査する 同じrule選択になるfileは1回の起動にまとめる
 *
 * @param name - 起動する検出engine名
 * @param engine - 検出engineの実装
 * @param configured - engineのsectionが持つ起動条件
 * @param options - 実行条件
 * @param sources - 実行の中で全engineが共有する対象fileの層
 * @returns 上書きを適用した報告
 */
function runWithOverrides(
	name: FindingEngineName,
	engine: (context: FindingEngineContext) => EngineReport,
	configured: RuleEngineOptions,
	options: RunOptions,
	sources: SourceSet,
): EngineReport {
	const includes = [
		...configured.includes,
		...exclusionPatterns(options.overrides.ignore),
	];
	const targets = resolveTargets(options.overrides.targets, []);
	if (configured.overrides.length === 0) {
		return engine({
			cwd: options.cwd,
			includes,
			rules: configured.rules,
			sources,
			targets,
		});
	}
	const files = sources.collect(targets, {
		cwd: options.cwd,
		extensions: new Set(RULE_VOCABULARY[name].extensions),
		includes,
	});
	const groups = new Map<
		string,
		{ files: string[]; rules: RuleEngineOptions["rules"] }
	>();
	for (const file of files) {
		const path = normalizePath(relative(options.cwd, file));
		const matching = configured.overrides.filter((entry) =>
			isIncluded(path, entry.files),
		);
		const rules = selectionFor(name, [
			configured.ops,
			...matching.map((entry) => entry.ops),
		]);
		const key = JSON.stringify(rules);
		const group = groups.get(key) ?? { files: [], rules };
		group.files.push(file);
		groups.set(key, group);
	}
	const reports = [...groups.values()].map((group) =>
		engine({
			cwd: options.cwd,
			includes: ["**"],
			rules: group.rules,
			sources,
			targets: group.files,
		}),
	);
	return {
		errors: reports.flatMap((report) => report.errors).sort(compareFindings),
		warnings: reports
			.flatMap((report) => report.warnings)
			.sort(compareFindings),
	};
}

/**
 * 検出engineをin-processで起動し baselineを適用する
 */
function runFindingEngine(
	name: FindingEngineName,
	options: RunOptions,
	sources: SourceSet,
): EngineResult {
	const engine = (options.findingEngines ?? FINDING_ENGINES)[name];
	const configured = options.config.config[name] ?? defaultRuleOptions();
	const startedAt = performance.now();
	try {
		const report = runWithOverrides(name, engine, configured, options, sources);
		const parsed = normalizeReport(name, report);
		const promoted = options.config.failOnWarnings
			? parsed.warnings.map(
					(finding): NormalizedFinding => ({ ...finding, severity: "error" }),
				)
			: [];
		const errors = [...parsed.errors, ...promoted];
		const comparison =
			options.baseline === null
				? { added: errors, resolved: [] }
				: compareWithBaseline(errors, options.baseline);
		return {
			...baseResult(name, null, ""),
			detected: errors,
			durationMs: performance.now() - startedAt,
			reported: comparison.added,
			resolved: comparison.resolved.length,
			status: comparison.added.length > 0 ? "failed" : "passed",
			warnings: options.config.failOnWarnings ? [] : parsed.warnings,
		};
	} catch (error) {
		return {
			...baseResult(name, null, ""),
			durationMs: performance.now() - startedAt,
			message: `${name} could not finish: ${describeError(error)}`,
			status: "error",
		};
	}
}

async function runEngine(
	name: ProcessEngineName,
	options: RunOptions,
	context: EngineCommandContext,
	runner: EngineRunner,
): Promise<EngineResult> {
	const executable = (options.resolve ?? resolveExecutable)(
		name,
		options.cwd,
		options.config,
	);
	const skipped = skippedEngineOptions(name, options.overrides);
	if (executable === null) {
		return {
			...baseResult(name, null, ""),
			durationMs: null,
			message: `${engineBin(name, options.config)} is not installed`,
			skipped,
			status: "error",
		};
	}
	const startedAt = performance.now();
	const result = await runProcessEngine(
		name,
		options,
		executable,
		context,
		runner,
	);
	return {
		...result,
		durationMs: performance.now() - startedAt,
		skipped,
	};
}

/**
 * 起動するengineを決める 未指定と空配列は設定で有効なengineすべてになる
 *
 * @param config - engineの有効無効を持つ統合検査の設定
 * @param selected - 起動するengineの指定
 * @returns ENGINE_NAMESの並びを保った起動するengine名
 */
function selectedEngines(
	config: QualityConfig,
	selected: readonly EngineName[] | undefined,
): EngineName[] {
	const enabled = enabledEngines(config);
	if (selected === undefined || selected.length === 0) {
		return [...enabled];
	}
	for (const name of selected) {
		if (!enabled.includes(name)) {
			throw new Error(`${name} is not enabled`);
		}
	}
	return enabled.filter((name) => selected.includes(name));
}

/**
 * baselineを比較中のengineだけに絞る engine名の無いentryは残す
 *
 * @param baseline - 読み込み済みのbaseline
 * @param name - 比較するengine名
 * @returns 他のengineのentryを除いたbaseline
 */
function baselineForEngine(
	baseline: BaselineFile | null,
	name: EngineName,
): BaselineFile | null {
	if (baseline === null) {
		return null;
	}
	const entries: BaselineEntry[] = baseline.entries.filter(
		(entry) =>
			entry.engine === undefined || canonicalEngineName(entry.engine) === name,
	);
	return { ...baseline, entries };
}

/**
 * 設定で有効なengineを起動する
 *
 * 子プロセスのengineを先にすべて起動し、その間にin-processのengineを順に走らせる
 * in-processのengineは同期処理で他のengineを待たせるため、子プロセスより後に始める
 *
 * @param options - 設定とrunnerを持つ実行条件
 * @returns 設定の並びに揃えたengineごとの実行結果
 */
export async function runEngines(options: RunOptions): Promise<EngineResult[]> {
	const runner = options.runner ?? runEngineProcess;
	const names = selectedEngines(options.config, options.selected);
	const context: EngineCommandContext = {
		color: options.color,
		config: options.config,
		overrides: options.overrides,
	};
	const optionsFor = (name: EngineName): RunOptions => ({
		...options,
		baseline: baselineForEngine(options.baseline, name),
	});
	const pending = new Map<EngineName, Promise<EngineResult>>();
	for (const name of names) {
		if (!isFindingEngine(name)) {
			pending.set(name, runEngine(name, optionsFor(name), context, runner));
		}
	}
	const sources = createSourceSet();
	for (const name of names) {
		if (isFindingEngine(name)) {
			pending.set(
				name,
				Promise.resolve(runFindingEngine(name, optionsFor(name), sources)),
			);
		}
	}
	return Promise.all(
		names.map((name) => pending.get(name) as Promise<EngineResult>),
	);
}
