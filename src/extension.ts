import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { findSqlRegions, SqlRegion, tokenizeSql } from './core';
import { getConfig, SqlInlinerConfig } from './config';

const decorationThrottleMs = 150;
const tokenTypes = ['comment', 'function', 'keyword', 'number', 'operator', 'property', 'string', 'type', 'variable'];
const semanticTokensLegend = new vscode.SemanticTokensLegend(tokenTypes);

let activeEditor: vscode.TextEditor | undefined;
let decorationType: vscode.TextEditorDecorationType | undefined;
let decorationTimer: NodeJS.Timeout | undefined;
let semanticTokensEmitter: vscode.EventEmitter<void> | undefined;
let outputChannel: vscode.OutputChannel | undefined;

interface FormatterContext {
	document: vscode.TextDocument;
}

export function activate(context: vscode.ExtensionContext) {
	activeEditor = vscode.window.activeTextEditor;
	decorationType = createDecorationType();
	semanticTokensEmitter = new vscode.EventEmitter<void>();
	outputChannel = vscode.window.createOutputChannel('SQL Inliner');

	context.subscriptions.push(
		decorationType,
		semanticTokensEmitter,
		outputChannel,
		vscode.languages.registerDocumentSemanticTokensProvider(
			[
				{ scheme: 'file' },
				{ scheme: 'untitled' },
			],
			new SqlSemanticTokensProvider(semanticTokensEmitter),
			semanticTokensLegend,
		),
		vscode.commands.registerCommand('sqlinliner.formatSqlAtCursor', formatSqlAtCursor),
		vscode.commands.registerCommand('sqlinliner.formatSqlInDocument', formatSqlInDocument),
		vscode.window.onDidChangeActiveTextEditor((editor) => {
			activeEditor = editor;
			scheduleDecorations();
		}),
		vscode.workspace.onDidChangeTextDocument((event) => {
			if (event.document === activeEditor?.document) {
				scheduleDecorations();
			}
		}),
		vscode.workspace.onDidChangeConfiguration((event) => {
			if (event.affectsConfiguration('sqlinliner')) {
				decorationType?.dispose();
				decorationType = createDecorationType();
				context.subscriptions.push(decorationType);
				semanticTokensEmitter?.fire();
				scheduleDecorations();
			}
		}),
	);

	scheduleDecorations();
}

export function deactivate() {
	decorationTimer?.close();
	decorationType?.dispose();
	semanticTokensEmitter?.dispose();
	outputChannel?.dispose();
}

function scheduleDecorations() {
	if (decorationTimer) {
		decorationTimer.refresh();
		return;
	}

	decorationTimer = setTimeout(() => {
		decorationTimer = undefined;
		updateDecorations();
	}, decorationThrottleMs);
}

function updateDecorations() {
	const editor = activeEditor;
	const decoration = decorationType;

	if (!editor || !decoration) {
		return;
	}

	const config = getConfig();
	if (!config.enabled || !isSupportedLanguage(editor.document, config)) {
		editor.setDecorations(decoration, []);
		return;
	}

	const ranges = getRegions(editor.document, config).map((region) => new vscode.Range(
		editor.document.positionAt(region.start),
		editor.document.positionAt(region.end),
	));

	editor.setDecorations(decoration, ranges);
}

async function formatSqlAtCursor() {
	const editor = vscode.window.activeTextEditor;
	if (!editor) {
		return;
	}

	const config = getConfig();
	const regions = getRegions(editor.document, config);
	const offset = editor.document.offsetAt(editor.selection.active);
	const region = regions.find((candidate) => candidate.start <= offset && offset <= candidate.end);

	if (!region) {
		vscode.window.showInformationMessage('No configured inline SQL region found at the cursor.');
		return;
	}

	await replaceFormattedRegions(editor, [region], config, { document: editor.document });
}

async function formatSqlInDocument() {
	const editor = vscode.window.activeTextEditor;
	if (!editor) {
		return;
	}

	const config = getConfig();
	const regions = getRegions(editor.document, config);
	if (regions.length === 0) {
		vscode.window.showInformationMessage('No configured inline SQL regions found in this document.');
		return;
	}

	await replaceFormattedRegions(editor, regions, config, { document: editor.document });
}

async function replaceFormattedRegions(
	editor: vscode.TextEditor,
	regions: SqlRegion[],
	config: SqlInlinerConfig,
	formatterContext: FormatterContext,
) {
	const replacements = await Promise.all(regions.map(async (region) => ({
		region,
		text: await runFormatter(region.text, config, formatterContext),
	})));

	await editor.edit((editBuilder) => {
		for (const replacement of replacements.sort((left, right) => right.region.start - left.region.start)) {
			editBuilder.replace(
				new vscode.Range(
					editor.document.positionAt(replacement.region.start),
					editor.document.positionAt(replacement.region.end),
				),
				replacement.text,
			);
		}
	});
}

async function runFormatter(sql: string, config: SqlInlinerConfig, formatterContext: FormatterContext): Promise<string> {
	return formatWithCommand(sql, config, formatterContext);
}

