import * as vscode from 'vscode';
import { defaultConfig, SqlWeaverConfigShape } from './core';

export type SqlWeaverConfig = SqlWeaverConfigShape;

export function getConfig(): SqlWeaverConfig {
	const config = vscode.workspace.getConfiguration('sqlweaver');

	return {
		enabled: config.get('enabled', defaultConfig.enabled),
		languages: config.get('languages', defaultConfig.languages),
		patterns: config.get('patterns', defaultConfig.patterns),
		formatterCommand: config.get('formatterCommand', defaultConfig.formatterCommand),
		formatterArgs: config.get('formatterArgs', defaultConfig.formatterArgs),
		dialect: config.get('dialect', defaultConfig.dialect),
		highlightBackground: config.get('highlightBackground', defaultConfig.highlightBackground),
		highlightBorder: config.get('highlightBorder', defaultConfig.highlightBorder),
	};
}
