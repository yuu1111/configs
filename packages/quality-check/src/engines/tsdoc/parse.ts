import type { Comment, Node } from "oxc-parser";
import { leadingComments, nodeStart, type ParsedSource } from "../source/parse";
import { type Position, positionAt } from "../source/position";

/**
 * TSDocとして解釈する block comment の位置と本文
 */
export interface DocComment extends Position {
	start: number;
	text: string;
}

/**
 * 宣言に付けた抑制comment 1行分
 */
export interface Suppression extends Position {
	reason: string;
	rules: string[];
}

/**
 * 検査対象の宣言1件の種別、名前、引数と付随comment
 */
export interface Declaration extends Position {
	comment: DocComment | null;

	exported: boolean;
	kind: string;

	local: boolean;

	memberComment: Position | null;
	name: string;
	parameters: string[];
	returnType: string | null;
	suppressions: Suppression[];
	typeParameters: string[];
}

/**
 * fileから集めた宣言と、どの宣言にも取り込まれなかったTSDoc comment
 */
export interface CollectedSource {
	declarations: Declaration[];

	orphans: DocComment[];
}

interface DeclaredSymbol {
	kind: string;
	name: string;
	parameters: string[];
	returnType: string | null;
	typeParameters: string[];
}

/**
 * 宣言を走査するときの位置づけ
 */
interface Context {
	exported: boolean;

	local: boolean;

	member: boolean;

	topLevel: boolean;
}

/**
 * 宣言nodeから読み取るpropertyを持つ部分的な形
 */
interface NodeShape {
	arguments?: (Node | null)[];
	params?: Node[];
	parameter?: Node | null;
	returnType?: { typeAnnotation?: Node | null } | null;
	typeParameters?: Node | null;
	body?: Node | Node[] | null;
	callee?: Node | null;
	declaration?: Node | null;
	declarations?: Node[];
	elements?: (Node | null)[];
	expression?: Node | null;
	id?: Node | null;
	init?: Node | null;
	key?: Node | null;
	local?: Node | null;
	members?: Node[];
	object?: Node | null;
	parameters?: Node[];
	properties?: Node[];
	source?: Node | null;
	specifiers?: Node[];
	typeAnnotation?: Node | null;
	value?: Node | null;
}

/**
 * nodeを読み取るための部分的な形として扱う
 *
 * @param node - 読み取るnode
 * @returns 読み取るpropertyを持つ部分的な形
 */
function shape(node: Node | null | undefined): NodeShape {
	return (node ?? {}) as NodeShape;
}

/**
 * 1fileの走査で共有する公開名とcomment一覧
 */
interface FileScope {
	comments: readonly Comment[];

	exportedNames: ReadonlySet<string>;
}

function isDocComment(comment: Comment): boolean {
	return comment.type === "Block" && comment.value.startsWith("*");
}

function docCommentOf(
	leading: readonly Comment[],
	source: string,
): DocComment | null {
	const last = leading.at(-1);
	if (last === undefined || !isDocComment(last)) {
		return null;
	}
	return {
		...positionAt(source, last.start),
		start: last.start,
		text: source.slice(last.start, last.end),
	};
}

/**
 * sourceにあるTSDoc commentをすべて集める
 *
 * @param comments - 解析したcommentの一覧
 * @param source - commentを切り出したsource文字列
 * @returns 位置順のTSDoc comment一覧
 */
function docCommentsOf(
	comments: readonly Comment[],
	source: string,
): DocComment[] {
	const docs: DocComment[] = [];
	for (const comment of comments) {
		if (!isDocComment(comment)) {
			continue;
		}
		docs.push({
			...positionAt(source, comment.start),
			start: comment.start,
			text: source.slice(comment.start, comment.end),
		});
	}
	return docs;
}

const DIRECTIVES = ["tsdoc-ignore", "tsdoc-check-ignore"];

function parseDirective(
	line: string,
): { reason: string; rules: string[] } | null {
	const text = line
		.trim()
		.replace(/^\*+\s*/, "")
		.trim();
	const directive = DIRECTIVES.find((candidate) => text.startsWith(candidate));
	if (directive === undefined) {
		return null;
	}
	const body = text.slice(directive.length);
	const separator = body.indexOf(":");
	const ruleText = separator === -1 ? body : body.slice(0, separator);
	const reason = separator === -1 ? "" : body.slice(separator + 1).trim();
	return {
		reason,
		rules: ruleText.split(/\s+/).filter((rule) => rule.length > 0),
	};
}

