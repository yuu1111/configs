import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createSourceSet } from "../../../src/engines/source/set";

function withTemporaryTree<T>(
	files: Record<string, string>,
	callback: (directory: string) => T,
): T {
	const directory = mkdtempSync(join(tmpdir(), "source-set-"));
	try {
		for (const [name, text] of Object.entries(files)) {
			const path = join(directory, name);
			mkdirSync(join(path, ".."), { recursive: true });
			writeFileSync(path, text, "utf8");
		}
		return callback(directory);
	} finally {
		rmSync(directory, { force: true, recursive: true });
	}
}

describe("source set", () => {
	test("collects each engine's extensions from one walk", () => {
		withTemporaryTree(
			{ "a.ts": "x", "b.md": "x", "sub/c.ts": "x" },
			(directory) => {
				const sources = createSourceSet();
				const relativeTo = (files: string[]) =>
					files.map((file) => relative(directory, file).split("\\").join("/"));
				expect(
					relativeTo(
						sources.collect(["."], {
							cwd: directory,
							extensions: new Set([".ts"]),
						}),
					),
				).toEqual(["a.ts", "sub/c.ts"]);
				writeFileSync(join(directory, "d.md"), "x", "utf8");
				expect(
					relativeTo(
						sources.collect(["."], {
							cwd: directory,
							extensions: new Set([".md"]),
							includes: ["**"],
						}),
					),
				).toEqual(["b.md"]);
			},
		);
	});

	test("parses a file once within a run", () => {
		withTemporaryTree({ "a.ts": "export const a = 1\n" }, (directory) => {
			const sources = createSourceSet();
			const file = join(directory, "a.ts");
			const first = sources.parse(file);
			writeFileSync(file, "export const b = (\n", "utf8");
			expect(sources.parse(file)).toBe(first);
			expect(sources.read(file)).toBe("export const a = 1\n");
		});
	});

	test("keeps a file with a syntax error out as null", () => {
		withTemporaryTree({ "a.ts": "function broken( {" }, (directory) => {
			expect(createSourceSet().parse(join(directory, "a.ts"))).toBeNull();
		});
	});
});
