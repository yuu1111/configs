import type { Context, ESTree, Plugin, Rule, Visitor } from "@oxlint/plugins";

type Identifier = Extract<ESTree.Node, { type: "Identifier" }>;
type Property = Extract<ESTree.ObjectPropertyKind, { type: "Property" }>;
type Reportable = ESTree.Node | null | undefined;

const DIAGNOSTIC_KEYS = new Set(["parent", "range", "start", "end", "loc"]);

function isNode(value: unknown): value is ESTree.Node {
	return (
		typeof value === "object" &&
		value !== null &&
		"type" in value &&
		typeof value.type === "string"
	);
}

function some(
	node: ESTree.Node,
	predicate: (candidate: ESTree.Node) => boolean,
): boolean {
	if (predicate(node)) {
		return true;
	}
	for (const [key, value] of Object.entries(node)) {
		if (DIAGNOSTIC_KEYS.has(key)) {
			continue;
		}
		const children: unknown[] = Array.isArray(value) ? value : [value];
		for (const child of children) {
			if (isNode(child) && some(child, predicate)) {
				return true;
			}
		}
	}
	return false;
}

function isIdentifier(node: Reportable, name?: string): node is Identifier {
	return (
		node?.type === "Identifier" && (name === undefined || node.name === name)
	);
}

function propertyName(node: Reportable): string | undefined {
	if (node?.type !== "MemberExpression") {
		return undefined;
	}
	if (!node.computed && node.property.type === "Identifier") {
		return node.property.name;
	}
	if (
		node.computed &&
		node.property.type === "Literal" &&
		typeof node.property.value === "string"
	) {
		return node.property.value;
	}
	return undefined;
}

function isMemberCall(
	node: Reportable,
	objectName: string,
	method: string,
): boolean {
	return (
		node?.type === "CallExpression" &&
		node.callee.type === "MemberExpression" &&
		propertyName(node.callee) === method &&
		isIdentifier(node.callee.object, objectName)
	);
}

function typeArgumentsOf(node: Reportable): ESTree.TSType[] {
	return node?.type === "TSTypeReference"
		? (node.typeArguments?.params ?? [])
		: [];
}

function isTypeReference(
	node: Reportable,
	name: string,
): node is ESTree.TSTypeReference {
	return node?.type === "TSTypeReference" && isIdentifier(node.typeName, name);
}

function keyName(property: ESTree.ObjectPropertyKind): string | undefined {
	if (property.type !== "Property") {
		return undefined;
	}
	if (!property.computed && property.key.type === "Identifier") {
		return property.key.name;
	}
	if (
		property.key.type === "Literal" &&
		typeof property.key.value === "string"
	) {
		return property.key.value;
	}
	return undefined;
}

function findProperty(
	object: ESTree.ObjectExpression,
	name: string,
): Property | undefined {
	return object.properties.find(
		(property): property is Property => keyName(property) === name,
	);
}

function isEmptyValue(node: Reportable): boolean {
	return (
		(node?.type === "Literal" && node.value === null && node.raw === "null") ||
		(node?.type === "ArrayExpression" && node.elements.length === 0) ||
		(node?.type === "ObjectExpression" && node.properties.length === 0)
	);
}

function isEmptyBlock(
	node: Reportable,
	sourceCode: Context["sourceCode"],
): boolean {
	return (
		node?.type === "BlockStatement" &&
		sourceCode.getText(node).replace(/\s/g, "") === "{}"
	);
}

function isFunction(
	node: Reportable,
): node is ESTree.ArrowFunctionExpression | ESTree.Function {
	return (
		node?.type === "ArrowFunctionExpression" ||
		node?.type === "FunctionExpression"
	);
}

function nearestFunctionBody(node: ESTree.Node): ESTree.FunctionBody | undefined {
	for (let current = node.parent; current; current = current.parent) {
		if (
			current.type === "FunctionDeclaration" ||
			current.type === "FunctionExpression" ||
			current.type === "ArrowFunctionExpression"
		) {
			return current.body?.type === "BlockStatement" ? current.body : undefined;
		}
	}
	return undefined;
}