/**
 * 宣言の前にあるcommentから抑制commentを集める
 */
function suppressionsOf(
	leading: readonly Comment[],
	source: string,
): Suppression[] {
	const suppressions: Suppression[] = [];
	for (const comment of leading) {
		let offset = comment.start + 2;
		for (const line of comment.value.split("\n")) {
			const directive = parseDirective(line);
			if (directive !== null) {
				suppressions.push({ ...positionAt(source, offset), ...directive });
			}
			offset += line.length + 1;
		}
	}
	return suppressions;
}

const TOOL_DIRECTIVE =
	/^(?:@ts-(?:ignore|expect-error|check|nocheck)|biome-ignore(?:-all|-start|-end)?|(?:eslint|oxlint)-(?:disable(?:-next-line|-line)?|enable)|prettier-ignore)\b/;

function memberCommentOf(
	leading: readonly Comment[],
	source: string,
	start: number,
): Position | null {
	const comment = leading.findLast((candidate) => {
		if (
			parseDirective(candidate.value) !== null ||
			TOOL_DIRECTIVE.test(candidate.value.trimStart())
		) {
			return false;
		}
		const lineStart = source.lastIndexOf("\n", candidate.start - 1) + 1;
		return (
			!source.slice(candidate.end, start).includes("\n") ||
			source.slice(lineStart, candidate.start).trim() === ""
		);
	});
	return comment === undefined ? null : positionAt(source, comment.start);
}

function bindingName(node: Node | null | undefined): string | null {
	if (node === null || node === undefined) {
		return null;
	}
	switch (node.type) {
		case "AssignmentPattern":
			return bindingName(node.left);
		case "Identifier":
			return node.name;
		case "RestElement":
			return bindingName(node.argument);
		case "TSParameterProperty":
			return bindingName(shape(node).parameter);
		default:
			return null;
	}
}

function parameterNames(params: readonly Node[] | null | undefined): string[] {
	const names: string[] = [];
	for (const parameter of params ?? []) {
		const name = bindingName(parameter);
		if (name !== null && name !== "this") {
			names.push(name);
		}
	}
	return names;
}

function typeParameterNames(node: Node): string[] {
	const declaration = shape(node).typeParameters;
	if (
		declaration === null ||
		declaration === undefined ||
		declaration.type !== "TSTypeParameterDeclaration"
	) {
		return [];
	}
	return declaration.params.map((parameter) => parameter.name.name);
}

/**
 * 宣言の戻り値型をsourceから切り出す 注釈が無ければnullを返す
 */
function returnTypeText(node: Node, source: string): string | null {
	const inner = shape(node).returnType?.typeAnnotation;
	if (inner === null || inner === undefined) {
		return null;
	}
	return source.slice(inner.start, inner.end);
}

/**
 * メンバーのkeyから表示する名前を取り出す 計算keyは対象外にする
 *
 * @param node - 名前を取り出すメンバー
 * @returns メンバーの名前 取り出せなければnull
 */
function memberName(node: Node): string | null {
	const key = shape(node).key;
	if (key === null || key === undefined) {
		return null;
	}
	switch (key.type) {
		case "Identifier":
			return key.name;
		case "Literal":
			return literalText(key);
		case "PrivateIdentifier":
			return `#${key.name}`;
		default:
			return null;
	}
}

/**
 * 文字列と数値のliteralを名前として読む
 *
 * @param node - 名前として読むliteral
 * @returns literalの値の文字列 文字列と数値でなければnull
 */
function literalText(node: Node): string | null {
	const value = (node as { value?: unknown }).value;
	return typeof value === "string" || typeof value === "number"
		? String(value)
		: null;
}

function callableSymbol(
	kind: string,
	name: string,
	node: Node,
	source: string,
): DeclaredSymbol {
	return {
		kind,
		name,
		parameters: parameterNames(shape(node).params),
		returnType: returnTypeText(node, source),
		typeParameters: typeParameterNames(node),
	};
}

/**
 * 宣言nodeのidから表示する名前を取り出す
 *
 * @param node - 名前を取り出す宣言
 * @returns 宣言の名前 取り出せなければnull
 */
