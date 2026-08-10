import type { PlannedTaskItem } from "./task-dag.js";

export interface FindingInput {
	id: string;
	affectedTaskIds?: number[];
}

export interface FindingGroupingInput {
	tasks: PlannedTaskItem[];
	findings: FindingInput[];
}

export interface FindingGroupsResult {
	groups: Array<{ findingIds: string[]; taskIds: number[] }>;
	missingAffectedTasks: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: string[]): boolean {
	return Object.keys(value).every((key) => keys.includes(key));
}

function isTaskIdArray(value: unknown, allowEmpty = false): value is number[] {
	return (
		Array.isArray(value) &&
		(allowEmpty || value.length > 0) &&
		value.every((id) => Number.isSafeInteger(id) && id > 0)
	);
}

export function parseFindingInputs(value: unknown): FindingInput[] {
	if (!isRecord(value) || !hasOnlyKeys(value, ["findings"])) {
		throw new Error("INVALID_FINDINGS_INPUT");
	}
	if (!Array.isArray(value.findings)) throw new Error("INVALID_FINDINGS_INPUT");
	const findings = value.findings.map((finding) => {
		if (
			!isRecord(finding) ||
			!hasOnlyKeys(finding, ["id", "affectedTaskIds"]) ||
			typeof finding.id !== "string" ||
			finding.id.length === 0 ||
			(finding.affectedTaskIds !== undefined &&
				!isTaskIdArray(finding.affectedTaskIds, true))
		) {
			throw new Error("INVALID_FINDINGS_INPUT");
		}
		return {
			id: finding.id,
			...(finding.affectedTaskIds === undefined
				? {}
				: { affectedTaskIds: finding.affectedTaskIds }),
		};
	});
	if (new Set(findings.map((finding) => finding.id)).size !== findings.length) {
		throw new Error("INVALID_FINDINGS_INPUT");
	}
	return findings;
}

function changedPathsOverlap(left: string[], right: string[]): boolean {
	const rightSet = new Set(right);
	return left.some((path) => rightSet.has(path));
}

export function groupFindings(
	input: FindingGroupingInput,
): FindingGroupsResult {
	const taskById = new Map(input.tasks.map((task) => [task.id, task]));
	const findings = input.findings
		.slice()
		.sort((left, right) => left.id.localeCompare(right.id));
	const missingAffectedTasks = findings
		.filter(
			(finding) =>
				!finding.affectedTaskIds?.length ||
				finding.affectedTaskIds.some((taskId) => !taskById.has(taskId)),
		)
		.map((finding) => finding.id);
	if (missingAffectedTasks.length > 0) {
		return {
			groups: [
				{
					findingIds: findings.map((finding) => finding.id),
					taskIds: [...taskById.keys()].sort((left, right) => left - right),
				},
			],
			missingAffectedTasks,
		};
	}
	const grouped = findings.filter(
		(finding) => !missingAffectedTasks.includes(finding.id),
	);
	const parent = grouped.map((_, index) => index);
	for (let left = 0; left < grouped.length; left += 1) {
		for (let right = left + 1; right < grouped.length; right += 1) {
			if (findingsConflict(grouped[left], grouped[right], taskById))
				union(parent, left, right);
		}
	}
	const components = new Map<number, FindingInput[]>();
	for (const [index, finding] of grouped.entries()) {
		const root = find(parent, index);
		const component = components.get(root) ?? [];
		component.push(finding);
		components.set(root, component);
	}
	return {
		groups: [...components.values()]
			.map((component) => ({
				findingIds: component.map((finding) => finding.id).sort(),
				taskIds: uniqueTaskIds(component),
			}))
			.sort((left, right) =>
				left.findingIds[0].localeCompare(right.findingIds[0]),
			),
		missingAffectedTasks,
	};
}

function taskChangedPaths(task: PlannedTaskItem): string[] {
	return Array.isArray(task.changed_paths) ? task.changed_paths : [];
}

function findingsConflict(
	left: FindingInput,
	right: FindingInput,
	taskById: Map<number, PlannedTaskItem>,
): boolean {
	const leftTasks = left.affectedTaskIds?.map((id) => taskById.get(id)) ?? [];
	const rightTasks = right.affectedTaskIds?.map((id) => taskById.get(id)) ?? [];
	return leftTasks.some((leftTask) =>
		rightTasks.some(
			(rightTask) =>
				leftTask &&
				rightTask &&
				(leftTask.id === rightTask.id ||
					tasksDepend(leftTask.id, rightTask.id, taskById) ||
					changedPathsOverlap(
						taskChangedPaths(leftTask),
						taskChangedPaths(rightTask),
					)),
		),
	);
}

function tasksDepend(
	leftId: number,
	rightId: number,
	taskById: Map<number, PlannedTaskItem>,
): boolean {
	return (
		dependsOn(leftId, rightId, taskById) || dependsOn(rightId, leftId, taskById)
	);
}

function dependsOn(
	taskId: number,
	dependencyId: number,
	taskById: Map<number, PlannedTaskItem>,
): boolean {
	const visited = new Set<number>();
	const visit = (candidateId: number): boolean => {
		if (candidateId === dependencyId) return true;
		if (visited.has(candidateId)) return false;
		visited.add(candidateId);
		return (taskById.get(candidateId)?.depends_on ?? []).some(visit);
	};
	return (taskById.get(taskId)?.depends_on ?? []).some(visit);
}

function uniqueTaskIds(findings: FindingInput[]): number[] {
	return [
		...new Set(findings.flatMap((finding) => finding.affectedTaskIds ?? [])),
	].sort((left, right) => left - right);
}

function find(parent: number[], index: number): number {
	if (parent[index] === index) return index;
	parent[index] = find(parent, parent[index]);
	return parent[index];
}

function union(parent: number[], left: number, right: number): void {
	const leftRoot = find(parent, left);
	const rightRoot = find(parent, right);
	if (leftRoot !== rightRoot) parent[rightRoot] = leftRoot;
}
