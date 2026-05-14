import * as assert from 'assert';

import * as vscode from 'vscode';
import { defaultConfig, defaultPatterns, findSqlRegions, tokenizeSql } from '../core';

suite('Extension Test Suite', () => {
	vscode.window.showInformationMessage('Start all tests.');

	test('finds SQL inside a tagged template', () => {
		const source = 'const users = sql`select id, name from users where active = true`;';
		const regions = findSqlRegions(source, defaultPatterns);

		assert.strictEqual(regions.length, 1);
		assert.strictEqual(regions[0].text, 'select id, name from users where active = true');
		assert.strictEqual(source.slice(regions[0].start, regions[0].end), regions[0].text);
	});

	test('finds SQL inside a Go Query raw string constant', () => {
		const source = 'const insertDeploymentQuery = `select id from deployments where project = :project`';
		const regions = findSqlRegions(source, defaultPatterns);

		assert.strictEqual(regions.length, 1);
		assert.strictEqual(regions[0].text, 'select id from deployments where project = :project');
	});

	test('defaults target Go, Python, and TypeScript with Sqruff', () => {
		assert.deepStrictEqual(defaultConfig.languages.slice(0, 3), ['go', 'python', 'typescript']);
		assert.strictEqual(defaultConfig.dialect, 'postgresql');
		assert.strictEqual(defaultConfig.formatterCommand, 'sqruff');
		assert.deepStrictEqual(defaultConfig.formatterArgs, ['fix', '--config', '${workspaceFolder}/.sqruff', '-']);
	});

	test('tokenizes SQL keywords and strings for semantic highlighting', () => {
		const tokens = tokenizeSql('select * from users where name = \'Ada\'', 'mysql');
		const tokenTypes = tokens.map((token) => token.type);

		assert.deepStrictEqual(tokenTypes, [
			'keyword',
			'operator',
			'keyword',
			'type',
			'keyword',
			'property',
			'operator',
			'string',
		]);
	});
});
