/**
 * presetが持つOxfmtの設定 `oxfmt` の型へ依存するとoxlintだけを入れたprojectで型解決が壊れる
 */
interface OxfmtPreset {
	useTabs: boolean;
	singleQuote: boolean;
	endOfLine: "lf";
	ignorePatterns?: string[];
}

/**
 * Biomeの共有設定と揃えた書式
 */
export const base: OxfmtPreset = {
	useTabs: true,
	singleQuote: false,
	endOfLine: "lf",
};

/**
 * Biomeと併用するときにYAMLだけを対象にする書式
 */
export const yamlOnly: OxfmtPreset = {
	...base,
	ignorePatterns: ["*", "!*/", "!*.yaml", "!*.yml"],
};
