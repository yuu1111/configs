export const base = {
	useTabs: true,
	singleQuote: false,
	endOfLine: "lf",
};

export const yamlOnly = {
	...base,
	ignorePatterns: ["*", "!*/", "!*.yaml", "!*.yml"],
};
