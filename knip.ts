import { library } from "@yuu1111/knip-config/library";

const { entry, ...base } = library;

export default {
	...base,
	// exportを消すと利用projectがoxfmt.jsの型を失うため、未使用exportの報告から外す
	ignore: ["packages/config/oxc-config/oxfmt.d.ts"],
	workspaces: {
		".": { entry },
	},
};