function declaredName(node: Node): string | null {
	const id = shape(node).id;
	if (id?.type === "Identifier") {
		return id.name;
	}
	if (id?.type === "Literal") {
		return literalText(id);
	}
	return null;
}

/**
 * object literalのproperty1つ分のsymbolを返す methodとaccessorはmethod 関数を値に持つpropertyはfunctionになる
 *
 * @param node - symbolを取り出すproperty
 * @param source - 宣言を切り出したsource文字列
 * @returns propertyが宣言するsymbol
 */
function propertySymbolsOf(node: Node, source: string): DeclaredSymbol[] {
	if (node.type !== "Property") {
		return [];
	}
	const name = memberName(node);
	if (name === null) {
		return [];
	}
	const value = node.value;
	if (node.method || node.kind !== "init") {
		return [callableSymbol("method", name, value, source)];
	}
	if (
		value.type === "ArrowFunctionExpression" ||
		value.type === "FunctionExpression"
	) {
		return [callableSymbol("function", name, value, source)];
	}
	return [
		{
			kind: "property",
			name,
			parameters: [],
			returnType: null,
			typeParameters: [],
		},
	];
}

/**
 * class と interface と type literal と object literal のメンバー1つ分の symbol を返す
 *
 * @param node - symbolを取り出すメンバー
 * @param source - 宣言を切り出したsource文字列
 * @returns メンバーが宣言するsymbol
 */
function memberSymbolsOf(node: Node, source: string): DeclaredSymbol[] {
	switch (node.type) {
		case "MethodDefinition":
		case "TSAbstractMethodDefinition": {
			const name = memberName(node);
			return name === null
				? []
				: [callableSymbol("method", name, node.value, source)];
		}
		case "TSMethodSignature": {
			const name = memberName(node);
			return name === null
				? []
				: [callableSymbol("method", name, node, source)];
		}
		case "PropertyDefinition":
		case "TSAbstractPropertyDefinition":
		case "TSPropertySignature": {
			const name = memberName(node);
			if (name === null) {
				return [];
			}
			return [
				{
					kind: "property",
					name,
					parameters: [],
					returnType: null,
					typeParameters: typeParameterNames(node),
				},
			];
		}
		case "Property":
			return propertySymbolsOf(node, source);
		case "TSCallSignatureDeclaration":
			return [callableSymbol("call", "call", node, source)];
		case "TSConstructSignatureDeclaration":
			return [callableSymbol("constructor", "new", node, source)];
		case "TSIndexSignature":
			return [
				{
					kind: "index",
					name: "index",
					parameters: parameterNames(shape(node).parameters),
					returnType: returnTypeText(node, source),
					typeParameters: [],
				},
			];
		case "TSEnumMember": {
			const name = declaredName(node);
			if (name === null) {
				return [];
			}
			return [
				{
					kind: "enum-member",
					name,
					parameters: [],
					returnType: null,
					typeParameters: [],
				},
			];
		}
		case "TSModuleDeclaration": {
			const name = declaredName(node) ?? "module";
			return [
				{
					kind: "namespace",
					name,
					parameters: [],
					returnType: null,
					typeParameters: [],
				},
			];
		}
		default:
			return [];
	}
}

function symbolsOf(node: Node, source: string): DeclaredSymbol[] {
	switch (node.type) {
		case "ArrowFunctionExpression":
		case "FunctionExpression":
			return [callableSymbol("function", "default", node, source)];
		case "ClassDeclaration":
			return [
				{
					kind: "class",
					name: node.id?.name ?? "default",
					parameters: [],
					returnType: null,
					typeParameters: typeParameterNames(node),
				},
			];
		case "FunctionDeclaration":
			return [
				callableSymbol("function", node.id?.name ?? "default", node, source),
			];
		case "TSEnumDeclaration":
			return [
				{
					kind: "enum",
					name: node.id.name,
					parameters: [],
					returnType: null,
					typeParameters: [],
				},
			];
		case "TSInterfaceDeclaration":
			return [
				{
					kind: "interface",
					name: node.id.name,
					parameters: [],
					returnType: null,
					typeParameters: typeParameterNames(node),
				},
			];
		case "TSTypeAliasDeclaration":
			return [
				{
					kind: "type",
					name: node.id.name,
					parameters: [],
					returnType: null,
					typeParameters: typeParameterNames(node),
				},
			];
		case "VariableDeclaration": {
			const symbols: DeclaredSymbol[] = [];
			for (const declarator of node.declarations) {
				if (declarator.id.type !== "Identifier") {
					continue;
				}
				const init = declarator.init;
				if (
					init !== null &&
					init !== undefined &&
					(init.type === "ArrowFunctionExpression" ||
						init.type === "FunctionExpression")
				) {
					symbols.push(
						callableSymbol("function", declarator.id.name, init, source),
					);
				} else {
					symbols.push({
						kind: "variable",
						name: declarator.id.name,
						parameters: [],
						returnType: null,
						typeParameters: [],
					});
				}
			}
			return symbols;
		}
		default:
			return memberSymbolsOf(node, source);
	}
}

