import fs from 'node:fs';
import path from 'node:path';

import { type APIResponse, expect } from '@playwright/test';
import Ajv2020, { type ValidateFunction } from 'ajv/dist/2020.js';
import { parse } from 'yaml';

// The contract of the API (docs/api/v1.yaml), read as it lies in the repo.

interface Operation {
    responses: Record<string, { content?: Record<string, { schema?: object }> }>;
}

type Document = {
    paths: Record<string, Record<string, Operation>>;
    components: { responses: Record<string, { content?: Record<string, { schema?: object }> }> };
};

const file = path.resolve('../docs/api/v1.yaml');
export const contract = parse(fs.readFileSync(file, 'utf8')) as Document;

const ajv = new Ajv2020({ strict: false, allErrors: true });
// Formats only describe. This file does not check them. Dates and timestamps carry a pattern.
for (const format of ['binary', 'uuid']) ajv.addFormat(format, true);
ajv.addSchema(contract, 'v1');

const validators = new Map<string, ValidateFunction>();

/** Every method and path the contract names, e.g. "GET /groups/{token}". */
export function operations(): string[] {
    const list: string[] = [];
    for (const [route, methods] of Object.entries(contract.paths)) {
        for (const method of Object.keys(methods)) {
            if (method !== 'parameters') list.push(`${method.toUpperCase()} ${route}`);
        }
    }
    return list;
}

const seen = new Set<string>();

/** The operations that `expectContract` has checked an answer of. */
export function checkedOperations(): Set<string> {
    return seen;
}

function pointerPart(part: string): string {
    return part.replaceAll('~', '~0').replaceAll('/', '~1');
}

/**
 * Checks an answer of the server against the contract:
 * - The status must be one that the operation names.
 * - A JSON body must fit the schema of that status.
 */
export async function expectContract(
    operation: string,
    response: APIResponse,
    status: number,
): Promise<unknown> {
    const [method = '', route = ''] = operation.split(' ');
    const entry = contract.paths[route]?.[method.toLowerCase()];
    expect(entry, `the contract names ${operation}`).toBeTruthy();
    expect(response.status(), `${operation} answers ${status}`).toBe(status);

    let answer = entry?.responses[String(status)] as
        | { $ref?: string; content?: Record<string, { schema?: object }> }
        | undefined;
    expect(answer, `the contract names ${status} for ${operation}`).toBeTruthy();
    let pointer = `#/paths/${pointerPart(route)}/${method.toLowerCase()}/responses/${status}`;
    if (answer?.$ref) {
        pointer = answer.$ref;
        answer = contract.components.responses[answer.$ref.split('/').pop() ?? ''];
    }
    seen.add(operation);
    if (!answer?.content?.['application/json']) return undefined;

    expect(response.headers()['content-type']).toContain('application/json');
    const body = await response.json();
    const key = `v1${pointer}/content/application~1json/schema`;
    let validate = validators.get(key);
    if (!validate) {
        validate = ajv.compile({ $ref: key });
        validators.set(key, validate);
    }
    const valid = validate(body);
    expect(valid, `${operation} ${status}: ${ajv.errorsText(validate.errors)}`).toBe(true);
    return body;
}