async function formatWithCommand(sql: string, config: SqlInlinerConfig, formatterContext: FormatterContext): Promise<string> {
	if (!config.formatterCommand) {
		vscode.window.showErrorMessage('Set sqlinliner.formatterCommand before using the command formatter.');
		return sql;
	}

	const workspaceFolder = vscode.workspace.getWorkspaceFolder(formatterContext.document.uri)
		?? vscode.workspace.workspaceFolders?.[0];
	const cwd = workspaceFolder?.uri.fsPath;
	const args = config.formatterArgs.map((argument) => expandFormatterArgument(argument, formatterContext.document, cwd));
	logFormatterRun(config.formatterCommand, args, cwd, sql);

	return new Promise((resolve) => {
		const child = spawn(config.formatterCommand, args, {
			cwd,
			stdio: ['pipe', 'pipe', 'pipe'],
		});
		let stdout = '';
		let stderr = '';

		child.stdout.setEncoding('utf8');
		child.stderr.setEncoding('utf8');
		child.stdout.on('data', (chunk: string) => {
			stdout += chunk;
		});
		child.stderr.on('data', (chunk: string) => {
			stderr += chunk;
		});
		child.on('error', (error) => {
			outputChannel?.appendLine(`Formatter process error: ${error.message}`);
			vscode.window.showErrorMessage(`SQL formatter failed: ${error.message}`);
			resolve(sql);
		});
		child.on('close', (code) => {
			logFormatterResult(code, stdout, stderr);
			if (code === 0) {
				resolve(normalizeFormatterOutput(sql, stdout));
			} else {
				vscode.window.showErrorMessage(`SQL formatter exited with code ${code}: ${formatCommandForMessage(config.formatterCommand, args)} ${stderr.trim()}`);
				resolve(sql);
			}
		});

		child.stdin.end(sql);
	});
}

function normalizeFormatterOutput(_originalSql: string, formattedSql: string): string {
	const withoutTrailingLineWhitespace = formattedSql.replace(/[ \t]+$/gm, '').replace(/[ \t\r\n]+$/, '');
	return withoutTrailingLineWhitespace;
}

function logFormatterRun(command: string, args: string[], cwd: string | undefined, sql: string) {
	outputChannel?.appendLine('');
	outputChannel?.appendLine(`[${new Date().toISOString()}] Running formatter`);
	outputChannel?.appendLine(`cwd: ${cwd ?? '<none>'}`);
	outputChannel?.appendLine(`command: ${formatCommandForMessage(command, args)}`);
	outputChannel?.appendLine(`stdin bytes: ${Buffer.byteLength(sql, 'utf8')}`);
}

function logFormatterResult(code: number | null, stdout: string, stderr: string) {
	outputChannel?.appendLine(`exit code: ${code ?? '<null>'}`);
	outputChannel?.appendLine('stdout:');
	outputChannel?.appendLine(stdout.length > 0 ? stdout : '<empty>');
	outputChannel?.appendLine('stderr:');
	outputChannel?.appendLine(stderr.length > 0 ? stderr : '<empty>');
}

function expandFormatterArgument(argument: string, document: vscode.TextDocument, workspaceFolder: string | undefined): string {
	const fileName = document.uri.scheme === 'file' ? document.uri.fsPath : '';
	return argument
		.replaceAll('${workspaceFolder}', workspaceFolder ?? '')
		.replaceAll('${file}', fileName);
}

function formatCommandForMessage(command: string, args: string[]): string {
	return `[${[command, ...args].join(' ')}]`;
}

function getRegions(document: vscode.TextDocument, config: SqlInlinerConfig): SqlRegion[] {
	return findSqlRegions(document.getText(), config.patterns);
}

function isSupportedLanguage(document: vscode.TextDocument, config: SqlInlinerConfig): boolean {
	return config.languages.length === 0 || config.languages.includes(document.languageId);
}

function createDecorationType(): vscode.TextEditorDecorationType {
	const config = getConfig();

	return vscode.window.createTextEditorDecorationType({
		backgroundColor: config.highlightBackground ?? undefined,
		border: config.highlightBorder ?? undefined,
		borderRadius: '3px',
	});
}

class SqlSemanticTokensProvider implements vscode.DocumentSemanticTokensProvider {
	public readonly onDidChangeSemanticTokens: vscode.Event<void>;

	public constructor(private readonly emitter: vscode.EventEmitter<void>) {
		this.onDidChangeSemanticTokens = emitter.event;
	}

	public provideDocumentSemanticTokens(document: vscode.TextDocument): vscode.ProviderResult<vscode.SemanticTokens> {
		const config = getConfig();
		const builder = new vscode.SemanticTokensBuilder(semanticTokensLegend);

		if (!config.enabled || !isSupportedLanguage(document, config)) {
			return builder.build();
		}

		for (const region of getRegions(document, config)) {
			for (const token of tokenizeSql(region.text, config.dialect)) {
				pushSemanticToken(builder, document, region.start + token.start, token.length, token.type);
			}
		}

		return builder.build();
	}
}

function pushSemanticToken(
	builder: vscode.SemanticTokensBuilder,
	document: vscode.TextDocument,
	startOffset: number,
	length: number,
	type: string,
) {
	const endOffset = startOffset + length;
	let currentOffset = startOffset;

	while (currentOffset < endOffset) {
		const start = document.positionAt(currentOffset);
		const line = document.lineAt(start.line);
		const lineEndOffset = Math.min(document.offsetAt(line.range.end), endOffset);
		const end = document.positionAt(lineEndOffset);

		if (end.character > start.character) {
			builder.push(new vscode.Range(start, end), type);
		}

		currentOffset = lineEndOffset + 1;
	}
}
