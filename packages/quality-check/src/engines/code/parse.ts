import type { Node, Program, VariableDeclarator } from "oxc-parser";
import { nodeStart } from "../source/parse";
import { type Position, positionAt } from "../source/position";
import type { DefinitionKind } from "./rules";

/**
 * 空行で区切る対象になる定義1件の種類と名前と原文上の範囲
 */
export interface Definition extends Position {
	end: number;
	kind: DefinitionKind;
	name: string;
	start: number;
}

/**
 * 同じ並びの中で隣接する定義の組
 */
export interface DefinitionPair {
	next: Definition;
	previous: Definition;
}

interface Candidate {
	end: number;
	kind: DefinitionKind;
	name: string;
	start: number;
}

function isNode(value: unknown): value is Node {
	return (
		typeof value === "object" &&
		value !== null &&
		typeof (value as { type?: unknown }).type === "string"
	);
}

function memberName(key: Node, fallback: string): string {
	if (key.type === "Identifier") {
		return key.name;
	}
	if (key.type === "PrivateIdentifier") {
		return `#${key.name}`;
	}
	if (
		key.type === "Literal" &&
		(typeof key.value === "string" || typeof key.value === "number")
	) {
		return String(key.value);
	}
	return fallback;
}

function methodKind(kind: string): DefinitionKind {
	if (kind === "constructor") {
		return "constructor";
	}
	if (kind === "get") {
		return "getter";
	}
	if (kind === "set") {
		return "setter";
	}
	return "method";
}

function entityName(id: Node): string {
	if (id.type === "Identifier") {
		return id.name;
	}
	if (id.type === "ThisExpression") {
		return "this";
	}
	if (id.type === "TSQualifiedName") {
		return `${entityName(id.left)}.${id.right.name}`;
	}
	return "namespace";
}

function moduleName(id: Node): string {
	return id.type === "Literal" && typeof id.value === "string"
		? id.value
		: entityName(id);
}

function variableName(declarations: readonly VariableDeclarator[]): string {
	const names: string[] = [];
	for (const declaration of declarations) {
		if (declaration.id.type !== "Identifier") {
			return "variable";
		}
		names.push(declaration.id.name);
	}
	return names.length > 0 ? names.join(", ") : "variable";
}

function candidateOf(node: Node): Candidate | null {
	const { end, start } = node;
	switch (node.type) {
		case "FunctionDeclaration":
			return node.body === null
				? null
				: { end, kind: "function", name: node.id?.name ?? "default", start };
		case "ClassDeclaration":
			return { end, kind: "class", name: node.id?.name ?? "default", start };
		case "VariableDeclaration":
			return {
				end,
				kind: "variable",
				name: variableName(node.declarations),
				start,
			};
		case "TSTypeAliasDeclaration":
			return { end, kind: "type", name: node.id.name, start };
		case "TSInterfaceDeclaration":
			return { end, kind: "interface", name: node.id.name, start };
		case "TSEnumDeclaration":
			return { end, kind: "enum", name: node.id.name, start };
		case "TSModuleDeclaration":
			return node.body === undefined || node.body === null
				? null
				: { end, kind: "namespace", name: moduleName(node.id), start };
		case "MethodDefinition":
		case "TSAbstractMethodDefinition":
			return node.value.body === null
				? null
				: {
						end,
						kind: methodKind(node.kind),
						name: memberName(node.key, "method"),
						start,
					};
		case "AccessorProperty":
		case "PropertyDefinition":
		case "TSAbstractAccessorProperty":
		case "TSAbstractPropertyDefinition":
			return {
				end,
				kind: "property",
				name: memberName(node.key, "property"),
				start,
			};
		default:
			return null;
	}
}

function elementCandidate(node: Node): Candidate | null {
	const direct = candidateOf(node);
	if (direct !== null) {
		return direct;
	}
	if (
		node.type !== "ExportNamedDeclaration" &&
		node.type !== "ExportDefaultDeclaration"
	) {
		return null;
	}
	const declaration = node.declaration;
	if (declaration === null || declaration === undefined) {
		return null;
	}
	const inner = candidateOf(declaration);
	if (inner === null) {
		return null;
	}
	return {
		end: node.end,
		kind: inner.kind,
		name: inner.name,
		start: nodeStart(node),
	};
}

function toDefinition(candidate: Candidate, source: string): Definition {
	return { ...positionAt(source, candidate.start), ...candidate };
}

function collectPairs(
	elements: readonly Node[],
	source: string,
	pairs: DefinitionPair[],
): void {
	let previous: Definition | null = null;
	for (const element of elements) {
		const candidate = elementCandidate(element);
		if (candidate === null) {
			previous = null;
			continue;
		}
		const current = toDefinition(candidate, source);
		if (previous !== null) {
			pairs.push({ next: current, previous });
		}
		previous = current;
	}
}

function walk(node: Node, source: string, pairs: DefinitionPair[]): void {
	for (const [key, value] of Object.entries(node)) {
		if (Array.isArray(value)) {
			const children = value.filter(isNode);
			if (key === "body") {
				collectPairs(children, source, pairs);
			}
			for (const child of children) {
				walk(child, source, pairs);
			}
		} else if (isNode(value)) {
			walk(value, source, pairs);
		}
	}
}

/**
 * 同じ並びの中で隣接する定義の組を集める
 *
 * @param program - 構文解析したprogram
 * @param source - programを解析したsource文字列
 * @returns 同じ並びで隣接する定義の組
 */
export function collectAdjacentDefinitions(
	program: Program,
	source: string,
): DefinitionPair[] {
	const pairs: DefinitionPair[] = [];
	walk(program, source, pairs);
	return pairs;
}