/**
 * class と interface と type literal と object literal のメンバーを返す メンバーを持たない node には null を返す
 *
 * @param node - メンバーを取り出すnode
 * @returns メンバーのnode一覧 メンバーを持たなければnull
 */
function memberNodes(node: Node): Node[] | null {
	if (
		node.type === "ClassDeclaration" ||
		node.type === "ClassExpression" ||
		node.type === "TSInterfaceDeclaration"
	) {
		return bodyMembers(node);
	}
	if (node.type === "TSTypeLiteral") {
		return shape(node).members ?? [];
	}
	if (node.type === "ObjectExpression") {
		return shape(node).properties ?? [];
	}
	return null;
}

/**
 * class と interface のbodyが持つメンバーを返す
 *
 * @param node - メンバーを取り出すnode
 * @returns メンバーのnode一覧
 */
function bodyMembers(node: Node): Node[] {
	const body = shape(node).body;
	if (body === null || body === undefined || Array.isArray(body)) {
		return [];
	}
	const members = shape(body).body;
	return Array.isArray(members) ? members : [];
}

/**
 * メンバーのnodeを非公開の宣言として集める
 */
function collectMemberNodes(
	members: readonly Node[],
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	const nested: Context = {
		...context,
		exported: false,
		member: true,
		topLevel: false,
	};
	for (const member of members) {
		collectDeclaration(member, nested, member, source, scope, out);
	}
}

/**
 * type literalのメンバーを集める
 */
function collectTypeLiteralMembers(
	node: Node,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	const annotation = shape(node).typeAnnotation;
	if (annotation?.type !== "TSTypeLiteral") {
		return;
	}
	collectMemberNodes(
		shape(annotation).members ?? [],
		context,
		source,
		scope,
		out,
	);
}

/**
 * 関数parameterのinline object typeが持つメンバーを集める
 */
function collectParameterTypeMembers(
	node: Node,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	for (const parameter of shape(node).params ?? []) {
		let target = parameter;
		if (target.type === "TSParameterProperty") {
			target = target.parameter;
		}
		if (target.type === "AssignmentPattern") {
			target = target.left;
		}
		if (target.type === "RestElement") {
			target = target.argument;
		}
		const annotation = shape(target).typeAnnotation;
		if (annotation?.type !== "TSTypeAnnotation") {
			continue;
		}
		const type = shape(annotation).typeAnnotation;
		if (type?.type === "TSTypeLiteral") {
			collectMemberNodes(
				shape(type).members ?? [],
				context,
				source,
				scope,
				out,
			);
		}
	}
}

/**
 * namespaceの本体を非公開の宣言として集める
 */
function collectModuleBody(
	node: Node,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	const body = shape(node).body;
	if (body === null || body === undefined || Array.isArray(body)) {
		return;
	}
	const nested: Context = { ...context, exported: false, topLevel: false };
	if (body.type === "TSModuleBlock") {
		collectStatements(body, nested, source, scope, out);
		return;
	}
	if (body.type === "TSModuleDeclaration") {
		collectDeclaration(body, nested, body, source, scope, out);
	}
}

/**
 * 変数の初期化式にある関数本体を関数の中の宣言として集める
 */
function collectDeclaratorExpressions(
	node: Node,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	const nested: Context = { ...context, local: true, topLevel: false };
	for (const declarator of shape(node).declarations ?? []) {
		collectExpression(shape(declarator).init, nested, source, scope, out);
	}
}

/**
 * 関数本体の宣言を集める 関数でなければ何もしない
 */
