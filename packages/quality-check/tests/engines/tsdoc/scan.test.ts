import { describe, expect, test } from "bun:test";
import {
	OPT_IN_RULE_IDS,
	type OptInRuleId,
} from "../../../src/engines/tsdoc/rule-ids";
import { scanSource } from "../../../src/engines/tsdoc/scan";

const tagsOnlyDoc = [
	"/**",
	" * @param scope - 同一RP originのPOST requestの状態",
	" * @param options - 操作、provider、取得項目、戻り先",
	" * @returns issuerへの移動先と専用flow Cookie 失敗時は`AccountOperationError`を投げる",
	" */",
	"export function start(scope: object, options: object): object {",
	"	return { scope, options };",
	"}",
].join("\n");

const multilineTagDoc = [
	"/** hogehoge",
	" *",
	" * @param aaa - bbb",
	" * ccc",
	" * @returns aaa",
	" */",
	"export function run(aaa: string): string { return aaa; }",
].join("\n");

function rulesOf(
	source: string,
	enabled: readonly OptInRuleId[] = [],
): string[] {
	return scanSource(source, "src/sample.ts", enabled).map(
		(finding) => finding.rule,
	);
}

describe("tsdoc checks", () => {
	test("reports a tag continuation regardless of indentation", () => {
		expect(scanSource(multilineTagDoc, "src/sample.ts")).toMatchObject([
			{ rule: "multiline-tag", line: 4, column: 4 },
		]);
		const indented = multilineTagDoc.replace(" * ccc", " *   ccc");
		expect(rulesOf(indented, OPT_IN_RULE_IDS)).toEqual(["multiline-tag"]);
		const singleLine = multilineTagDoc.replace("bbb\n * ccc", "bbb ccc");
		expect(rulesOf(singleLine, OPT_IN_RULE_IDS)).toEqual([]);
	});

	test.each(["@typeParam T - type", "@returns result"])(
		"checks a continuation under %s",
		(tag) => {
			const source = [
				"/** Summary",
				" *",
				` * ${tag}`,
				" * continuation",
				" */",
				"export function run<T>(): T { throw new Error(); }",
			].join("\n");
			expect(rulesOf(source)).toEqual(["multiline-tag"]);
		},
	);

	test("reports a multiline summary but allows multiline examples", () => {
		const summary = [
			"/**",
			" * hogehoge",
			" * second summary line",
			" *",
			" * @example An example",
			" * on multiple lines",
			" */",
			"export const value = 1;",
		].join("\n");
		expect(scanSource(summary, "src/sample.ts")).toMatchObject([
			{ rule: "multiline-summary", line: 3, column: 4 },
		]);
		expect(
			rulesOf(summary.replace(" * second summary line\n", ""), OPT_IN_RULE_IDS),
		).toEqual([]);
	});

	test("rejects @remarks by default but allows disabling the rule", () => {
		const source = [
			"/** hogehoge",
			" *",
			" * @remarks Additional details",
			" */",
			"function run(): void {}",
		].join("\n");
		expect(scanSource(source, "src/sample.ts")).toMatchObject([
			{ rule: "no-remarks", line: 3, column: 4 },
		]);
		expect(scanSource(source, "src/sample.ts", [], ["no-remarks"])).toEqual([]);
	});

	test("reports a TSDoc with only parameter and return tags", () => {
		expect(rulesOf(tagsOnlyDoc)).toEqual(["missing-summary"]);
		const withSummary = tagsOnlyDoc.replace(
			"/**\n",
			"/**\n * アカウント操作を開始する\n *\n",
		);
		expect(rulesOf(withSummary, OPT_IN_RULE_IDS)).toEqual([]);
	});

	test("does not count a label as a summary", () => {
		const source = "/** {@label VALUE} */\nexport const value = 1;";
		expect(rulesOf(source)).toEqual(["missing-summary"]);
		expect(rulesOf(source.replace("/** ", "/** Summary\n * "))).toEqual([]);
	});

	test.each(["{@inheritDoc Other}", "{@link Other}"])(
		"accepts %s as a summary",
		(summary) => {
			const source = `/** ${summary} */\nexport const value = 1;`;
			expect(rulesOf(source)).toEqual([]);
		},
	);

	test("accepts a documented export", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param value - the value to use",
			" */",
			"export function run(value: number): void {}",
		].join("\n");
		expect(scanSource(source, "src/sample.ts")).toEqual([]);
	});

	test("reports a TSDoc comment written on a single line", () => {
		const source = "/** Runs the task */\nexport function run(): void {}\n";
		const findings = scanSource(source, "src/sample.ts", ["single-line-doc"]);
		expect(rulesOf(source, ["single-line-doc"])).toEqual(["single-line-doc"]);
		expect(findings[0]?.severity).toBe("warning");
	});

	test("reports a tag written directly under the summary", () => {
		const source = [
			"/** Reads the value",
			" * @param value - the value to read",
			" * @returns the value",
			" */",
			"export function read(value: number): number {",
			"\treturn value",
			"}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", [
			"blank-line-before-tags",
		]);
		expect(findings.map((finding) => finding.rule)).toEqual([
			"blank-line-before-tags",
		]);
		expect(findings[0]?.severity).toBe("warning");
		expect(findings[0]?.line).toBe(2);
		expect(findings[0]?.column).toBe(4);
	});

	test.each(["\n", "\r\n"])(
		"requires a blank line before tags in a documented shutdown function (%j)",
		(newline) => {
			const lines = [
				"/**",
				" * Discord接続を閉じ、FeatherPanelの停止要求を正常終了へ変換する",
				" * @param reason - 終了要求の発生元",
				" */",
				"function shutdown(reason: string): void {}",
			];
			const scan = (source: string) =>
				scanSource(source, "src/sample.ts", ["blank-line-before-tags"], [], {
					"blank-line-before-tags": "documented",
				});
			expect(scan(lines.join(newline))).toMatchObject([
				{ rule: "blank-line-before-tags", line: 3, column: 4 },
			]);
			lines.splice(2, 0, " *");
			expect(scan(lines.join(newline))).toEqual([]);
		},
	);

	test("accepts a blank line before the tags", () => {
		const source = [
			"/** Reads the value",
			" *",
			" * @param value - the value to read",
			" * @returns the value",
			" */",
			"export function read(value: number): number {",
			"\treturn value",
			"}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["blank-line-before-tags"]),
		).toEqual([]);
	});

	test("does not require a blank line when a TSDoc starts with a tag", () => {
		const source = [
			"/**",
			" * @param value - the value to read",
			" */",
			"export function read(value: number): void {}",
		].join("\n");
		expect(
			scanSource(
				source,
				"src/sample.ts",
				["blank-line-before-tags"],
				["missing-summary"],
			),
		).toEqual([]);
	});

	test("reports a parameter that the signature does not declare", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param missing - the value to use",
			" */",
			"export function run(value: number): void {}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", ["param-untagged"]);
		expect(rulesOf(source, ["param-untagged"]).sort()).toEqual([
			"param-mismatch",
			"param-untagged",
		]);
		expect(
			findings.find((finding) => finding.rule === "param-mismatch")?.severity,
		).toBe("error");
	});

	test("reports a type parameter that the declaration does not declare", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @typeParam U - the value type",
			" */",
			"export function run<T>(value: T): T {",
			"\treturn value",
			"}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", [
			"param-untagged",
			"type-param-untagged",
		]);
		expect(
			rulesOf(source, ["param-untagged", "type-param-untagged"]).sort(),
		).toEqual(["param-untagged", "type-param-mismatch", "type-param-untagged"]);
		expect(
			findings.find((finding) => finding.rule === "type-param-mismatch")
				?.severity,
		).toBe("error");
	});

	test("reports a malformed tag as a syntax error", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param value the value",
			" */",
			"export function run(value: number): void {}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts");
		expect(rulesOf(source)).toEqual(["tsdoc-syntax"]);
		expect(findings[0]?.severity).toBe("error");
	});

	test("reports the @description tag that TSDoc does not define", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @description the value read from the header",
			" */",
			"export function run(): void {}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts");

		expect(rulesOf(source)).toEqual(["tsdoc-tag"]);
		expect(findings[0]?.severity).toBe("warning");
	});

	test("does not report a multi-line TSDoc comment as a single line", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @example run()",
			" */",
			"export function run(): void {}",
		].join("\n");

		expect(rulesOf(source, ["single-line-doc"])).toEqual([]);
	});

	test("reports a tag that TSDoc does not define as a warning", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @bogus",
			" */",
			"export function run(): void {}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts");
		expect(rulesOf(source)).toEqual(["tsdoc-tag"]);
		expect(findings[0]?.severity).toBe("warning");
	});

	test("warns about an exported declaration without a comment", () => {
		const findings = scanSource("export const value = 1\n", "src/sample.ts", [
			"missing-doc",
		]);
		expect(findings).toHaveLength(1);
		expect(findings[0]?.rule).toBe("missing-doc");
		expect(findings[0]?.severity).toBe("warning");
	});

	test("checks the TSDoc of a declaration that is not exported", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @bogus",
			" */",
			"function run(): void {}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["tsdoc-tag"]);
	});

	test("keeps the contract rules off a declaration that is not exported", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param other - another value",
			" */",
			"function run(value: number): void {}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["param-mismatch"]);
	});

	test("checks the contract of a declaration exported by name", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param other - another value",
			" */",
			"function run(value: number): void {}",
			"export { run }",
		].join("\n");
		expect(rulesOf(source, ["param-untagged"]).sort()).toEqual([
			"param-mismatch",
			"param-untagged",
		]);
	});

	test("checks the contract of the declaration behind export default", () => {
		const source = [
			"/** Reads the value",
			" */",
			"function read(): number {",
			"\treturn 1",
			"}",
			"export default read",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["missing-returns"]).map(
				(finding) => finding.rule,
			),
		).toEqual(["missing-returns"]);
	});

	test("checks the TSDoc of a class member", () => {
		const source = [
			"/** Runs the task",
			" */",
			"export class Runner {",
			"\t/** Runs the member",
			"\t *",
			"\t * @bogus",
			"\t */",
			"\trun(): void {}",
			"}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["tsdoc-tag"]);
	});

	test("checks the contract of a class member under documented", () => {
		const source = [
			"/** Runs the task",
			" */",
			"export class Runner {",
			"\t/** Runs the member",
			"\t *",
			"\t * @param other - another value",
			"\t */",
			"\trun(value: number): void {}",
			"}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["param-untagged"], [], {
				"param-untagged": "documented",
			})
				.map((finding) => finding.rule)
				.sort(),
		).toEqual(["param-mismatch", "param-untagged"]);
	});

	test("keeps the contract rules off a class member by default", () => {
		const source = [
			"/** Runs the task",
			" */",
			"export class Runner {",
			"\t/** Runs the member",
			"\t *",
			"\t * @param other - another value",
			"\t */",
			"\trun(value: number): void {}",
			"}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["param-mismatch"]);
	});

	test("keeps a single-line doc on a member by default", () => {
		const source = [
			"/** Runs the task",
			" */",
			"export class Runner {",
			"\t/** Runs the member */",
			"\trun(): void {}",
			"}",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	test("checks a single-line doc on a member under the documented scope", () => {
		const source = [
			"/** Runs the task",
			" */",
			"export class Runner {",
			"\t/** Runs the member */",
			"\trun(): void {}",
			"}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["single-line-doc"], [], {
				"single-line-doc": "documented",
			}).map((finding) => finding.rule),
		).toEqual(["single-line-doc"]);
	});

	test("checks a single-line doc on an unexported declaration under the documented scope", () => {
		const source = "/** Runs the task */\nfunction run(): void {}\n";
		expect(
			scanSource(source, "src/sample.ts", ["single-line-doc"], [], {
				"single-line-doc": "documented",
			}).map((finding) => finding.rule),
		).toEqual(["single-line-doc"]);
	});

	test("checks the contract of a documented declaration under documented", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param other - another value",
			" */",
			"function run(value: number): void {}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["param-untagged"], [], {
				"param-untagged": "documented",
			})
				.map((finding) => finding.rule)
				.sort(),
		).toEqual(["param-mismatch", "param-untagged"]);
	});

	test("requires a comment on every declaration outside a function body under all", () => {
		expect(
			scanSource(
				"function run(): void {}\n",
				"src/sample.ts",
				["missing-doc"],
				[],
				{ "missing-doc": "all" },
			).map((finding) => finding.rule),
		).toEqual(["missing-doc"]);
	});

	test("does not require a comment on a declaration inside a function body", () => {
		const source = [
			"/** Reads the value",
			" */",
			"export function read(): void {",
			"\tconst load = (): void => {}",
			"}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["missing-doc"], [], {
				"missing-doc": "all",
			}),
		).toEqual([]);
	});

	test("skips a file that does not parse", () => {
		expect(rulesOf("export function run( {")).toEqual([]);
	});

	describe.each(["tsdoc-ignore", "tsdoc-check-ignore"])("%s", (directive) => {
		test("drops a finding that a suppression covers", () => {
			const source = [
				`// ${directive} missing-doc: the value is read by the loader`,
				"export const value = 1",
			].join("\n");
			expect(rulesOf(source, ["missing-doc"])).toEqual([]);
		});

		test.each(["", ":   "])(
			"reports a suppression without a reason (%j)",
			(reason) => {
				const source = [
					`// ${directive} missing-doc${reason}`,
					"export const value = 1",
				].join("\n");
				expect(rulesOf(source)).toEqual(["suppression"]);
			},
		);

		test("reports a suppression of an unknown rule", () => {
			const source = [
				`// ${directive} missing-docs: a typo`,
				"export const value = 1",
			].join("\n");
			expect(rulesOf(source, ["missing-doc"]).sort()).toEqual([
				"missing-doc",
				"suppression",
			]);
		});

		test("reports a suppression that covers nothing", () => {
			const source = [
				`// ${directive} tsdoc-tag: kept for the parser`,
				"/** Runs the task",
				" *",
				" * @param value - the value",
				" */",
				"export function run(value: number): void {}",
			].join("\n");
			expect(rulesOf(source)).toEqual(["suppression-unused"]);
		});

		test("reads a suppression out of a block comment", () => {
			const source = [
				"/*",
				` * ${directive} missing-doc: declared for the bundle`,
				" */",
				"export const value = 1",
			].join("\n");
			expect(rulesOf(source, ["missing-doc"])).toEqual([]);
		});
	});

	test("reports a parameter without a @param tag", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param other - another value",
			" */",
			"export function run(value: number): void {}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", ["param-untagged"]);
		expect(rulesOf(source, ["param-untagged"]).sort()).toEqual([
			"param-mismatch",
			"param-untagged",
		]);
		const untagged = findings.find(
			(finding) => finding.rule === "param-untagged",
		);
		expect(untagged?.severity).toBe("warning");
		expect(untagged?.message).toContain("value");
	});

	test("reports a type parameter without a @typeParam tag", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param value - the value",
			" * @typeParam U - the value type",
			" */",
			"export function run<T, U>(value: T): void {}",
		].join("\n");
		expect(rulesOf(source, ["type-param-untagged"])).toEqual([
			"type-param-untagged",
		]);
	});

	test("keeps the parameter order rule off by default", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param second - the second value",
			" * @param first - the first value",
			" */",
			"export function run(first: number, second: number): void {}",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	test("reports @param tags out of the declaration order when enabled", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @param second - the second value",
			" * @param first - the first value",
			" */",
			"export function run(first: number, second: number): void {}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", ["param-order"]);
		expect(findings.map((finding) => finding.rule)).toEqual(["param-order"]);
		expect(findings[0]?.severity).toBe("warning");
	});

	test("keeps the returns rule off by default", () => {
		const source = [
			"/** Reads the value",
			" */",
			"export function read(): number {",
			"\treturn 1",
			"}",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	test("reports a missing @returns when the function returns a value", () => {
		const source = [
			"/** Reads the value",
			" */",
			"export function read(): number {",
			"\treturn 1",
			"}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", ["missing-returns"]);
		expect(findings.map((finding) => finding.rule)).toEqual([
			"missing-returns",
		]);
		expect(findings[0]?.severity).toBe("warning");
	});

	test("accepts @returns when the function returns a value", () => {
		const source = [
			"/** Reads the value",
			" *",
			" * @returns the value",
			" */",
			"export function read(): number {",
			"\treturn 1",
			"}",
		].join("\n");
		expect(scanSource(source, "src/sample.ts", ["missing-returns"])).toEqual(
			[],
		);
	});

	test("does not ask for @returns on a void function", () => {
		const source = [
			"/** Runs the task",
			" */",
			"export function run(): void {}",
			"/** Waits for the task",
			" */",
			"export async function wait(): Promise<void> {}",
		].join("\n");
		expect(scanSource(source, "src/sample.ts", ["missing-returns"])).toEqual(
			[],
		);
	});

	test("does not ask for @returns without a return type annotation", () => {
		const source = [
			"/** Reads the value",
			" */",
			"export function read() {",
			"\treturn 1",
			"}",
		].join("\n");
		expect(scanSource(source, "src/sample.ts", ["missing-returns"])).toEqual(
			[],
		);
	});

	test("drops a new rule finding that a suppression covers", () => {
		const source = [
			"// tsdoc-check-ignore param-untagged: the loader passes the value",
			"/** Runs the task",
			" *",
			" * @param other - another value",
			" */",
			"export function run(value: number): void {}",
		].join("\n");
		expect(rulesOf(source, ["param-untagged"])).toEqual(["param-mismatch"]);
	});

	test("reports an empty @deprecated as a syntax error", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @deprecated",
			" */",
			"export function run(): void {}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["tsdoc-syntax"]);
	});

	test("keeps the deprecation rule off by default", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @deprecated Use runAsync instead",
			" */",
			"export function run(): void {}",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	test("reports a @deprecated without a replacement when enabled", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @deprecated Use runAsync instead",
			" */",
			"export function run(): void {}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", [
			"deprecated-without-guidance",
		]);
		expect(findings.map((finding) => finding.rule)).toEqual([
			"deprecated-without-guidance",
		]);
		expect(findings[0]?.severity).toBe("warning");
	});

	test("accepts a @deprecated that links to the replacement", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @deprecated Use {@link runAsync} instead",
			" */",
			"export function run(): void {}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["deprecated-without-guidance"]),
		).toEqual([]);
	});

	test("accepts a @deprecated next to a @see tag", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @deprecated Use the async variant",
			" * @see runAsync for the replacement",
			" */",
			"export function run(): void {}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["deprecated-without-guidance"]),
		).toEqual([]);
	});
});

