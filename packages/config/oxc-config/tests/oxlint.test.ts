import { afterAll, describe, expect, test } from "bun:test";
import {
	cpSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { base, yamlOnly } from "../oxfmt";

const packageDirectory = resolve(import.meta.dir, "..");
const oxlintExecutable = resolve(
	import.meta.dir,
	"../../../../node_modules/.bin",
	process.platform === "win32" ? "oxlint.exe" : "oxlint",
);
const consumerDirectory = mkdtempSync(join(tmpdir(), "oxc-config-consumer-"));
const installed = join(
	consumerDirectory,
	"node_modules",
	"@yuu1111",
	"oxc-config",
);

interface Manifest {
	files: string[];
	exports: Record<string, unknown>;
}

const manifest: Manifest = JSON.parse(
	readFileSync(join(packageDirectory, "package.json"), "utf8"),
);
const build = Bun.spawnSync(
	[
		resolve(
			import.meta.dir,
			"../../../../node_modules/.bin",
			process.platform === "win32" ? "tsc.exe" : "tsc",
		),
		"-p",
		packageDirectory,
	],
	{ cwd: packageDirectory },
);
if (build.exitCode !== 0) {
	throw new Error(build.stdout.toString() + build.stderr.toString());
}
mkdirSync(installed, { recursive: true });
for (const entry of [...manifest.files, "package.json"]) {
	for (const path of new Bun.Glob(entry).scanSync({
		cwd: packageDirectory,
		onlyFiles: false,
	})) {
		cpSync(join(packageDirectory, path), join(installed, path), {
			recursive: true,
		});
	}
}
writeFileSync(
	join(consumerDirectory, "package.json"),
	'{ "type": "module" }\n',
);

afterAll(() => {
	rmSync(consumerDirectory, { recursive: true, force: true });
});

interface Diagnostic {
	code: string;
	message: string;
	severity: string;
}

let fixtureCount = 0;

function lint(
	source: string,
	presets: string[],
	extra: Record<string, unknown> = {},
	file = "fixture.ts",
) {
	fixtureCount += 1;
	const directory = join(consumerDirectory, `case-${fixtureCount}`);
	mkdirSync(join(directory, file, ".."), { recursive: true });
	writeFileSync(join(directory, file), source);
	writeFileSync(
		join(directory, ".oxlintrc.json"),
		JSON.stringify({
			extends: presets.map(
				(preset) => `../node_modules/@yuu1111/oxc-config/oxlint/${preset}.json`,
			),
			...extra,
		}),
	);
	const result = Bun.spawnSync([oxlintExecutable, "--format=json", file], {
		cwd: directory,
	});
	const output = result.stdout.toString();
	const parsed: { diagnostics: Diagnostic[] } = JSON.parse(output);
	return parsed.diagnostics.filter((diagnostic) =>
		diagnostic.code.startsWith("yuu1111("),
	);
}

function messages(diagnostics: Diagnostic[]): string[] {
	return diagnostics.map((diagnostic) => diagnostic.message);
}

function count(diagnostics: Diagnostic[], message: string): number {
	return diagnostics.filter((diagnostic) => diagnostic.message === message)
		.length;
}

describe("core preset", () => {
	test("placeholder implementations are errors and silent fallbacks are warnings", () => {
		const invalid = lint(
			`async function load() {
	throw new Error("Not implemented")
}

request.catch(() => null)
try {
	await loadRemote()
} catch (error) {
	console.error("Load failed", error)
}
`,
			["core"],
		);
		const valid = lint(
			`async function load() {
	throw new Error("The response body is missing")
}

request.catch(reportError)
`,
			["core"],
		);

		expect(
			invalid.find((d) => d.message === "Remove the placeholder implementation")
				?.severity,
		).toBe("error");
		expect(count(invalid, "Remove the placeholder implementation")).toBe(1);
		expect(
			count(
				invalid,
				"Do not leave incomplete implementations or silently replace failures",
			),
		).toBe(2);
		expect(valid).toEqual([]);
	});

	test("try blocks that return an empty value are reported", () => {
		const invalid = lint(
			`export function read() {
	try {
		return parse()
	} catch (error) {
		return []
	}
}
`,
			["core"],
		);
		expect(messages(invalid)).toEqual([
			"Do not leave incomplete implementations or silently replace failures",
		]);
	});

	test("type-safety bypasses", () => {
		const invalid = lint(
			`const data = value as unknown as User
const record = value as Record<string, unknown>
const parsed = JSON.parse(text) as User
const property = Reflect.get(object, "name")
const result = Reflect.apply(callback, undefined, [value])
const body = (await response.json()) as User
`,
			["core"],
		);
		const valid = lint(
			`const parsed: unknown = JSON.parse(text)
const checked = JSON.parse(text) as unknown
const data = UserSchema.parse(parsed)
const property = object.name
const keyed = Reflect.get(object, key)
`,
			["core"],
		);

		expect(
			invalid.find(
				(d) =>
					d.message === "Do not bypass type safety with a chained assertion",
			)?.severity,
		).toBe("error");
		expect(messages(invalid)).toEqual(
			expect.arrayContaining([
				"Validate the object shape instead of asserting a generic dictionary",
				"Validate parsed JSON before asserting its type",
				"Use direct property access when the property name is static",
				"Call the function directly when no receiver is required",
				"Validate the JSON response before asserting its type",
			]),
		);
		expect(valid).toEqual([]);
	});

	test("unsafe errno assertions", () => {
		const invalid = lint(
			`const first = (error as NodeJS.ErrnoException).code
const second = (error as NodeJS.ErrnoException)["code"]
`,
			["core"],
		);
		const valid = lint(
			`const optionalCode = (error as NodeJS.ErrnoException | null)?.code
const chainedCode = (error as NodeJS.ErrnoException)?.code
`,
			["core"],
		);

		expect(
			count(
				invalid,
				"Validate the error shape before reading errno properties",
			),
		).toBe(2);
		expect(valid).toEqual([]);
	});

	test("empty tests are warnings and tautological assertions are errors", () => {
		const invalid = lint(
			`test("empty", () => {}, 1000)
it("empty async", async function () {})
expect(result).toEqual(result)
expect(true).toBe(true)
`,
			["core"],
		);
		const valid = lint(
			`test("returns the result", () => {
	expect(result).toEqual(expected)
})
expect(1).toBe(2)
`,
			["core"],
		);

		expect(count(invalid, "Remove empty tests")).toBe(2);
		expect(
			invalid.find((d) => d.message === "Remove empty tests")?.severity,
		).toBe("warning");
		expect(count(invalid, "Remove tautological assertions")).toBe(2);
		expect(
			invalid.find((d) => d.message === "Remove tautological assertions")
				?.severity,
		).toBe("error");
		expect(valid).toEqual([]);
	});

	test("pass-through wrappers", () => {
		const invalid = lint(
			`const load = (id) => fetchUser(id)
const loadAsync = async (id) => await fetchUser(id)
`,
			["core"],
		);
		const valid = lint(
			`const load = (id) => {
	assertValidId(id)
	return fetchUser(id)
}
const scaled = (value) => scale(value, 2)
const typed = (table: Table) => sql.raw(table)
`,
			["core"],
		);

		expect(
			count(invalid, "Remove pass-through wrappers that add no behavior"),
		).toBe(2);
		expect(valid).toEqual([]);
	});

	test("ternaries used for side effects", () => {
		const invalid = lint(
			`flag ? enable() : disable()
mode === "a" ? start() : stop()
`,
			["core"],
		);
		const valid = lint(
			`const label = flag ? "on" : "off"
const value = first() ?? second()
`,
			["core"],
		);

		expect(
			count(
				invalid,
				"Use an if/else statement instead of a ternary operator for side effects",
			),
		).toBe(2);
		expect(valid).toEqual([]);
	});

	test("forwarding exports", () => {
		const invalid = lint(
			`const forwarded = 1
export default forwarded
export const wrapped = forwarded
export type Alias = Forwarded
`,
			["core"],
		);
		const valid = lint(
			`const value = 1
export { value }
export const doubled = value * 2
export type Shape = { value: number }
export type Items = Array<Item>
`,
			["core"],
		);

		expect(count(invalid, "Re-export is prohibited")).toBe(3);
		expect(valid).toEqual([]);
	});
});

describe("network preset", () => {
	test("fetch calls without a signal", () => {
		const invalid = lint(
			`export async function load(url: string, init: RequestInit) {
	await fetch(url)
	return fetch(url, { method: "POST" })
}
`,
			["network"],
		);
		const valid = lint(
			`export async function load(url: string, signal: AbortSignal, init: RequestInit) {
	await fetch(url, { signal })
	await fetch(url, init)
	return fetch(url, { signal: AbortSignal.timeout(1000) })
}
`,
			["network"],
		);

		expect(count(invalid, "Pass an AbortSignal to external fetch calls")).toBe(
			2,
		);
		expect(valid).toEqual([]);
	});

	test("AbortController timeout cleanup", () => {
		const invalid = lint(
			`async function load(url: string, timeoutMs: number) {
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(), timeoutMs)
	return fetch(url, { signal: controller.signal })
}

const loadArrow = async (url: string, timeoutMs: number) => {
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(), timeoutMs)
	return fetch(url, { signal: controller.signal })
}

async function clearsAnotherTimer(url: string, other: number) {
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(), 1000)
	clearTimeout(other)
	return fetch(url, { signal: controller.signal })
}
`,
			["network"],
		);
		const valid = lint(
			`async function load(url: string, timeoutMs: number) {
	const controller = new AbortController()
	const timeout = setTimeout(() => controller.abort(), timeoutMs)
	try {
		return await fetch(url, { signal: controller.signal })
	} finally {
		clearTimeout(timeout)
	}
}
`,
			["network"],
		);

		expect(
			count(
				invalid,
				"Clear the AbortController timeout after using its signal",
			),
		).toBe(3);
		expect(valid).toEqual([]);
	});
});

describe("discord preset", () => {
	test("dynamic content without an allowedMentions policy", () => {
		const invalid = lint(
			`interaction.update(content)
interaction.reply(\`Hello \${name}\`)
interaction.update({ content })
interaction.followUp({ content: text })
`,
			["discord"],
		);
		const valid = lint(
			`interaction.update({ content, allowedMentions: { parse: [] } })
interaction.reply("static")
createHash("sha256").update(content)
crypto.createHash("sha256").update(content)
`,
			["discord"],
		);

		expect(
			count(
				invalid,
				"Wrap dynamic Discord content in a payload that disables mentions",
			),
		).toBe(2);
		expect(
			count(
				invalid,
				"Set allowedMentions when sending dynamic Discord content",
			),
		).toBe(2);
		expect(valid).toEqual([]);
	});
});

describe("scoped rules", () => {
	const scoped = (rule: string) => ({
		overrides: [
			{ files: ["src/modules/**"], rules: { [`yuu1111/${rule}`]: "error" } },
		],
	});

	test("adapter imports are reported only inside the scoped layer", () => {
		const source = `import { query } from "../../integrations/d1/query"
import { decide } from "./decide"
export const run = () => query(decide())
`;
		const inside = lint(
			source,
			["scoped"],
			scoped("no-adapter-import"),
			"src/modules/auth/load.ts",
		);
		const outside = lint(
			source,
			["scoped"],
			scoped("no-adapter-import"),
			"src/adapters/load.ts",
		);

		expect(messages(inside)).toEqual([
			"Import the port instead of the adapter module",
		]);
		expect(outside).toEqual([]);
	});

	test("direct Response construction is reported only inside the scoped layer", () => {
		const source = `export const a = (body: unknown) => Response.json(body)
export const b = (body: string) => new Response(body)
export const c = (url: string) => Response.redirect(url, 302)
export const d = (body: unknown) => jsonResponse(body)
`;
		const inside = lint(
			source,
			["scoped"],
			scoped("no-direct-response"),
			"src/modules/routes.ts",
		);
		const outside = lint(
			source,
			["scoped"],
			scoped("no-direct-response"),
			"src/helpers/routes.ts",
		);

		expect(
			count(inside, "Build the response with the shared response helper"),
		).toBe(3);
		expect(outside).toEqual([]);
	});

	test("the scoped preset turns no rule on by itself", () => {
		expect(
			lint("import { x } from './adapters/x'\nnew Response(x)\n", ["scoped"]),
		).toEqual([]);
	});
});

describe("presets", () => {
	test("every plugin rule belongs to exactly one preset", async () => {
		const plugin: { default: { rules: Record<string, unknown> } } =
			await import("../oxlint/plugin");
		const scopedRules = ["no-adapter-import", "no-direct-response"];
		const listed: string[] = [...scopedRules];
		for (const preset of ["core", "network", "discord"]) {
			const config: { rules: Record<string, string> } = JSON.parse(
				readFileSync(
					join(packageDirectory, "oxlint", `${preset}.json`),
					"utf8",
				),
			);
			listed.push(
				...Object.keys(config.rules).map((rule) =>
					rule.replace(/^yuu1111\//, ""),
				),
			);
		}

		expect(listed.sort()).toEqual(Object.keys(plugin.default.rules).sort());
		expect(new Set(listed).size).toBe(listed.length);
	});

	test("the base preset reports deprecated APIs and correctness problems", () => {
		fixtureCount += 1;
		const directory = join(consumerDirectory, `case-${fixtureCount}`);
		mkdirSync(directory);
		writeFileSync(
			join(directory, "fixture.ts"),
			"if (value == NaN) {\n\tthrow new Error('x')\n}\n",
		);
		writeFileSync(
			join(directory, ".oxlintrc.json"),
			JSON.stringify({
				extends: ["../node_modules/@yuu1111/oxc-config/oxlint/base.json"],
			}),
		);
		const result = Bun.spawnSync(
			[oxlintExecutable, "--format=json", "fixture.ts"],
			{ cwd: directory },
		);
		const parsed: { diagnostics: Diagnostic[] } = JSON.parse(
			result.stdout.toString(),
		);

		expect(parsed.diagnostics.map((d) => d.code)).toContain(
			"eslint(use-isnan)",
		);
		expect(result.exitCode).not.toBe(0);
	});

	test("the base preset reports a floating promise as an error", () => {
		const directory = mkdtempSync(join(packageDirectory, ".fixture-"));
		try {
			writeFileSync(
				join(directory, "fixture.ts"),
				"declare function load(): Promise<number>;\nexport function run() {\n\tload();\n}\n",
			);
			writeFileSync(
				join(directory, "tsconfig.json"),
				JSON.stringify({ compilerOptions: { strict: true } }),
			);
			writeFileSync(
				join(directory, ".oxlintrc.json"),
				JSON.stringify({ extends: [join(installed, "oxlint", "base.json")] }),
			);
			const result = Bun.spawnSync(
				[oxlintExecutable, "--type-aware", "--format=json", "fixture.ts"],
				{ cwd: directory },
			);
			const parsed: { diagnostics: Diagnostic[] } = JSON.parse(
				result.stdout.toString(),
			);
			const floating = parsed.diagnostics.find(
				(diagnostic) => diagnostic.code === "typescript(no-floating-promises)",
			);

			expect(floating?.severity).toBe("error");
		} finally {
			rmSync(directory, { recursive: true, force: true });
		}
	});
});

describe("oxfmt presets", () => {
	test("yamlOnly formats YAML with the shared options and leaves other files alone", async () => {
		const directory = join(consumerDirectory, "oxfmt");
		mkdirSync(join(directory, "nested"), { recursive: true });
		writeFileSync(
			join(directory, "oxfmt.config.ts"),
			'import { yamlOnly } from "@yuu1111/oxc-config/oxfmt";\nexport default yamlOnly;\n',
		);
		writeFileSync(join(directory, "nested", "a.yaml"), "a:    1\n");
		writeFileSync(join(directory, "nested", "b.ts"), "const a = {b:1}\n");
		cpSync(
			join(consumerDirectory, "node_modules"),
			join(directory, "node_modules"),
			{ recursive: true },
		);
		writeFileSync(join(directory, "package.json"), '{ "type": "module" }\n');
		const oxfmtExecutable = oxlintExecutable.replace(
			/oxlint(\.exe)?$/,
			(_, ext = "") => `oxfmt${ext}`,
		);
		const result = Bun.spawnSync([oxfmtExecutable, "--write", "."], {
			cwd: directory,
		});

		expect(result.exitCode, result.stderr.toString()).toBe(0);
		expect(readFileSync(join(directory, "nested", "a.yaml"), "utf8")).toBe(
			"a: 1\n",
		);
		expect(readFileSync(join(directory, "nested", "b.ts"), "utf8")).toBe(
			"const a = {b:1}\n",
		);
		expect(yamlOnly).toMatchObject(base);
	});
});

test("package.json exports point at published files", () => {
	for (const target of Object.values(manifest.exports)) {
		const path =
			typeof target === "string"
				? target
				: (target as { default: string }).default;
		expect(
			manifest.files.some((entry) =>
				path.replace(/^\.\//, "").startsWith(entry),
			) || path === "./package.json",
		).toBe(true);
	}
});
