import {
	type DocBlock,
	DocBlockTag,
	type DocComment,
	DocExcerpt,
	type DocNode,
	DocNodeKind,
	PlainTextEmitter,
	TSDocConfiguration,
	TSDocParser,
} from "@microsoft/tsdoc";

/**
 * TSDoc解析が報告した構文またはtagの指摘1件
 */
export interface TsdocIssue {
	message: string;
	messageId: string;
	position: number;
}

/**
 * TSDoc解析の結果と検出した引数tagの名前
 */
export interface TsdocResult {
	hasDeprecated: boolean;
	hasReturns: boolean;
	hasSee: boolean;
	hasSummary: boolean;
	issues: TsdocIssue[];
	multilineSummary: number | undefined;
	multilineTags: { position: number; name: string }[];
	parameters: string[];
	remarksPosition: number | undefined;
	typeParameters: string[];
}

const parser = new TSDocParser(new TSDocConfiguration());

function firstContentAfter(node: DocNode, offset: number): number | undefined {
	if (node instanceof DocExcerpt) {
		return node.content.tokens.find(
			(token) =>
				token.range.pos > offset && token.range.toString().trim() !== "",
		)?.range.pos;
	}
	for (const child of node.getChildNodes()) {
		const position = firstContentAfter(child, offset);
		if (position !== undefined) {
			return position;
		}
	}
	return undefined;
}

function continuationPosition(
	text: string,
	node: DocNode,
	start: number,
): number | undefined {
	const lineEnd = text.indexOf("\n", start);
	return lineEnd === -1 ? undefined : firstContentAfter(node, lineEnd);
}

function multilineTags(doc: DocComment, text: string) {
	const blocks: DocBlock[] = [...doc.params.blocks, ...doc.typeParams.blocks];
	if (doc.returnsBlock !== undefined) {
		blocks.push(doc.returnsBlock);
	}
	const findings: TsdocResult["multilineTags"] = [];
	for (const block of blocks) {
		const tag = block.blockTag;
		const start = tag.getTokenSequence().getContainingTextRange().pos;
		const position = continuationPosition(text, block, start);
		if (position !== undefined) {
			findings.push({ position, name: tag.tagName });
		}
	}
	return findings.sort((a, b) => a.position - b.position);
}

function summaryContent(doc: DocComment): DocNode[] {
	const result: DocNode[] = [];
	for (const node of doc.summarySection.nodes) {
		const content =
			node.kind === DocNodeKind.Paragraph ? node.getChildNodes() : [node];
		for (const child of content) {
			if (child instanceof DocBlockTag) {
				return result;
			}
			if (
				child.kind === DocNodeKind.LinkTag ||
				PlainTextEmitter.hasAnyTextContent(child)
			) {
				result.push(child);
			}
		}
	}
	return result;
}

/**
 * comment本文をTSDocとして解析し、構文の指摘とtagの名前を返す
 *
 * @param text - 解析するTSDoc commentの本文
 * @returns 構文の指摘とタグ・要約の検査に使う情報
 */
export function parseTsdoc(text: string): TsdocResult {
	const context = parser.parseString(text);
	const summary = summaryContent(context.docComment);
	const first = summary[0];
	const start = first === undefined ? undefined : firstContentAfter(first, -1);
	const lineEnd = start === undefined ? -1 : text.indexOf("\n", start);
	return {
		hasDeprecated: context.docComment.deprecatedBlock !== undefined,
		hasReturns: context.docComment.returnsBlock !== undefined,
		hasSee: context.docComment.seeBlocks.length > 0,
		hasSummary:
			first !== undefined || context.docComment.inheritDocTag !== undefined,
		issues: context.log.messages.map((message) => ({
			message: message.unformattedText,
			messageId: message.messageId,
			position: message.textRange.pos,
		})),
		parameters: context.docComment.params.blocks.map(
			(block) => block.parameterName,
		),
		remarksPosition: context.docComment.remarksBlock?.blockTag
			.getTokenSequence()
			.getContainingTextRange().pos,
		typeParameters: context.docComment.typeParams.blocks.map(
			(block) => block.parameterName,
		),
		multilineSummary:
			lineEnd === -1
				? undefined
				: summary
						.map((node) => firstContentAfter(node, lineEnd))
						.find((position) => position !== undefined),
		multilineTags: multilineTags(context.docComment, text),
	};
}