function rule(
	description: string,
	create: (context: Context) => Visitor,
): Rule {
	return { meta: { type: "problem", docs: { description } }, create };
}

const noReexports = rule(
	"Disallow exports that only forward an existing binding",
	(context) => {
		const report = (node: ESTree.Node) =>
			context.report({ node, message: "Re-export is prohibited" });
		return {
			ExportDefaultDeclaration(node) {
				if (isIdentifier(node.declaration)) {
					report(node);
				}
			},
			ExportNamedDeclaration(node) {
				const declaration = node.declaration;
				if (declaration?.type === "VariableDeclaration") {
					if (
						declaration.declarations.some((declarator) =>
							isIdentifier(declarator.init),
						)
					) {
						report(node);
					}
					return;
				}
				if (
					declaration?.type === "TSTypeAliasDeclaration" &&
					declaration.typeParameters == null &&
					declaration.typeAnnotation.type === "TSTypeReference" &&
					isIdentifier(declaration.typeAnnotation.typeName) &&
					typeArgumentsOf(declaration.typeAnnotation).length === 0
				) {
					report(node);
				}
			},
		};
	},
);

const PLACEHOLDER = /not[ -]?implemented|todo|coming soon/i;

const noPlaceholderImplementation = rule(
	"Disallow placeholder implementations",
	(context) => ({
		ThrowStatement(node) {
			if (
				node.argument.type === "NewExpression" &&
				isIdentifier(node.argument.callee) &&
				PLACEHOLDER.test(context.sourceCode.getText(node))
			) {
				context.report({
					node,
					message: "Remove the placeholder implementation",
				});
			}
		},
	}),
);

const SILENT_FALLBACK =
	"Do not leave incomplete implementations or silently replace failures";
const CONSOLE_METHODS = new Set(["debug", "error", "info", "log", "warn"]);

const noIncompleteImplementation = rule(
	"Disallow handlers that silently replace failures",
	(context) => ({
		CallExpression(node) {
			if (
				propertyName(node.callee) !== "catch" ||
				node.arguments.length !== 1
			) {
				return;
			}
			const [handler] = node.arguments;
			if (
				handler?.type === "ArrowFunctionExpression" &&
				handler.params.length <= 1 &&
				handler.params.every((param) => isIdentifier(param)) &&
				handler.body.type !== "BlockStatement" &&
				isEmptyValue(handler.body)
			) {
				context.report({ node, message: SILENT_FALLBACK });
			}
		},
		TryStatement(node) {
			const statements = node.handler?.body.body ?? [];
			const [only] = statements;
			if (
				node.finalizer == null &&
				node.handler?.param != null &&
				statements.length === 1 &&
				only?.type === "ReturnStatement" &&
				isEmptyValue(only.argument)
			) {
				context.report({ node, message: SILENT_FALLBACK });
			}
		},
		CatchClause(node) {
			const statements = node.body.body;
			const [only] = statements;
			if (statements.length !== 1 || only?.type !== "ExpressionStatement") {
				return;
			}
			const call = only.expression;
			if (call.type !== "CallExpression") {
				return;
			}
			const method = propertyName(call.callee);
			if (
				call.callee.type === "MemberExpression" &&
				isIdentifier(call.callee.object, "console") &&
				method !== undefined &&
				CONSOLE_METHODS.has(method)
			) {
				context.report({ node, message: SILENT_FALLBACK });
			}
		},
	}),
);

const noDoubleAssertion = rule(
	"Disallow chained type assertions through unknown",
	(context) => ({
		TSAsExpression(node) {
			if (
				node.expression.type === "TSAsExpression" &&
				node.expression.typeAnnotation.type === "TSUnknownKeyword"
			) {
				context.report({
					node,
					message: "Do not bypass type safety with a chained assertion",
				});
			}
		},
	}),
);