function collectFunctionBody(
	node: Node,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	const body = shape(node).body;
	if (
		body === null ||
		body === undefined ||
		Array.isArray(body) ||
		body.type !== "BlockStatement"
	) {
		return;
	}
	collectStatements(
		body,
		{ exported: false, local: true, member: false, topLevel: false },
		source,
		scope,
		out,
	);
}

/**
 * 式が持つ関数本体と class と object literal のメンバーへ降りる
 *
 * object literal は引数や配列や wrapper の内側にも書けるため、値を包む式も辿る
 */
function collectExpression(
	node: Node | null | undefined,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	if (node === null || node === undefined) {
		return;
	}
	switch (node.type) {
		case "ArrowFunctionExpression":
		case "FunctionExpression":
			collectParameterTypeMembers(node, context, source, scope, out);
			collectFunctionBody(node, source, scope, out);
			return;
		case "ClassExpression":
		case "ObjectExpression":
			collectMembers(node, context, source, scope, out);
			return;
		case "ArrayExpression":
			for (const element of shape(node).elements ?? []) {
				collectExpression(element, context, source, scope, out);
			}
			return;
		case "CallExpression":
		case "NewExpression":
			collectExpression(shape(node).callee, context, source, scope, out);
			for (const argument of shape(node).arguments ?? []) {
				collectExpression(argument, context, source, scope, out);
			}
			return;
		case "MemberExpression":
			collectExpression(shape(node).object, context, source, scope, out);
			return;
		case "ChainExpression":
		case "ParenthesizedExpression":
		case "TSAsExpression":
		case "TSInstantiationExpression":
		case "TSNonNullExpression":
		case "TSSatisfiesExpression":
		case "TSTypeAssertion":
			collectExpression(shape(node).expression, context, source, scope, out);
			return;
		default:
			return;
	}
}

/**
 * 宣言nodeが持つメンバーと本体へ降りる
 */
function collectMembers(
	node: Node,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	collectParameterTypeMembers(node, context, source, scope, out);
	const members = memberNodes(node);
	if (members !== null) {
		collectMemberNodes(members, context, source, scope, out);
		return;
	}
	if (node.type === "TSTypeAliasDeclaration") {
		collectTypeLiteralMembers(node, context, source, scope, out);
		return;
	}
	if (node.type === "TSModuleDeclaration") {
		collectModuleBody(node, context, source, scope, out);
		return;
	}
	if (node.type === "VariableDeclaration") {
		collectDeclaratorExpressions(node, context, source, scope, out);
		return;
	}
	if (
		node.type === "MethodDefinition" ||
		node.type === "TSAbstractMethodDefinition"
	) {
		collectParameterTypeMembers(node.value, context, source, scope, out);
		collectFunctionBody(node.value, source, scope, out);
		return;
	}
	if (node.type === "Property") {
		collectExpression(shape(node).value, context, source, scope, out);
		return;
	}
	collectFunctionBody(node, source, scope, out);
}

/**
 * file先頭のTSDocをfile-level documentationとして扱うかを返す
 *
 * 通常のfile-level TSDocは後続のcommentや宣言から空行で区切る
 * `@packageDocumentation` は標準的なfile-level markerなので空行を必須にしない
 */
function isFileLevelDoc(comment: DocComment, source: string): boolean {
	if (source.slice(0, comment.start).trim().length > 0) {
		return false;
	}
	if (/(?:^|\r?\n)[ \t]*\*[ \t]*@packageDocumentation\b/.test(comment.text)) {
		return true;
	}
	const following = source.slice(comment.start + comment.text.length);
	return /^[ \t]*\r?\n[ \t]*\r?\n/.test(following);
}

/**
 * 宣言1件をsymbolごとに書き出し その宣言が持つメンバーへ降りる
 */
function collectDeclaration(
	node: Node,
	context: Context,
	carrier: Node,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	const start = nodeStart(carrier);
	const leading = leadingComments(scope.comments, source, start);
	const comment = docCommentOf(leading, source);
	const position = positionAt(source, start);
	const suppressions = suppressionsOf(leading, source);
	const memberComment = context.member
		? (comment ?? memberCommentOf(leading, source, start))
		: null;
	for (const symbol of symbolsOf(node, source)) {
		out.push({
			...position,
			...symbol,
			comment,
			exported:
				context.exported ||
				(context.topLevel && scope.exportedNames.has(symbol.name)),
			local: context.local,
			memberComment,
			suppressions,
		});
	}
	collectMembers(node, context, source, scope, out);
}

