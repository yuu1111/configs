/**
 * 1始まりの行と桁
 */
export interface Position {
	column: number;
	line: number;
}

let lastSource: string | null = null;
let lastLineStarts: number[] = [];

function lineStartsOf(source: string): number[] {
	if (source === lastSource) {
		return lastLineStarts;
	}
	const starts = [0];
	let index = source.indexOf("\n");
	while (index !== -1) {
		starts.push(index + 1);
		index = source.indexOf("\n", index + 1);
	}
	lastSource = source;
	lastLineStarts = starts;
	return starts;
}

/**
 * 0始まりのoffsetを1始まりの行と桁へ変換する 範囲外のoffsetは先頭か末尾へ寄せる
 *
 * @param source - offsetの行と桁を数える対象のsource文字列
 * @param offset - 1始まりへ変換する0始まりの文字位置
 * @returns 1始まりの行と桁
 */
export function positionAt(source: string, offset: number): Position {
	const limit = Math.min(Math.max(offset, 0), source.length);
	const starts = lineStartsOf(source);
	let low = 0;
	let high = starts.length - 1;
	while (low < high) {
		const middle = (low + high + 1) >> 1;
		if ((starts[middle] ?? 0) <= limit) {
			low = middle;
		} else {
			high = middle - 1;
		}
	}
	return { column: limit - (starts[low] ?? 0) + 1, line: low + 1 };
}