function isJsonCall(node: Reportable): boolean {
	return (
		node?.type === "CallExpression" &&
		propertyName(node.callee) === "json" &&
		node.arguments.length === 0
	);
}

const noTypeSafetyBypass = rule(
	"Disallow unchecked assertions and needless reflection",
	(context) => ({
		TSAsExpression(node) {
			const type = node.typeAnnotation;
			const expression = node.expression;
			const [first, second] = typeArgumentsOf(type);
			if (
				isTypeReference(type, "Record") &&
				first?.type === "TSStringKeyword" &&
				second?.type === "TSUnknownKeyword"
			) {
				context.report({
					node,
					message:
						"Validate the object shape instead of asserting a generic dictionary",
				});
				return;
			}
			if (
				isMemberCall(expression, "JSON", "parse") &&
				type.type !== "TSUnknownKeyword"
			) {
				context.report({
					node,
					message: "Validate parsed JSON before asserting its type",
				});
				return;
			}
			if (
				(isJsonCall(expression) && isTypeReference(type, "Promise")) ||
				(expression.type === "AwaitExpression" &&
					isJsonCall(expression.argument) &&
					type.type !== "TSUnknownKeyword")
			) {
				context.report({
					node,
					message: "Validate the JSON response before asserting its type",
				});
			}
		},
		CallExpression(node) {
			const args = node.arguments;
			const [, second, third] = args;
			if (
				isMemberCall(node, "Reflect", "get") &&
				args.length === 2 &&
				second?.type === "Literal" &&
				typeof second.value === "string"
			) {
				context.report({
					node,
					message:
						"Use direct property access when the property name is static",
				});
				return;
			}
			if (
				isMemberCall(node, "Reflect", "apply") &&
				args.length === 3 &&
				isIdentifier(second, "undefined") &&
				third?.type === "ArrayExpression"
			) {
				context.report({
					node,
					message: "Call the function directly when no receiver is required",
				});
			}
		},
	}),
);

const noUnsafeErrnoAssertion = rule(
	"Disallow reading errno fields through an unchecked assertion",
	(context) => ({
		MemberExpression(node) {
			const object = node.object;
			if (
				!node.optional &&
				propertyName(node) === "code" &&
				object.type === "TSAsExpression" &&
				object.typeAnnotation.type === "TSTypeReference" &&
				context.sourceCode.getText(object.typeAnnotation) ===
					"NodeJS.ErrnoException"
			) {
				context.report({
					node,
					message: "Validate the error shape before reading errno properties",
				});
			}
		},
	}),
);

const TEST_FUNCTIONS = new Set(["test", "it"]);
const SAME_VALUE_MATCHERS = new Set(["toBe", "toEqual", "toStrictEqual"]);

const noMeaninglessTest = rule("Disallow empty tests", (context) => ({
	CallExpression(node) {
		const [, body] = node.arguments;
		if (
			isIdentifier(node.callee) &&
			TEST_FUNCTIONS.has(node.callee.name) &&
			isFunction(body) &&
			body.params.length === 0 &&
			isEmptyBlock(body.body, context.sourceCode)
		) {
			context.report({ node, message: "Remove empty tests" });
		}
	},
}));

function isComparable(value: ESTree.Argument): boolean {
	return (
		value.type === "Identifier" ||
		(value.type === "Literal" && !("regex" in value && value.regex !== undefined))
	);
}

const noTautologicalAssertion = rule(
	"Disallow assertions that compare a value with itself",
	(context) => ({
		CallExpression(node) {
			const callee = node.callee;
			const matcher = propertyName(callee);
			if (
				callee.type !== "MemberExpression" ||
				matcher === undefined ||
				!SAME_VALUE_MATCHERS.has(matcher) ||
				node.arguments.length !== 1
			) {
				return;
			}
			const expectCall = callee.object;
			if (
				expectCall.type !== "CallExpression" ||
				!isIdentifier(expectCall.callee, "expect") ||
				expectCall.arguments.length !== 1
			) {
				return;
			}
			const [actual] = expectCall.arguments;
			const [expected] = node.arguments;
			if (
				actual !== undefined &&
				expected !== undefined &&
				isComparable(actual) &&
				context.sourceCode.getText(actual) ===
					context.sourceCode.getText(expected)
			) {
				context.report({ node, message: "Remove tautological assertions" });
			}
		},
	}),
);

