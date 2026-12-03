import { describe, expect, test } from "bun:test";
import {
	leadingComments,
	nodeStart,
	parseSource,
} from "../../../src/engines/source/parse";
import { positionAt } from "../../../src/engines/source/position";

function commentsBefore(source: string, marker: string): string[] {
	const parsed = parseSource(source, "sample.ts");
	if (parsed === null) {
		throw new Error("sample.ts must parse");
	}
	return leadingComments(parsed.comments, source, source.indexOf(marker)).map(
		(comment) => comment.value,
	);
}

describe("parsing", () => {
	test("returns null for a file with a syntax error", () => {
		expect(parseSource("function broken( {", "sample.ts")).toBeNull();
	});

	test("reads JSX only in jsx and tsx files", () => {
		expect(parseSource("const a = <div />", "sample.tsx")).not.toBeNull();
		expect(parseSource("const a = <div />", "sample.jsx")).not.toBeNull();
		expect(parseSource("const a = <div />", "sample.js")).toBeNull();
	});

	test("reads a declaration file that holds an implementation", () => {
		expect(
			parseSource("export function f() { return 1 }", "sample.d.ts"),
		).not.toBeNull();
	});

	test("starts an exported class at the decorator written before export", () => {
		const parsed = parseSource("@dec export class A {}", "sample.ts");
		const statement = parsed?.program.body[0];
		expect(statement === undefined ? null : nodeStart(statement)).toBe(0);
	});
});

describe("leading comments", () => {
	test("collects the comments separated only by whitespace", () => {
		const source =
			"const a = 1 /* tail */\n// first\n/** doc */\nconst b = 2\n";
		expect(commentsBefore(source, "const b")).toEqual([
			" tail ",
			" first",
			"* doc ",
		]);
	});

	test("stops at code between a comment and the node", () => {
		const source = "/** doc */\nconst a = 1\nconst b = 2\n";
		expect(commentsBefore(source, "const b")).toEqual([]);
	});

	test("ignores a comment that ends after the node starts", () => {
		const source = "const a = /* inner */ 1\n";
		expect(commentsBefore(source, "const a")).toEqual([]);
	});
});

describe("positions", () => {
	test("counts lines and columns from one", () => {
		const source = "ab\ncd\n";
		expect(positionAt(source, 0)).toEqual({ column: 1, line: 1 });
		expect(positionAt(source, 4)).toEqual({ column: 2, line: 2 });
	});

	test("clamps an offset outside the source", () => {
		expect(positionAt("ab", 10)).toEqual({ column: 3, line: 1 });
		expect(positionAt("ab", -1)).toEqual({ column: 1, line: 1 });
	});
});
