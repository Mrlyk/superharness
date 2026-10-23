export type ActivationPolicy =
	| "runtime-auto"
	| "agent-auto"
	| "suggest-only"
	| "explicit-only";

export type TaskMaterialize = "required" | "optional" | "none";

export interface CapabilityContract {
	id: string;
	description: string;
	policy: ActivationPolicy;
	reasonCodes: string[];
	sideEffects: string[];
	taskMaterialize: TaskMaterialize;
	requires: string[];
}

export function discoverCapabilityContracts(
	packageRoot: string,
): CapabilityContract[];
export function writeCapabilityArtifacts(packageRoot: string): void;
export function checkCapabilityArtifacts(packageRoot: string): string[];