const noUselessAbstraction = rule(
	"Disallow pass-through wrappers",
	(context) => ({
		VariableDeclaration(node) {
			if (node.kind !== "const" || node.declarations.length !== 1) {
				return;
			}
			const wrapper = node.declarations[0]?.init;
			if (
				wrapper?.type !== "ArrowFunctionExpression" ||
				wrapper.params.length !== 1
			) {
				return;
			}
			const [param] = wrapper.params;
			if (!isIdentifier(param) || param.typeAnnotation != null) {
				return;
			}
			const body =
				wrapper.async && wrapper.body.type === "AwaitExpression"
					? wrapper.body.argument
					: wrapper.body;
			if (
				body.type === "CallExpression" &&
				body.arguments.length === 1 &&
				isIdentifier(body.arguments[0], param.name)
			) {
				context.report({
					node,
					message: "Remove pass-through wrappers that add no behavior",
				});
			}
		},
	}),
);

const noTernaryStatement = rule(
	"Disallow ternaries used as statements",
	(context) => ({
		ExpressionStatement(node) {
			if (node.expression.type === "ConditionalExpression") {
				context.report({
					node,
					message:
						"Use an if/else statement instead of a ternary operator for side effects",
				});
			}
		},
	}),
);

const requireFetchAbortSignal = rule(
	"Require an AbortSignal on fetch calls",
	(context) => ({
		CallExpression(node) {
			if (!isIdentifier(node.callee, "fetch")) {
				return;
			}
			const [, init] = node.arguments;
			if (
				node.arguments.length === 1 ||
				(node.arguments.length === 2 &&
					init?.type === "ObjectExpression" &&
					findProperty(init, "signal") === undefined)
			) {
				context.report({
					node,
					message: "Pass an AbortSignal to external fetch calls",
				});
			}
		},
	}),
);

function abortedController(init: Reportable): string | undefined {
	if (
		init?.type !== "CallExpression" ||
		!isIdentifier(init.callee, "setTimeout") ||
		init.arguments.length !== 2
	) {
		return undefined;
	}
	const [callback] = init.arguments;
	if (
		callback?.type !== "ArrowFunctionExpression" ||
		callback.params.length !== 0 ||
		callback.body.type !== "CallExpression"
	) {
		return undefined;
	}
	const callee = callback.body.callee;
	if (
		propertyName(callee) !== "abort" ||
		callee.type !== "MemberExpression" ||
		!isIdentifier(callee.object)
	) {
		return undefined;
	}
	return callee.object.name;
}

const requireAbortTimeoutCleanup = rule(
	"Require clearing the timer that aborts a fetch",
	(context) => ({
		VariableDeclaration(node) {
			if (node.kind !== "const" || node.declarations.length !== 1) {
				return;
			}
			const [declarator] = node.declarations;
			const controller = abortedController(declarator?.init);
			const scope = nearestFunctionBody(node);
			if (
				declarator === undefined ||
				controller === undefined ||
				!isIdentifier(declarator.id) ||
				scope === undefined
			) {
				return;
			}
			const timer = declarator.id.name;
			const usesSignal = some(scope, (candidate) => {
				if (
					candidate.type !== "CallExpression" ||
					!isIdentifier(candidate.callee, "fetch")
				) {
					return false;
				}
				const init = candidate.arguments[1];
				if (init?.type !== "ObjectExpression") {
					return false;
				}
				const signal = findProperty(init, "signal")?.value;
				return (
					signal?.type === "MemberExpression" &&
					propertyName(signal) === "signal" &&
					isIdentifier(signal.object, controller)
				);
			});
			const clears = some(
				scope,
				(candidate) =>
					candidate.type === "CallExpression" &&
					isIdentifier(candidate.callee, "clearTimeout") &&
					isIdentifier(candidate.arguments[0], timer),
			);
			if (usesSignal && !clears) {
				context.report({
					node,
					message: "Clear the AbortController timeout after using its signal",
				});
			}
		},
	}),
);