describe("orphan TSDoc", () => {
	test("accepts TSDoc for a property in an inline parameter object type", () => {
		const source = [
			"/** Runs the example",
			" *",
			" * @param options - options for the example",
			" */",
			"export function example(options: {",
			"\t/** Values to exclude",
			"\t */",
			"\texclude?: readonly string[];",
			"}): void {}",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	test("accepts TSDoc in an object literal inside the callee of a chained call", () => {
		const source = [
			"/** Builds the schema",
			" */",
			"export const schema = z",
			"\t.object({",
			"\t\t/** Issues returned by the operation",
			"\t\t */",
			"\t\tissues: z.array(z.string()),",
			"\t})",
			"\t.refine(() => true)",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	for (const extension of ["ts", "tsx"]) {
		test(`accepts a file-level TSDoc at the start of a .${extension} file`, () => {
			const source = [
				"/**",
				" * Shared helpers for reading SQLite rows",
				" */",
				"",
				"/** Reads text from a row",
				" */",
				"export function text(): string {",
				'\treturn ""',
				"}",
			].join("\n");
			expect(scanSource(source, `src/sample.${extension}`)).toEqual([]);
		});
	}

	test("accepts a standard file-level TSDoc with @packageDocumentation", () => {
		const source = [
			"/**",
			" * Shared helpers for reading SQLite rows",
			" *",
			" * @packageDocumentation",
			" */",
			"/** Reads text from a row",
			" */",
			"export function text(): string {",
			'\treturn ""',
			"}",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	test("reports an unattached TSDoc in the middle of a file", () => {
		const source = [
			"/** Reads text from a row",
			" */",
			"export function text(): string {",
			'\treturn ""',
			"}",
			"",
			"/** This comment belongs to neither the file nor a declaration",
			" */",
			"",
			"/** Reads a number from a row",
			" */",
			"export function number(): number {",
			"\treturn 0",
			"}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["orphan-doc"]);
	});

	test("reports a TSDoc comment that the next comment leaves behind", () => {
		const source = [
			"/**",
			" * The listing input",
			" */",
			"export interface Listing {",
			"\t/** the value read from the header",
			"\t */",
			"\tvalue: string;",
			"",
			"\t/** the reference to the session",
			"\t */",
			"",
			"\t/** the wait between the requests",
			"\t */",
			"\tintervalMs: number;",
			"}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts");
		expect(findings.map((finding) => finding.rule)).toEqual(["orphan-doc"]);
		expect(findings[0]?.line).toBe(9);
		expect(findings[0]?.severity).toBe("warning");
	});

	test("reports the first of two TSDoc comments stacked on one declaration", () => {
		const source = [
			"/**",
			" * The first description",
			" */",
			"/**",
			" * The second description",
			" */",
			"export const value = 1",
		].join("\n");
		expect(rulesOf(source)).toEqual(["orphan-doc"]);
	});

	test("reports a TSDoc comment left at the end of the file", () => {
		const source = [
			"/**",
			" * The value read by the loader",
			" */",
			"export const value = 1",
			"",
			"/**",
			" * The description left at the end",
			" */",
		].join("\n");
		expect(rulesOf(source)).toEqual(["orphan-doc"]);
	});

	test("reports a TSDoc comment that no statement can consume", () => {
		const source = [
			"/**",
			" * Renders the value",
			" */",
			"export function render(): void {",
			"\t/** the value to return",
			"\t */",
			"\treturn;",
			"}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["orphan-doc"]);
	});

	test("does not report a TSDoc comment attached to a declaration", () => {
		const source = [
			"/**",
			" * The value read by the loader",
			" */",
			"export const value = 1",
		].join("\n");
		expect(rulesOf(source)).toEqual([]);
	});

	test("does not report a block comment that is not a TSDoc comment", () => {
		const source = [
			"/* the value read by the loader */",
			"export const value = 1",
		].join("\n");
		expect(rulesOf(source, ["missing-doc"])).toEqual(["missing-doc"]);
	});

	test("does not attach a TSDoc comment across a trailing line comment", () => {
		const source = [
			"/** The value read by the loader */ // note",
			"export const value = 1",
		].join("\n");
		expect(rulesOf(source, ["missing-doc"])).toEqual([
			"missing-doc",
			"orphan-doc",
		]);
	});

	test("attaches a TSDoc comment that follows code on the same line", () => {
		const source = [
			"export const first = 1 /** The second value */",
			"export const second = 2",
		].join("\n");
		expect(rulesOf(source, ["missing-doc"])).toEqual(["missing-doc"]);
	});
});

describe("decorated declarations", () => {
	test("reads the TSDoc above the decorator of a class member", () => {
		const source = [
			"export class Client {",
			"\t/**",
			"\t * Loads the record",
			"\t */",
			"\t@logged()",
			"\tload(): void {}",
			"}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["missing-doc"], [], {
				"missing-doc": "all",
			}).map((finding) => [finding.rule, finding.line]),
		).toEqual([["missing-doc", 1]]);
	});

	test("reads the TSDoc above a decorator written before export", () => {
		const source = [
			"/**",
			" * The client",
			" */",
			"@injectable()",
			"export class Client {}",
		].join("\n");
		expect(rulesOf(source, ["missing-doc"])).toEqual([]);
	});
});

describe("object literal members", () => {
	test("checks a single-line doc on a property under the documented scope", () => {
		const source = [
			"/** Builds the schema",
			" */",
			"export const schema = z.object({",
			"\t/** the value */",
			"\tvalue: z.string(),",
			"})",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["single-line-doc"], [], {
				"single-line-doc": "documented",
			}).map((finding) => finding.rule),
		).toEqual(["single-line-doc"]);
	});

	test("keeps a single-line doc on a property by default", () => {
		const source = [
			"/** Builds the schema",
			" */",
			"export const schema = z.object({",
			"\t/** the value */",
			"\tvalue: z.string(),",
			"})",
		].join("\n");
		expect(scanSource(source, "src/sample.ts")).toEqual([]);
	});

	test("checks a doc on a property nested in another property value", () => {
		const source = [
			"/** Builds the config",
			" */",
			"export const config = {",
			"\t/** the section",
			"\t */",
			"\tsection: {",
			"\t\t/** the value */",
			"\t\tvalue: 1,",
			"\t},",
			"}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["single-line-doc"], [], {
				"single-line-doc": "documented",
			}).map((finding) => finding.rule),
		).toEqual(["single-line-doc"]);
	});

	test("checks a doc on a property inside an array element and a wrapper", () => {
		const source = [
			"/** Builds the list",
			" */",
			"export const list = [{",
			"\t/** the value */",
			"\tvalue: 1,",
			"}] as const",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["single-line-doc"], [], {
				"single-line-doc": "documented",
			}).map((finding) => finding.rule),
		).toEqual(["single-line-doc"]);
	});

	test("checks the contract of an object method under documented", () => {
		const source = [
			"/** Builds the api",
			" */",
			"export const api = {",
			"\t/** Reads the value",
			"\t *",
			"\t * @param other - another value",
			"\t */",
			"\tread(value: number): number {",
			"\t\treturn value",
			"\t},",
			"}",
		].join("\n");
		expect(
			scanSource(source, "src/sample.ts", ["param-untagged"], [], {
				"param-untagged": "documented",
			})
				.map((finding) => finding.rule)
				.sort(),
		).toEqual(["param-mismatch", "param-untagged"]);
	});
});

describe("member-doc", () => {
	const reported = (source: string) =>
		rulesOf(source, ["member-doc"]).filter((rule) => rule === "member-doc");

	test("reports a TSDoc comment on each kind of member", () => {
		const source = [
			"export interface Spec {",
			"\t/** a */",
			"\ta: string;",
			"}",
			"export type Alias = {",
			"\t/** b */",
			"\tb: string;",
			"};",
			"export class Box {",
			"\t/** c */",
			"\tc = 1;",
			"\t/** d */",
			"\td(): void {}",
			"}",
			"export const object = {",
			"\t/** e */",
			"\te: 1,",
			"};",
		].join("\n");
		expect(reported(source)).toHaveLength(5);
	});

	test("reports line and block comments at their own positions", () => {
		const source = [
			"export interface UsageAccount {",
			"\tkey: string;",
			"\t// Display identity of a logged-in account",
			"\tlabel?: string;",
			"\t/* False: history only, read-only, no live quota */",
			"\tloggedIn: boolean;",
			"\tisDefault: boolean;",
			"}",
		].join("\n");
		const findings = scanSource(source, "src/sample.ts", ["member-doc"]);
		expect(
			findings.map(({ rule, line, column }) => [rule, line, column]),
		).toEqual([
			["member-doc", 3, 2],
			["member-doc", 5, 2],
		]);
	});

	test("ignores declaration comments, directives, and preceding members' trailing comments", () => {
		const source = [
			"/** The spec */",
			"export interface Spec {",
			"\tfirst: string; // Notes on the first member",
			"\tsecond: string;",
			"\t// @ts-expect-error: declared in two places",
			"\tsecond: string;",
			"}",
		].join("\n");
		expect(reported(source)).toEqual([]);
	});

	test("honors an explicit suppression of an ordinary member comment", () => {
		const source = [
			"export interface Spec {",
			"\t// tsdoc-ignore member-doc: required by the generator",
			"\t// Read by the generator",
			"\tvalue: string;",
			"}",
		].join("\n");
		expect(rulesOf(source, ["member-doc"])).toEqual([]);
	});

	test("ignores a declaration inside a function body", () => {
		const source = [
			"export function run(): void {",
			"\t/** inner */",
			"\tconst value = 1;",
			"}",
		].join("\n");
		expect(reported(source)).toEqual([]);
	});
});

describe("disabled rules", () => {
	test("turns off a rule that is on by default", () => {
		const source = [
			"/** Runs the task",
			" *",
			" * @bogus",
			" */",
			"export function run(): void {}",
		].join("\n");
		expect(rulesOf(source)).toEqual(["tsdoc-tag"]);
		expect(scanSource(source, "src/sample.ts", [], ["tsdoc-tag"])).toEqual([]);
	});
});

describe("opt-in rules", () => {
	const triggers: Record<OptInRuleId, string> = {
		"blank-line-before-tags": [
			"/** Runs the task",
			" * @param value - the value to use",
			" */",
			"export function run(value: number): void {}",
		].join("\n"),
		"deprecated-without-guidance": [
			"/** Runs the task",
			" *",
			" * @deprecated Use runAsync instead",
			" */",
			"export function run(): void {}",
		].join("\n"),
		"member-doc": [
			"export interface Spec {",
			"\t/**",
			"\t * the flags",
			"\t */",
			"\tflags?: string[];",
			"}",
		].join("\n"),
		"missing-doc": "export const value = 1\n",
		"missing-returns": [
			"/** Reads the value",
			" */",
			"export function read(): number {",
			"\treturn 1",
			"}",
		].join("\n"),
		"param-order": [
			"/** Runs the task",
			" *",
			" * @param second - the second value",
			" * @param first - the first value",
			" */",
			"export function run(first: number, second: number): void {}",
		].join("\n"),
		"param-untagged": [
			"/** Runs the task",
			" */",
			"export function run(value: number): void {}",
		].join("\n"),
		"single-line-doc": "/** Runs the task */\nexport function run(): void {}\n",
		"type-param-untagged": [
			"/** Runs the task",
			" */",
			"export function run<T>(value: T): void {}",
		].join("\n"),
	};

	test("covers every opt-in rule", () => {
		expect(Object.keys(triggers).sort()).toEqual([...OPT_IN_RULE_IDS].sort());
	});

	test("keeps every opt-in rule off until it is enabled", () => {
		for (const rule of OPT_IN_RULE_IDS) {
			const source = triggers[rule];
			expect(rulesOf(source), rule).toEqual([]);
			expect(rulesOf(source, [rule]), rule).toEqual([rule]);
		}
	});
});