/**
 * 文1件を宣言として扱い exportの形に応じて公開surfaceかどうかを決める
 */
function collectStatement(
	statement: Node,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	if (statement.type === "ExportAllDeclaration") {
		return;
	}
	if (statement.type === "ExportNamedDeclaration") {
		const declaration = shape(statement).declaration;
		if (declaration !== null && declaration !== undefined) {
			collectDeclaration(
				declaration,
				{ ...context, exported: true },
				statement,
				source,
				scope,
				out,
			);
		}
		return;
	}
	if (statement.type === "ExportDefaultDeclaration") {
		const declaration = shape(statement).declaration;
		if (
			declaration !== null &&
			declaration !== undefined &&
			declaration.type !== "Identifier"
		) {
			collectDeclaration(
				declaration,
				{ ...context, exported: true },
				statement,
				source,
				scope,
				out,
			);
		}
		return;
	}
	collectDeclaration(statement, context, statement, source, scope, out);
}

/**
 * 文の並びを集める
 */
function collectStatements(
	node: Node,
	context: Context,
	source: string,
	scope: FileScope,
	out: Declaration[],
): void {
	const statements = shape(node).body;
	if (!Array.isArray(statements)) {
		return;
	}
	for (const statement of statements) {
		collectStatement(statement, context, source, scope, out);
	}
}

/**
 * 別名exportが指す宣言名を集める 再exportは対象外にする
 */
function addNamedExportNames(statement: Node, names: Set<string>): void {
	if (
		shape(statement).source !== null &&
		shape(statement).source !== undefined
	) {
		return;
	}
	for (const specifier of shape(statement).specifiers ?? []) {
		const local = shape(specifier).local;
		if (local?.type === "Identifier") {
			names.add(local.name);
		}
	}
}

/**
 * export defaultが指す宣言名を集める 式を直接exportするときは何もしない
 */
function addDefaultExportName(statement: Node, names: Set<string>): void {
	const declaration = shape(statement).declaration;
	if (declaration?.type === "Identifier") {
		names.add(declaration.name);
	}
}

/**
 * export =が指す宣言名を集める
 */
function addAssignedExportName(statement: Node, names: Set<string>): void {
	const expression = shape(statement).expression;
	if (expression?.type === "Identifier") {
		names.add(expression.name);
	}
}

/**
 * 別名exportとexport defaultとexport =が指す宣言の名前を集める
 *
 * @param program - 走査するprogramのnode
 * @returns 公開surfaceとして扱う宣言名
 */
function exportedNamesOf(program: Node): ReadonlySet<string> {
	const names = new Set<string>();
	for (const statement of (shape(program).body as Node[] | undefined) ?? []) {
		if (statement.type === "ExportNamedDeclaration") {
			addNamedExportNames(statement, names);
			continue;
		}
		if (statement.type === "ExportDefaultDeclaration") {
			addDefaultExportName(statement, names);
			continue;
		}
		if (statement.type === "TSExportAssignment") {
			addAssignedExportName(statement, names);
		}
	}
	return names;
}

/**
 * fileの宣言と、どの宣言にも付かなかったTSDocを集める 公開surfaceと関数本体の中かどうかを各宣言へ付ける
 *
 * @param parsed - 構文解析したprogramとcomment一覧
 * @param source - programを解析したsource文字列
 * @returns 収集した宣言と孤児TSDoc
 */
export function collectSource(
	parsed: ParsedSource,
	source: string,
): CollectedSource {
	const program = parsed.program;
	const scope: FileScope = {
		comments: parsed.comments,
		exportedNames: exportedNamesOf(program),
	};
	const declarations: Declaration[] = [];
	const context: Context = {
		exported: false,
		local: false,
		member: false,
		topLevel: true,
	};
	for (const statement of program.body) {
		collectStatement(statement, context, source, scope, declarations);
	}
	const used = new Set<number>();
	for (const declaration of declarations) {
		if (declaration.comment !== null) {
			used.add(declaration.comment.start);
		}
	}
	const docComments = docCommentsOf(parsed.comments, source);
	const firstDoc = docComments[0];
	if (firstDoc !== undefined && isFileLevelDoc(firstDoc, source)) {
		used.add(firstDoc.start);
	}
	return {
		declarations,
		orphans: docComments.filter((comment) => !used.has(comment.start)),
	};
}
