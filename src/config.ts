import * as vscode from 'vscode';
import { defaultConfig, SqlInlinerConfigShape } from './core';

export type SqlInlinerConfig = SqlInlinerConfigShape;

export function getConfig(): SqlInlinerConfig {
	const config = vscode.workspace.getConfiguration('sqlinliner');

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
