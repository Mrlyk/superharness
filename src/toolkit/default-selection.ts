import groups from "../capabilities/default-groups.json";
export const DEFAULT_CAPABILITIES: string[] = groups.flatMap(
	([, names]) => names,
);
export function defaultCapabilities(choices: { name: string }[]): string[] {
	return DEFAULT_CAPABILITIES.filter((name) =>
		choices.some((choice) => choice.name === name),
	);
}