const DISCORD_METHODS = new Set([
	"reply",
	"send",
	"editReply",
	"followUp",
	"update",
]);

function isCreateHash(node: Reportable): boolean {
	return (
		node?.type === "CallExpression" &&
		(isIdentifier(node.callee, "createHash") ||
			propertyName(node.callee) === "createHash")
	);
}

function isDynamic(node: Reportable): boolean {
	return node?.type === "Identifier" || node?.type === "TemplateLiteral";
}

const noUnsafeDynamicDiscordMessage = rule(
	"Require an allowedMentions policy for dynamic Discord content",
	(context) => ({
		CallExpression(node) {
			const method = propertyName(node.callee);
			if (
				method === undefined ||
				!DISCORD_METHODS.has(method) ||
				node.callee.type !== "MemberExpression" ||
				node.callee.computed ||
				isCreateHash(node.callee.object)
			) {
				return;
			}
			if (node.arguments.length !== 1) {
				return;
			}
			const [payload] = node.arguments;
			if (isDynamic(payload)) {
				context.report({
					node,
					message:
						"Wrap dynamic Discord content in a payload that disables mentions",
				});
				return;
			}
			if (
				payload?.type === "ObjectExpression" &&
				isDynamic(findProperty(payload, "content")?.value) &&
				findProperty(payload, "allowedMentions") === undefined
			) {
				context.report({
					node,
					message: "Set allowedMentions when sending dynamic Discord content",
				});
			}
		},
	}),
);

const ADAPTER_PATH = /(?:integrations|adapters)\//;

const noAdapterImport = rule(
	"Disallow importing adapter modules from a scoped layer",
	(context) => ({
		ImportDeclaration(node) {
			if (ADAPTER_PATH.test(node.source.value)) {
				context.report({
					node,
					message: "Import the port instead of the adapter module",
				});
			}
		},
	}),
);

const noDirectResponse = rule(
	"Disallow constructing a Response outside the shared helper",
	(context) => {
		const report = (node: ESTree.Node) =>
			context.report({
				node,
				message: "Build the response with the shared response helper",
			});
		return {
			NewExpression(node) {
				if (isIdentifier(node.callee, "Response")) {
					report(node);
				}
			},
			CallExpression(node) {
				const count = node.arguments.length;
				if (
					(isMemberCall(node, "Response", "json") ||
						isMemberCall(node, "Response", "redirect")) &&
					count >= 1 &&
					count <= 2
				) {
					report(node);
				}
			},
		};
	},
);

const plugin: Plugin = {
	meta: { name: "yuu1111" },
	rules: {
		"no-reexports": noReexports,
		"no-placeholder-implementation": noPlaceholderImplementation,
		"no-incomplete-implementation": noIncompleteImplementation,
		"no-double-assertion": noDoubleAssertion,
		"no-type-safety-bypass": noTypeSafetyBypass,
		"no-unsafe-errno-assertion": noUnsafeErrnoAssertion,
		"no-meaningless-test": noMeaninglessTest,
		"no-tautological-assertion": noTautologicalAssertion,
		"no-useless-abstraction": noUselessAbstraction,
		"no-ternary-statement": noTernaryStatement,
		"require-fetch-abort-signal": requireFetchAbortSignal,
		"require-abort-timeout-cleanup": requireAbortTimeoutCleanup,
		"no-unsafe-dynamic-discord-message": noUnsafeDynamicDiscordMessage,
		"no-adapter-import": noAdapterImport,
		"no-direct-response": noDirectResponse,
	},
};

export default plugin;
